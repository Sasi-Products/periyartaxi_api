import {collectibleBookedFare} from '../services/bookedLocalDistance.js';
import crypto from 'node:crypto';
import {Op} from 'sequelize';
import {syncRideRewards} from '../services/rewards.js';
import {sequelize as db,UpiReferenceClaim as Claim,Ride,User,Payment,DriverProfile,TripFinancialSnapshot as Snapshot,TripFinancialAdjustment as Adjustment,VerifiedUpiDestination as Upi,UpiPaymentAttempt as Attempt,UpiPaymentEvidence as Evidence,UpiPaymentStatusEvent as Event,PaymentException as Exception,AuditLog} from '../models/index.js';
import {minor,decimal} from '../finance/engine.js';
import {branchGuard} from '../middleware/auth.js';
import {collectObligation} from '../finance/service.js';
import {legacyCommission,collectLegacyCommission} from './rideCommission.js';
import {transition,reject,key,uri} from './paymentPolicy.js';
export function requireEnabled(){if(process.env.PHASE1_PAYMENTS_ENABLED!=='true')reject('UPI reconciliation is disabled pending deployment approval',503);}
export const superOnly=(req,_res,next)=>req.user.role==='SUPER_ADMIN'?next():next(Object.assign(new Error('Super Admin required'),{status:403}));
export async function access(req,id,transaction){const ride=await Ride.findByPk(id,{transaction,...(transaction?{lock:transaction.LOCK.UPDATE}:{})});if(!ride)reject('Trip not found',404);if(req.user.role==='CUSTOMER'&&ride.customerId!==req.user.id||req.user.role==='DRIVER'&&ride.assignedDriverId!==req.user.id)reject('Trip access denied',403);if(req.user.role==='ADMIN')reject('Super Admin financial access required',403);branchGuard(req,ride.branchId);return ride;}
export async function state(a,to,actorId,notes,transaction){if(!transition(a.status,to))return;const fromStatus=a.status;await a.update({status:to},{transaction});await Event.create({attemptId:a.id,fromStatus,toStatus:to,actorId,notes},{transaction});}
export async function exception(a,kind,transaction){return Exception.findOrCreate({where:{attemptId:a.id,kind},defaults:{status:'OPEN'},transaction});}
export async function due(ride,transaction){
 const s=await Snapshot.findOne({where:{rideId:ride.id},transaction});
 if(ride.status!=='COMPLETED'||ride.finalFare==null)reject('Complete the ride and finalise its fare first',409);
 if(!s&&ride.quote?.estimate?.financialContext)reject('Approved financial snapshot is missing',409);
 if(ride.depotDistanceStatus==='REQUIRES_RETURN_ROUTE_REVIEW'||(ride.metadata?.timing?.provisional===true&&!collectibleBookedFare(ride)))reject('Fare review required. Ask the office to verify trip distance and recalculate the fare before collecting payment.',409);
 if(s&&await Adjustment.count({where:{snapshotId:s.id},transaction}))reject('Reconcile fare adjustments before payment initiation',409);
 const paid=await Payment.findAll({where:{rideId:ride.id,status:'SUCCESS'},transaction});
 const remaining=minor(s?s.calculation.finalCustomerPayable:ride.finalFare)-paid.reduce((n,p)=>n+minor(p.amount)-BigInt(p.refundedPaise||0),0n);
 return {amount:decimal(remaining>0n?remaining:0n),snapshot:s};
}
export async function initiate(req){
 requireEnabled();const requestKey=key(req.body.requestKey);
 return db.transaction(async transaction=>{
  const ride=await access(req,req.params.id,transaction);
  if(['WALLET','RAZORPAY'].includes(ride.paymentPreference))reject('Use the selected wallet or online payment method for this booking',409);
  const prior=await Attempt.findOne({where:{requestKey},transaction});if(prior){if(prior.rideId!==ride.id||prior.createdBy!==req.user.id)reject('Request key conflict',409);return prior;}
  const {amount,snapshot}=await due(ride,transaction);
  if(['ATTACHED','ACTING'].includes(ride.businessModel)&&!snapshot)legacyCommission(ride);
  if(minor(amount)<=0n)reject('Trip is already paid',409);if(minor(amount)>999999999999n)reject('Invoice exceeds supported payment storage precision',409);
  if(await Payment.count({where:{rideId:ride.id,status:'CREATED'},transaction}))reject('Reconcile existing gateway orders before UPI initiation',409);
  const attempts=await Attempt.findAll({where:{rideId:ride.id},transaction,lock:transaction.LOCK.UPDATE});
  for(const a of attempts){if(['QR_GENERATED','AWAITING_PAYMENT'].includes(a.status)&&a.expiresAt<new Date()){await state(a,'PAYMENT_EXPIRED',null,'QR workflow expired; bank reconciliation remains available',transaction);}else if(['QR_GENERATED','AWAITING_PAYMENT'].includes(a.status))return a;else if(!['PAYMENT_EXPIRED','REFUNDED','VERIFIED_PAID'].includes(a.status))reject('An unresolved payment attempt already exists',409);}
  const model=ride.businessModel;if(!['COMPANY','ATTACHED','ACTING'].includes(model))reject('Driver classification requires review',409);
  const driverId=model==='COMPANY'?null:ride.assignedDriverId;if(model!=='COMPANY'&&!driverId)reject('Assigned driver required',409);
  if(driverId){const profile=await DriverProfile.findOne({where:{userId:driverId},transaction});if(profile?.businessModel!==model)reject('Driver classification changed; reconcile the trip',409);}
  const recipient=await Upi.findOne({where:{driverId},order:[['createdAt','DESC'],['id','DESC']],transaction});if(!recipient)reject('Verified UPI destination unavailable; contact Super Admin',409);
  const a=await Attempt.create({id:crypto.randomUUID(),rideId:ride.id,createdBy:req.user.id,requestKey,recipientId:recipient.id,recipient:recipient.recipient,recipientName:recipient.recipientName,recipientType:model==='COMPANY'?'COMPANY':'DRIVER',driverId,amount,status:'PAYMENT_INITIATED',expiresAt:new Date(Date.now()+Math.max(1,Math.min(60,Number(process.env.PHASE1_QR_EXPIRY_MINUTES)||10))*60000)},{transaction});
  await Event.create({attemptId:a.id,toStatus:a.status,actorId:req.user.id,notes:'Backend selected recipient and invoice outstanding'},{transaction});await state(a,'QR_GENERATED',req.user.id,'Dynamic UPI URI generated',transaction);return a;
 });
}
export function publicAttempt(a){return {id:a.id,rideId:a.rideId,recipient:a.recipient,recipientName:a.recipientName,recipientType:a.recipientType,amount:a.amount,currency:'INR',status:a.status,expiresAt:a.expiresAt,upiUri:uri({recipient:a.recipient,recipientName:a.recipientName,amount:a.amount,id:a.rideId,reference:a.id}),createdAt:a.createdAt};}
export async function verifyManual(req,attemptId){
 const simple=req.body.evidenceType==='ADMIN_PAYMENT_CONFIRMATION'||req.body.receiptConfirmed===true;
 const reference=simple?null:String(req.body.reference||'').trim(),notes=String(req.body.notes||'').trim()||(simple?'Administrator confirmed receipt of payment.':'');
 if(simple&&req.body.receiptConfirmed!==true)reject('Confirm receipt of payment first',400);
 if((!simple&&(reference.length<5||reference.length>500||notes.length<10))||notes.length>1000)reject('Invalid payment confirmation details',400);
 const {utr,vpa}=await import('./paymentPolicy.js');const normalized=utr(req.body.utr);
 return db.transaction(async transaction=>{
  const initial=await Attempt.findByPk(attemptId,{transaction});if(!initial)reject('Payment not found',404);
  const ride=await access(req,initial.rideId,transaction);const a=await Attempt.findByPk(attemptId,{transaction,lock:transaction.LOCK.UPDATE});
  if(a.status==='VERIFIED_PAID'){if(a.verifiedUtr!==normalized)reject('Payment verification conflict',409);return a;}
  if(!simple&&(a.createdBy===req.user.id||await Evidence.count({where:{attemptId:a.id,uploadedBy:req.user.id},transaction})))reject('Independent Super Admin reconciliation is required',403);
  if(!simple&&req.body.evidenceType!=='MANUAL_BANK_RECONCILIATION')reject('Explicit manual bank reconciliation approval required',400);
  if(minor(req.body.amount)!==minor(a.amount)||vpa(req.body.recipient)!==a.recipient)reject('Evidence amount or recipient mismatch',409);
  const duplicate=await Evidence.findOne({where:{utr:normalized},transaction});if(duplicate&&duplicate.attemptId!==a.id)reject('UTR belongs to another payment attempt',409);
  await db.query('SELECT id FROM business_configuration_lock WHERE id=1 FOR UPDATE',{transaction});
  if(await db.models.PartnerTopup.count({where:{reference:'UPI:'+normalized,status:'APPROVED'},transaction}))reject('UTR already credited to a partner wallet',409);
  const [claim]=await Claim.findOrCreate({where:{utr:normalized},defaults:{attemptId:a.id},transaction});if(claim.attemptId!==a.id)reject('UTR reserved for another payment',409);
  const {amount}=await due(ride,transaction);if(minor(a.amount)>minor(amount))reject('Credit exceeds outstanding; reconcile duplicate or late credit',409);
  if(!await Evidence.count({where:{attemptId:a.id},transaction}))reject('Driver must upload payment screenshot before reconciliation',409);
  const p=await Payment.create({rideId:ride.id,customerId:ride.customerId,collectedBy:a.driverId,amount:a.amount,method:'UPI',status:'SUCCESS',providerPaymentId:'UPI:'+normalized,reconciledAt:new Date(),notes:(simple?'Administrator confirmed receipt; attempt ':'Approved manual reconciliation; attempt ')+a.id},{transaction});
  await a.update({paymentId:p.id,verifiedUtr:normalized,verifiedBy:req.user.id,verificationReference:reference},{transaction});await state(a,'VERIFIED_PAID',req.user.id,notes,transaction);
  await ride.update({paymentStatus:minor(a.amount)===minor(amount)?'PAID':'PARTIAL'},{transaction});
  if(ride.paymentStatus==='PAID'&&a.recipientType==='DRIVER'){
   const snapshot=await Snapshot.findOne({where:{rideId:ride.id},transaction});
   let obligation;
   if(snapshot)obligation=await collectObligation(snapshot,transaction);
   else if(ride.financialSnapshot?.config?.[ride.businessModel==='ATTACHED'?'attachedCommissionPct':'actingCommissionPct']!=null)obligation=await collectLegacyCommission(ride,transaction);
   else await exception(a,'DRIVER_COMMISSION_CONFIGURATION_REQUIRED',transaction);
   if(obligation?.status==='PENDING')await exception(a,'DRIVER_COMMISSION_PENDING',transaction);
  }
  await syncRideRewards(ride,Number(ride.finalFare),transaction);
  await AuditLog.create({actorId:req.user.id,action:simple?'UPI_ADMIN_PAYMENT_CONFIRMATION':'UPI_MANUAL_RECONCILIATION',entity:'UpiPaymentAttempt',entityId:a.id,after:{paymentId:p.id,reference,evidenceType:req.body.evidenceType,notes}},{transaction});
  return a;
 });
}
export async function processExceptions(){
 if(process.env.PHASE1_PAYMENTS_ENABLED!=='true')return {disabled:true};
 const minutes=Math.max(1,Math.min(1440,Number(process.env.PHASE1_EXCEPTION_MINUTES)||15));
 // Database state is the durable queue. Unique (attempt_id, kind) makes repeated sweeps safe.
 const rows=await Attempt.findAll({where:{id:{[Op.notIn]:db.literal("(SELECT attempt_id FROM phase1_payment_exceptions WHERE kind IN ('MISSING_COMPANY_CREDIT','DRIVER_CONFIRMATION_PENDING'))")},status:{[Op.notIn]:['VERIFIED_PAID','REFUNDED']},createdAt:{[Op.lt]:new Date(Date.now()-minutes*60000)}},order:[['createdAt','ASC']],limit:500});
 for(const item of rows)await db.transaction(async transaction=>{const a=await Attempt.findByPk(item.id,{transaction,lock:transaction.LOCK.UPDATE});if(['VERIFIED_PAID','REFUNDED'].includes(a.status))return;if(['AWAITING_PAYMENT','QR_GENERATED'].includes(a.status)&&a.expiresAt<new Date())await state(a,'PAYMENT_EXPIRED',null,'QR expired; never inferred paid',transaction);await exception(a,a.recipientType==='COMPANY'?'MISSING_COMPANY_CREDIT':'DRIVER_CONFIRMATION_PENDING',transaction);});
 return {examined:rows.length};
}
