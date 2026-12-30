import express from 'express';
import {Op,QueryTypes} from 'sequelize';
import {auth} from '../middleware/auth.js';
import {wrap,positive} from '../utils/http.js';
import {superOnly} from '../phase1/paymentService.js';
import {reject} from '../phase1/paymentPolicy.js';
import {approvedMinutes,overtimeTotal} from '../phase1/workPolicy.js';
import {queueFilters,paymentTotals,PAYMENT_TABS} from './operationsPolicy.js';
import {sequelize as db,UpiPaymentAttempt as Attempt,UpiPaymentEvidence as Evidence,Ride,User,Vehicle,Attendance,Payroll,AuditLog,DriverProfile} from '../models/index.js';
const r=express.Router();r.use(auth,superOnly,(_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
r.get('/payment-queues',wrap(async(_req,res)=>res.json({tabs:PAYMENT_TABS,bankFeedEnabled:false,unmatchedBankCreditsAvailable:false})));
r.get('/payments',wrap(async(req,res)=>{
 const f=queueFilters(req.query),where={};if(f.statuses)where.status={[Op.in]:f.statuses};
 for(const key of ['recipientType','rideId','driverId'])if(f[key]!=null)where[key]=f[key];
 if(f.from||f.to)where.createdAt={...(f.from?{[Op.gte]:f.from}:{}),...(f.to?{[Op.lt]:f.to}:{})};
 const result=await Attempt.findAndCountAll({where,order:[['createdAt','DESC'],['id','DESC']],limit:f.pageSize,offset:(f.page-1)*f.pageSize});
 const ids=[...new Set(result.rows.map(a=>a.rideId))];
 const rides=ids.length?await Ride.findAll({where:{id:ids},attributes:['id','customerId','assignedDriverId','vehicleId','businessModel','branchId','service']}):[];
 const users=[...new Set(rides.flatMap(a=>[a.customerId,a.assignedDriverId]).filter(Boolean))],vehicles=[...new Set(rides.map(a=>a.vehicleId).filter(Boolean))];
 const [people,cars,evidence]=await Promise.all([users.length?User.findAll({where:{id:users},attributes:['id','name']}):[],vehicles.length?Vehicle.findAll({where:{id:vehicles},attributes:['id','registration']}):[],result.rows.length?Evidence.findAll({where:{attemptId:result.rows.map(a=>a.id)},attributes:['id','attemptId','utr','ocrAmount','result','createdAt'],order:[['createdAt','DESC']]}):[]]);
 const names=new Map(people.map(p=>[p.id,p.name])),regs=new Map(cars.map(v=>[v.id,v.registration])),tripMap=new Map(rides.map(a=>[a.id,a]));
 res.json({items:result.rows.map(a=>{const trip=tripMap.get(a.rideId);return {id:a.id,rideId:a.rideId,bookingReference:'TRIP'+a.rideId,customer:names.get(trip?.customerId)||'Unavailable',driver:names.get(trip?.assignedDriverId)||'Unassigned',vehicle:regs.get(trip?.vehicleId)||null,businessModel:trip?.businessModel,recipient:a.recipient,recipientName:a.recipientName,recipientType:a.recipientType,amount:a.amount,status:a.status,createdAt:a.createdAt,expiresAt:a.expiresAt,evidence:evidence.filter(e=>e.attemptId===a.id),bankVerification:a.status==='VERIFIED_PAID'?'MANUAL_RECONCILIATION_RECORDED':'NOT_VERIFIED'};}),total:result.count,page:f.page,pageSize:f.pageSize});
}));
r.get('/collections',wrap(async(req,res)=>{
 const f=queueFilters(req.query),clauses=["status='SUCCESS'"],replacements={};
 if(f.from){clauses.push('created_at>= :from');replacements.from=f.from;}if(f.to){clauses.push('created_at< :to');replacements.to=f.to;}
 const groups=await db.query(`SELECT method,collected_by AS collectedBy,(reconciled_at IS NOT NULL) AS reconciled,CAST(SUM(amount) AS CHAR) AS gross,CAST(SUM(refunded_paise) AS CHAR) AS refundedPaise,COUNT(*) AS records FROM payments WHERE ${clauses.join(' AND ')} GROUP BY method,collected_by,(reconciled_at IS NOT NULL)`,{replacements,type:QueryTypes.SELECT});
 res.json({totals:paymentTotals(groups),groups,scope:'Successful payment ledger only; bank collections require reconciled_at. These values are collections, not revenue or GST liability.',from:f.from,to:f.to});
}));
r.get('/attendance',wrap(async(req,res)=>{
 const f=queueFilters(req.query),where={},day=String(req.query.month||'');
 if(day){if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(day))reject('Use YYYY-MM month',400);where.day={[Op.gte]:day+'-01',[Op.lt]:new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5)),1)).toISOString().slice(0,10)};}
 if(f.driverId)where.userId=f.driverId;
 const result=await Attendance.findAndCountAll({where,limit:f.pageSize,offset:(f.page-1)*f.pageSize,order:[['day','DESC'],['id','DESC']]});
 const ids=[...new Set(result.rows.map(a=>a.userId))];const users=ids.length?await User.findAll({where:{id:ids},attributes:['id','name','role']}):[];
 const profiles=ids.length?await DriverProfile.findAll({where:{userId:ids},attributes:['userId','businessModel']}):[];
 res.json({items:result.rows.map(a=>{let workedMinutes=null,overtime=null,calculationError=null;
 try{if(a.checkInAt&&a.checkOutAt)workedMinutes=approvedMinutes(a.checkInAt,a.checkOutAt,a.approvedBreakMinutes);if(a.approvalStatus==='APPROVED'&&a.scheduleSnapshot)overtime=overtimeTotal([a]);}catch(e){calculationError=e.message;}
 return {...a.toJSON(),employee:users.find(u=>u.id===a.userId)?.name||'Unavailable',businessModel:profiles.find(p=>p.userId===a.userId)?.businessModel||null,workedMinutes,overtime,calculationError};}),total:result.count,page:f.page,pageSize:f.pageSize});
}));
r.post('/attendance/:id/reject',wrap(async(req,res)=>{
 const reason=String(req.body.reason||'').trim();if(reason.length<10||reason.length>1000)reject('Rejection reason requires 10–1000 characters',400);
 const row=await db.transaction(async transaction=>{const seed=await Attendance.findByPk(positive(req.params.id),{transaction});if(!seed)reject('Attendance missing',404);
 await User.findByPk(seed.userId,{transaction,lock:transaction.LOCK.UPDATE});const row=await Attendance.findByPk(seed.id,{transaction,lock:transaction.LOCK.UPDATE});
 if(await Payroll.count({where:{userId:row.userId,period:row.day.slice(0,7),status:{[Op.ne]:'DRAFT'}},transaction}))reject('Approved payroll locks attendance',409);
 if(row.approvalStatus==='REJECTED')return row;
 const before=row.toJSON();await row.update({approvalStatus:'REJECTED',approvedBy:req.user.id,approvedAt:new Date()},{transaction});
 await AuditLog.create({actorId:req.user.id,action:'ATTENDANCE_REJECTED',entity:'Attendance',entityId:String(row.id),before,after:{...row.toJSON(),reason}},{transaction});return row;});res.json(row);
}));
r.get('/attendance/:id/history',wrap(async(req,res)=>res.json(await AuditLog.findAll({where:{entity:'Attendance',entityId:String(positive(req.params.id))},attributes:['id','actorId','action','before','after','createdAt'],order:[['createdAt','DESC']],limit:100}))));
export default r;
