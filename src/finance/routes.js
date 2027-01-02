import express from 'express';
import crypto from 'node:crypto';
import {auth,adminOnly,branchGuard} from '../middleware/auth.js';
import {wrap,positive,fail as httpFail} from '../utils/http.js';
import {sequelize as db,Ride,TripFinancialSnapshot as Snapshot,TripWalletObligation as Obligation,TripFinancialAdjustment as Adjustment,AuditLog} from '../models/index.js';
import {calculate,publicInvoice,minor,decimal,COMPONENTS} from './engine.js';
import {collectLegacyCommission} from '../phase1/rideCommission.js';
import {collectObligation} from './service.js';
import {applicableVersion} from '../business/service.js';
const r=express.Router();r.use(auth,(_q,res,next)=>{res.set('Cache-Control','private, no-store');next()});
const superOnly=(req,_res,next)=>req.user.role==='SUPER_ADMIN'?next():next(Object.assign(new Error('Super Admin required'),{status:403}));
const object=v=>typeof v==='string'?JSON.parse(v):v;
async function access(req,id,transaction){const ride=await Ride.findByPk(positive(id),{transaction,...(transaction?{lock:transaction.LOCK.UPDATE}:{})});if(!ride)httpFail(404,'Trip missing');if(req.user.role==='CUSTOMER'&&ride.customerId!==req.user.id)httpFail(403,'Not your trip');if(req.user.role==='DRIVER'&&ride.assignedDriverId!==req.user.id)httpFail(403,'Not your trip');if(req.user.role==='ADMIN')branchGuard(req,ride.branchId);return ride;}
r.get('/configuration',superOnly,wrap(async(_req,res)=>{const v=await applicableVersion(db);res.json({versionId:v?.id||null,settings:v?.config||null,engineEnabled:process.env.PHASE2_FINANCE_ENABLED==='true',components:COMPONENTS,services:['LOCAL','LOCAL_PACKAGE','OUTSTATION','DRIVER_RENT','VALET']});}));
r.post('/preview',superOnly,wrap(async(req,res)=>{
 const v=await applicableVersion(db);const settings={...v?.config,...req.body.settings};
 const result=calculate({components:req.body.components,discount:req.body.discount||'0.00',businessModel:req.body.businessModel,bookingSource:req.body.bookingSource,service:req.body.service,settings,rule:req.body.rule,configVersionId:v?.id||null,confirmedTotal:req.body.confirmedTotal??null,preview:true});
 res.json({...result,notice:'Preview only: no tax liability, wallet entry or invoice is posted.'});
}));
r.get('/trips/:id',wrap(async(req,res)=>{
 if(req.user.role==='ADMIN')await new Promise((resolve,reject)=>adminOnly('payments.manage')(req,res,e=>e?reject(e):resolve()));
 const ride=await access(req,req.params.id);const s=await Snapshot.findOne({where:{rideId:ride.id}});
 if(!s)return res.json({finalised:false,invoice:ride.quote?.estimate?.invoice||null});
 const ctx=object(s.context);const invoice=ctx?.partnerOwnerId?{...s.calculation,commissionPayer:'PARTNER',partnerCommission:ctx.partnerCommission,driverWalletDeduction:ctx.driverResidualObligation}:s.calculation;
 const adjustments=await Adjustment.findAll({where:{snapshotId:s.id},order:[['id','ASC']]});
 res.json({finalised:true,snapshotId:s.id,invoice:req.user.role==='CUSTOMER'?publicInvoice(s.calculation):invoice,obligation:req.user.role==='CUSTOMER'?undefined:await Obligation.findOne({where:{snapshotId:s.id}}),adjustments:adjustments.map(a=>({id:a.id,kind:a.kind,reason:a.reason,delta:req.user.role==='CUSTOMER'?{customerPayable:object(a.delta).customerPayable}:a.delta,postingStatus:a.postingStatus,createdAt:a.createdAt}))});
}));
r.post('/trips/:id/collect-wallet',wrap(async(req,res)=>{
 if(!['SUPER_ADMIN','DRIVER'].includes(req.user.role))httpFail(403,'Authorised driver or Super Admin required');
 const result=await db.transaction(async transaction=>{const ride=await access(req,req.params.id,transaction);const s=await Snapshot.findOne({where:{rideId:ride.id},transaction});if(!s){if(!await db.models.UpiPaymentAttempt.count({where:{rideId:ride.id,status:'VERIFIED_PAID'},transaction}))httpFail(409,'Verified UPI payment required');return collectLegacyCommission(ride,transaction);}const changes=await Adjustment.count({where:{snapshotId:s.id},transaction});if(changes)httpFail(409,'Reconcile financial adjustments before collecting an original wallet obligation');return collectObligation(s,transaction);});res.json({obligation:result});
}));
r.post('/trips/:id/confirm-inclusive-total',superOnly,wrap(async(req,res)=>{
 const amount=decimal(minor(req.body.amount));const reason=String(req.body.reason||'').trim();if(reason.length<5||reason.length>1000)httpFail(400,'Approval reason required');
 const result=await db.transaction(async transaction=>{const ride=await access(req,req.params.id,transaction);if(ride.phase2SnapshotId||ride.status==='COMPLETED')httpFail(409,'Use an adjustment for a finalised fare');if(!ride.quote?.estimate?.financialContext)httpFail(409,'This booking has no approved Phase 2 policy');const metadata={...ride.metadata,approvedInclusiveTotal:{amount,approvedBy:req.user.id,approvedAt:new Date().toISOString(),reason}};await ride.update({metadata},{transaction});await AuditLog.create({actorId:req.user.id,action:'INCLUSIVE_TOTAL_APPROVED',entity:'Ride',entityId:String(ride.id),after:metadata.approvedInclusiveTotal,ip:req.ip},{transaction});return {rideId:ride.id,approvedInclusiveTotal:metadata.approvedInclusiveTotal};});res.json(result);
}));
r.post('/trips/:id/adjustments',superOnly,wrap(async(req,res)=>{
 const key=String(req.body.requestKey||''),reason=String(req.body.reason||'').trim(),kind=req.body.kind;
 if(!/^[a-zA-Z0-9_-]{8,64}$/.test(key)||reason.length<5||reason.length>1000||!['ADJUSTMENT','REVERSAL'].includes(kind))httpFail(400,'Request key, reason and adjustment kind required');
 const hash=crypto.createHash('sha256').update(JSON.stringify({rideId:req.params.id,kind,reason,components:req.body.components,discount:req.body.discount,confirmedTotal:req.body.confirmedTotal})).digest('hex');
 const result=await db.transaction(async transaction=>{
  const ride=await access(req,req.params.id,transaction);
  const previousRequest=await Adjustment.findOne({where:{requestKey:key},transaction});if(previousRequest){if(previousRequest.requestHash!==hash)httpFail(409,'Idempotency key reused for a different adjustment');return previousRequest;}
  const s=await Snapshot.findOne({where:{rideId:ride.id},transaction,lock:transaction.LOCK.UPDATE});if(!s)httpFail(409,'No Phase 2 snapshot; historic tax treatment cannot be inferred');
  if(await Adjustment.count({where:{snapshotId:s.id},transaction}))httpFail(409,'Reconcile the existing adjustment before recording another');
  const old=s.calculation,ctx=object(s.context);
  const replacement=kind==='REVERSAL'?null:calculate({components:req.body.components,discount:req.body.discount||'0.00',businessModel:old.businessModel,bookingSource:old.bookingSource,service:old.service,...ctx,confirmedTotal:req.body.confirmedTotal??null});
  const delta={};for(const [out,key] of Object.entries({customerPayable:'finalCustomerPayable',commission:'periyarCommission',gst:'gstAmount',platformFee:'platformFee',walletDeduction:'driverWalletDeduction'}))delta[out]=decimal((replacement?minor(replacement[key]):0n)-minor(old[key]));
  if(ctx?.partnerOwnerId){delta.partnerCommission=delta.commission;delta.driverResidual=decimal((replacement?minor(replacement.driverWalletDeduction)-minor(replacement.periyarCommission):0n)-(minor(old.driverWalletDeduction)-minor(old.periyarCommission)));}
  // Debit/credit memo is append-only. Cash refunds and wallet corrections await reconciliation.
  const a=await Adjustment.create({snapshotId:s.id,requestKey:key,requestHash:hash,kind,reason,delta,calculation:replacement||{reversedSnapshotId:s.id},createdBy:req.user.id,postingStatus:'PENDING_RECONCILIATION'},{transaction});
  await AuditLog.create({actorId:req.user.id,action:'FINANCIAL_'+kind,entity:'TripFinancialSnapshot',entityId:String(s.id),before:old,after:{adjustmentId:a.id,delta,replacement},ip:req.ip},{transaction});return a;
 });res.status(201).json(result);
}));
export default r;
