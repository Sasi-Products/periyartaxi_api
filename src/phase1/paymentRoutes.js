import {sameEvidenceRetry} from '../phase2/operationsPolicy.js';
import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import QRCode from 'qrcode';
import {Op} from 'sequelize';
import {auth} from '../middleware/auth.js';
import {wrap,positive} from '../utils/http.js';
import {sequelize as db,UpiReferenceClaim as Claim,User,Ride,DriverProfile,VerifiedUpiDestination as Upi,UpiPaymentAttempt as Attempt,UpiPaymentEvidence as Evidence,UpiPaymentStatusEvent as Event,PaymentException as Exception,Payment,AuditLog} from '../models/index.js';
import {requireEnabled,superOnly,access,state,exception,initiate,publicAttempt,verifyManual,processExceptions} from './paymentService.js';
import {minor} from '../finance/engine.js';
import {vpa,inspectEvidence,imageType,reject} from './paymentPolicy.js';
const r=express.Router();r.use(auth,(_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:1,fields:3,fieldSize:60000}}).single('screenshot');
const evidenceRoot=()=>path.resolve(process.env.PHASE1_EVIDENCE_DIR||'private/payment-evidence');
const page=req=>Math.max(1,Math.min(100000,Number.parseInt(req.query.page)||1));
const limited=rateLimit({windowMs:60000,limit:20,standardHeaders:'draft-7',legacyHeaders:false});
async function owned(req,id,transaction){const a=await Attempt.findByPk(id,{transaction});if(!a)reject('Payment not found',404);await access(req,a.rideId,transaction);return transaction?Attempt.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE}):a;}
r.get('/capabilities',wrap(async(_req,res)=>res.json({paymentsEnabled:process.env.PHASE1_PAYMENTS_ENABLED==='true',bankFeedEnabled:false,ocrTrust:'UNTRUSTED_EVIDENCE',verification:'INDEPENDENT_MANUAL_RECONCILIATION',currency:'INR'})));
// Administrative record directory; no internal identifiers need to be entered.
r.get('/directory',superOnly,wrap(async(req,res)=>{
 const q=String(req.query.q||'').trim().slice(0,140), p=page(req);
 const status=String(req.query.paymentStatus||'');
 const where={};if(['PAID','PARTIAL','UNPAID'].includes(status))where.paymentStatus=status;
 if(q){const people=await User.findAll({where:{[Op.or]:[{name:{[Op.substring]:q}},{mobile:{[Op.substring]:q}}]},attributes:['id'],limit:500});const ids=people.map(u=>u.id);const id=/^(?:PT-)?0*(\d+)$/i.exec(q);where[Op.or]=[{guestName:{[Op.substring]:q}},{guestMobile:{[Op.substring]:q}},{pickupAddress:{[Op.substring]:q}},{dropoffAddress:{[Op.substring]:q}},{customerId:{[Op.in]:ids}},{assignedDriverId:{[Op.in]:ids}},...(id?[{id:Number(id[1])}]:[])];}
 const result=await Ride.findAndCountAll({where,attributes:['id','customerId','guestName','guestMobile','assignedDriverId','pickupAddress','dropoffAddress','status','paymentStatus','estimatedFare','finalFare','scheduledAt','createdAt'],order:[['id','DESC']],limit:25,offset:(p-1)*25});
 const ids=[...new Set(result.rows.flatMap(x=>[x.customerId,x.assignedDriverId]).filter(Boolean))];
 const people=await User.findAll({where:{id:{[Op.in]:ids}},attributes:['id','name','mobile']});const byId=new Map(people.map(u=>[u.id,u]));
 const profiles=await DriverProfile.findAll({where:{businessModel:{[Op.in]:['COMPANY','ATTACHED','ACTING']}},attributes:['userId','businessModel']});
 const users=await User.findAll({where:{id:{[Op.in]:profiles.map(x=>x.userId)},role:'DRIVER'},attributes:['id','name','mobile','active'],order:[['name','ASC']]});const models=new Map(profiles.map(x=>[x.userId,x.businessModel]));
 const attempts=await Attempt.findAll({where:{rideId:{[Op.in]:result.rows.map(x=>x.id)}},attributes:['id','rideId','status'],order:[['createdAt','DESC']]});const latest=new Map();for(const a of attempts)if(!latest.has(a.rideId))latest.set(a.rideId,a.status);
 res.json({total:result.count,page:p,items:result.rows.map(x=>({...x.toJSON(),customerName:x.guestName||byId.get(x.customerId)?.name,customerMobile:x.guestMobile||byId.get(x.customerId)?.mobile,driverName:byId.get(x.assignedDriverId)?.name,attemptStatus:latest.get(x.id)||null})),drivers:users.map(u=>({...u.toJSON(),businessModel:models.get(u.id)})),summary:{unpaid:await Ride.count({where:{status:'COMPLETED',paymentStatus:'UNPAID'}}),partial:await Ride.count({where:{status:'COMPLETED',paymentStatus:'PARTIAL'}}),paid:await Ride.count({where:{status:'COMPLETED',paymentStatus:'PAID'}}),exceptions:await Exception.count({where:{status:{[Op.ne]:'RESOLVED'}}})}});
}));
r.get('/destinations',superOnly,wrap(async(req,res)=>res.json(await Upi.findAll({order:[['createdAt','DESC']],limit:100,offset:(page(req)-1)*100}))));
r.post('/destinations',superOnly,wrap(async(req,res)=>{
 const driverId=req.body.driverId==null?null:positive(req.body.driverId);const recipient=vpa(req.body.recipient),recipientName=String(req.body.recipientName||'').trim(),evidenceReference=String(req.body.evidenceReference||'').trim();if(recipientName.length<2||recipientName.length>140||evidenceReference.length<5||evidenceReference.length>500)reject('Recipient name and independent verification reference required');
 const row=await db.transaction(async transaction=>{
  // The singleton lock also serializes company destination changes with each other.
  await db.query('SELECT id FROM business_configuration_lock WHERE id=1 FOR UPDATE',{transaction});
  if(driverId){const u=await User.findByPk(driverId,{transaction,lock:transaction.LOCK.UPDATE});const p=await DriverProfile.findOne({where:{userId:driverId},transaction});if(u?.role!=='DRIVER'||!['ATTACHED','ACTING'].includes(p?.businessModel))reject('Only classified attached or acting drivers can receive direct customer UPI');}
  const active={status:{[Op.in]:['ASSIGNED','ARRIVING','IN_PROGRESS']},...(driverId?{assignedDriverId:driverId}:{businessModel:'COMPANY'})};
  if(await Ride.count({where:active,transaction}))reject('UPI destination cannot change during an active trip',409);
  const row=await Upi.create({driverId,recipient,recipientName,evidenceReference,verifiedBy:req.user.id},{transaction});
  await AuditLog.create({actorId:req.user.id,action:'UPI_DESTINATION_VERIFIED',entity:'VerifiedUpiDestination',entityId:row.id,after:{driverId,evidenceReference}},{transaction});return row;
 });res.status(201).json(row);
}));
r.post('/trips/:id/attempts',limited,wrap(async(req,res)=>res.status(201).json(publicAttempt(await initiate(req)))));
r.get('/trips/:id/attempts',wrap(async(req,res)=>{await access(req,positive(req.params.id));res.json(await Attempt.findAll({where:{rideId:req.params.id},order:[['createdAt','DESC']],limit:50,offset:(page(req)-1)*50}).then(rows=>rows.map(publicAttempt)));}));
r.get('/attempts/:id',wrap(async(req,res)=>{const a=await owned(req,req.params.id);res.json({...publicAttempt(a),history:await Event.findAll({where:{attemptId:a.id},order:[['id','ASC']],attributes:['id','fromStatus','toStatus','createdAt']})});}));
r.get('/attempts/:id/qr',wrap(async(req,res)=>{const a=await owned(req,req.params.id);if(a.expiresAt<new Date()||!['QR_GENERATED','AWAITING_PAYMENT'].includes(a.status))reject('QR expired or payment workflow requires review',409);res.type('image/svg+xml').send(await QRCode.toString(publicAttempt(a).upiUri,{type:'svg',errorCorrectionLevel:'M'}));}));
r.post('/attempts/:id/evidence',limited,upload,wrap(async(req,res)=>{
 requireEnabled();await owned(req,req.params.id);if(!req.file)reject('Screenshot required',400);const mime=imageType(req.file.buffer);if(req.file.mimetype!==mime)reject('Screenshot MIME type mismatch',400);
 const sha256=crypto.createHash('sha256').update(req.file.buffer).digest('hex'),id=crypto.randomUUID(),filename=id+(mime==='image/png'?'.png':'.jpg');
 await fs.mkdir(evidenceRoot(),{recursive:true,mode:0o700});const full=path.join(evidenceRoot(),filename);await fs.writeFile(full,req.file.buffer,{flag:'wx',mode:0o600});
 try{
  const result=await db.transaction(async transaction=>{
   const a=await owned(req,req.params.id,transaction);
   if(['VERIFIED_PAID','REFUND_PENDING','REFUNDED'].includes(a.status))reject('Payment evidence is locked after verification',409);
   const extracted=inspectEvidence({text:req.body.ocrText||'',submittedUtr:req.body.utr,expectedAmount:a.amount,recipient:a.recipient});
   const existing=await Evidence.findOne({where:{[Op.or]:[{sha256},...(extracted.reference?[{utr:extracted.reference}]:[])]},transaction});
   if(sameEvidenceRetry(existing,{attemptId:a.id,sha256,utr:extracted.reference}))return {replayed:true,id:existing.id,status:a.status,result:existing.result};
   if(existing){await exception(a,existing.sha256===sha256?'REUSED_SCREENSHOT':'DUPLICATE_UTR',transaction);return {duplicate:true};}
   if(extracted.reference&&await Attempt.count({where:{verifiedUtr:extracted.reference},transaction})){await exception(a,'DUPLICATE_UTR',transaction);return {duplicate:true};}
   if(extracted.reference){await db.query('SELECT id FROM business_configuration_lock WHERE id=1 FOR UPDATE',{transaction});if(await db.models.PartnerTopup.count({where:{reference:'UPI:'+extracted.reference,status:'APPROVED'},transaction})){await exception(a,'DUPLICATE_UTR',transaction);return {duplicate:true};}const [claim]=await Claim.findOrCreate({where:{utr:extracted.reference},defaults:{attemptId:a.id},transaction});if(claim.attemptId!==a.id){await exception(a,'DUPLICATE_UTR',transaction);return {duplicate:true};}}
   const e=await Evidence.create({id,attemptId:a.id,uploadedBy:req.user.id,sha256,utr:extracted.reference,mime,path:filename,expectedAmount:a.amount,ocrAmount:extracted.ocrAmount,ocrText:req.body.ocrText||'',result:extracted},{transaction});
   const expired=a.expiresAt<new Date();await state(a,'SCREENSHOT_UPLOADED',req.user.id,'Screenshot evidence received; not proof of credit',transaction);
   await state(a,extracted.passed?'OCR_PASSED':'OCR_FAILED',req.user.id,'Untrusted OCR evidence consistency check',transaction);
   await state(a,extracted.passed?'PAID_PENDING_AUDIT':'MANUAL_REVIEW_REQUIRED',req.user.id,'Independent reconciliation required',transaction);
   if(expired)await exception(a,'LATE_PAYMENT_EVIDENCE',transaction);if(!extracted.passed)await exception(a,'OCR_FAILED_OR_MISMATCH',transaction);
   return {id:e.id,status:a.status,result:extracted};
  });if(result.replayed){await fs.unlink(full);return res.json(result);}if(result.duplicate){await fs.unlink(full);return res.status(409).json({error:'Duplicate UTR or screenshot; queued for review',code:'DUPLICATE_EVIDENCE'});}res.status(201).json(result);
 }catch(e){await fs.unlink(full).catch(()=>{});throw e;}
}));
r.get('/attempts/:id/evidence',wrap(async(req,res)=>{const a=await owned(req,req.params.id);const rows=await Evidence.findAll({where:{attemptId:a.id},order:[['createdAt','DESC']],limit:50,attributes:{exclude:['path']}});res.json(rows);}));
r.get('/evidence/:id/file',wrap(async(req,res)=>{const e=await Evidence.findByPk(req.params.id);if(!e)reject('Evidence missing',404);await owned(req,e.attemptId);res.set({'Content-Type':e.mime,'X-Content-Type-Options':'nosniff','Content-Disposition':'inline; filename="payment-evidence"'});await new Promise((resolve,reject)=>res.sendFile(path.join(evidenceRoot(),path.basename(e.path)),err=>err?reject(err):resolve()));}));
r.post('/attempts/:id/driver-confirm',wrap(async(req,res)=>{const a=await db.transaction(async transaction=>{const a=await owned(req,req.params.id,transaction);if(req.user.role!=='DRIVER'||a.driverId!==req.user.id)reject('Assigned direct-paid driver required',403);if(a.status==='QR_GENERATED')await state(a,'AWAITING_PAYMENT',req.user.id,'Driver confirmation opened',transaction);await state(a,'DRIVER_CONFIRMED',req.user.id,'Driver reports receipt; independent reconciliation remains required',transaction);await exception(a,'DRIVER_REPORTED_RECEIPT',transaction);return a;});res.json(publicAttempt(a));}));
r.post('/attempts/:id/reconcile',superOnly,wrap(async(req,res)=>{requireEnabled();res.json(publicAttempt(await verifyManual(req,req.params.id)));}));
r.post('/attempts/:id/refund',wrap(async(req,res)=>{const reason=String(req.body.reason||'').trim();if(reason.length<5||reason.length>1000)reject('Refund reason required',400);const a=await db.transaction(async transaction=>{const a=await owned(req,req.params.id,transaction);await state(a,'REFUND_PENDING',req.user.id,reason,transaction);await exception(a,'REFUND_REQUESTED',transaction);return a;});res.json(publicAttempt(a));}));
r.post('/attempts/:id/refund-reconciled',superOnly,wrap(async(req,res)=>{
 requireEnabled();const reference=String(req.body.reference||'').trim();if(reference.length<5||reference.length>500)reject('Verified full-refund reference required');
 const a=await db.transaction(async transaction=>{const a=await owned(req,req.params.id,transaction);if(a.status==='REFUNDED')return a;if(a.status!=='REFUND_PENDING')reject('Refund not pending',409);if(req.user.id===a.createdBy)reject('Independent reconciliation required',403);const p=await Payment.findByPk(a.paymentId,{transaction,lock:transaction.LOCK.UPDATE});if(!p||p.status!=='SUCCESS')reject('Verified payment missing',409);await p.update({status:'REVERSED',refundedPaise:Number(minor(a.amount)),notes:'Full refund approved: '+reference},{transaction});await state(a,'REFUNDED',req.user.id,'Approved full refund reference: '+reference,transaction);const ride=await Ride.findByPk(a.rideId,{transaction});const remaining=await import('./paymentService.js').then(m=>m.due(ride,transaction));const paidCount=await Payment.count({where:{rideId:ride.id,status:'SUCCESS'},transaction});await ride.update({paymentStatus:remaining.amount==='0.00'?'PAID':paidCount?'PARTIAL':'UNPAID'},{transaction});return a;});res.json(publicAttempt(a));
}));
r.get('/exceptions',superOnly,wrap(async(req,res)=>{const where=req.query.status?{status:String(req.query.status)}:{};const result=await Exception.findAndCountAll({where,order:[['createdAt','ASC']],limit:50,offset:(page(req)-1)*50});res.json({items:result.rows,total:result.count,page:page(req)});}));
r.post('/exceptions/process',superOnly,wrap(async(_req,res)=>res.json(await processExceptions())));
r.patch('/exceptions/:id',superOnly,wrap(async(req,res)=>{
 const status=req.body.status;if(!['OPEN','IN_REVIEW','RESOLVED'].includes(status))reject('Invalid exception status');const resolution=String(req.body.resolution||'').trim();if(status==='RESOLVED'&&resolution.length<10)reject('Resolution notes required');
 const row=await db.transaction(async transaction=>{const e=await Exception.findByPk(positive(req.params.id),{transaction,lock:transaction.LOCK.UPDATE});if(!e)reject('Exception missing',404);const assignedTo=req.body.assignedTo==null?req.user.id:positive(req.body.assignedTo);if((await User.findByPk(assignedTo,{transaction}))?.role!=='SUPER_ADMIN')reject('Assign a Super Admin reviewer');const before=e.toJSON();await e.update({status,assignedTo,resolution:resolution.slice(0,1000)},{transaction});await AuditLog.create({actorId:req.user.id,action:'PAYMENT_EXCEPTION_REVIEW',entity:'PaymentException',entityId:String(e.id),before,after:e.toJSON()},{transaction});return e;});res.json(row);
}));
r.post('/bank-feed',superOnly,wrap(async()=>{reject('Official bank feed is unavailable and disabled. Use independent manual reconciliation.',503);}));
export default r;
