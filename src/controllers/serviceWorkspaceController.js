import { Op, fn, col, literal } from 'sequelize';
import { Ride, Branch, User, Vehicle } from '../models/index.js';
import { wrap, fail, positive } from '../utils/http.js';

import {serviceCodes,statuses,payments,activeStatuses,dayMs,today,date,choice,integer,summarizeServices} from '../services/serviceWorkspacePolicy.js';
export const serviceWorkspace=wrap(async(req,res)=>{
 const to=date(req.query.to,today()),from=date(req.query.from,new Date(Date.parse(to)-29*dayMs).toISOString().slice(0,10));
 if(from>to||Date.parse(to)-Date.parse(from)>365*dayMs)fail(400,'Choose a date range of up to 366 days');
 const service=choice(req.query.service,[...serviceCodes,'OTHER'],'service');
 const status=choice(req.query.status,[...statuses,'ACTIVE'],'status');
 const payment=choice(req.query.payment,payments,'payment status');
 const sort=choice(req.query.sort,['newest','oldest','fare','scheduled'],'sort')||'newest';
 const page=integer(req.query.page,1,100000),limit=integer(req.query.limit,25,100);
 const q=String(req.query.q||'').trim().slice(0,120);
 const base={createdAt:{[Op.gte]:new Date(from+'T00:00:00+05:30'),[Op.lt]:new Date(+new Date(to+'T00:00:00+05:30')+dayMs)}};
 if(req.user.role==='ADMIN'){if(!req.user.branchId)fail(403,'No assigned branch');base.branchId=req.user.branchId;}
 else if(req.query.branchId)base.branchId=positive(req.query.branchId,'branch');
 const branchWhere=req.user.role==='ADMIN'?{id:req.user.branchId}:{};
 const [branches,grouped]=await Promise.all([
 Branch.findAll({where:branchWhere,attributes:['id','name'],order:[['name','ASC']],raw:true}),
 Ride.findAll({where:base,attributes:['service','status',[fn('COUNT',col('id')),'count'],[fn('SUM',col('final_fare')),'fare']],group:['service','status'],raw:true})
 ]);
 const totals=summarizeServices(grouped);
 const where={...base};
 if(service)where.service=service==='OTHER'?{[Op.notIn]:serviceCodes}:service;
 if(status)where.status=status==='ACTIVE'?{[Op.in]:activeStatuses}:status;
 if(payment)where.paymentStatus=payment;
 if(q){const like={[Op.like]:'%'+q+'%'};const users=await User.findAll({attributes:['id'],where:{name:like},raw:true});const ids=users.map(u=>u.id);const id=q.replace(/^PT[- ]?/i,'');where[Op.or]=[{pickupAddress:like},{dropoffAddress:like},{guestName:like},{customerId:{[Op.in]:ids}},{assignedDriverId:{[Op.in]:ids}},...(/^\d+$/.test(id)&&Number.isSafeInteger(Number(id))?[{id:Number(id)}]:[])];}
 const order=sort==='oldest'?[['createdAt','ASC'],['id','ASC']]:sort==='fare'?[['finalFare','DESC'],['id','DESC']]:sort==='scheduled'?[[literal('scheduled_at IS NULL'),'ASC'],['scheduledAt','ASC'],['id','ASC']]:[['createdAt','DESC'],['id','DESC']];
 const {count,rows}=await Ride.findAndCountAll({where,attributes:['id','service','status','paymentStatus','pickupAddress','dropoffAddress','guestName','customerId','assignedDriverId','vehicleId','requiredDrivers','createdAt','scheduledAt','finalFare','estimatedFare'],order,limit,offset:(page-1)*limit,raw:true});
 const ids=[...new Set(rows.flatMap(r=>[r.customerId,r.assignedDriverId]).filter(Boolean))],vehicleIds=[...new Set(rows.map(r=>r.vehicleId).filter(Boolean))];
 const [people,vehicles]=await Promise.all([User.findAll({where:{id:{[Op.in]:ids}},attributes:['id','name'],raw:true}),Vehicle.findAll({where:{id:{[Op.in]:vehicleIds}},attributes:['id','registration'],raw:true})]);
 const names=new Map(people.map(u=>[String(u.id),u.name])),regs=new Map(vehicles.map(v=>[String(v.id),v.registration]));
 res.set('Cache-Control','private, no-store');
 res.json({period:{from,to},branches,services:totals,total:count,page,limit,rows:rows.map(r=>({...r,customerName:names.get(String(r.customerId))||r.guestName||null,driverName:names.get(String(r.assignedDriverId))||null,vehicleRegistration:regs.get(String(r.vehicleId))||null}))});
});
