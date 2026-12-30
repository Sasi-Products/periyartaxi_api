import { registrationOnlyUser } from '../services/registrationToastPolicy.js';
import { syncRideRewards, lockCustomer, enabled as rewardsEnabled } from "../services/rewards.js";
import crypto from "crypto";
import Razorpay from "razorpay";
import { Ride, Payment, User, UpiPaymentAttempt, sequelize } from "../models/index.js";
import { wrap, fail, positive } from "../utils/http.js";
import {collectObligation} from '../finance/service.js';
import { recalculate } from "../services/rideFinance.js";
import { branchGuard } from "../middleware/auth.js";
import { paise, rupees } from '../services/paise.js';
import { atomic as walletTransaction, releaseRide, requestKey } from '../services/walletLedger.js';
import {Op} from "sequelize";
import { audit } from "../services/audit.js";

function ensureDepotReturnResolved(ride,settlement){if(settlement.depotDistance?.status==='REQUIRES_RETURN_ROUTE_REVIEW')fail(409,'Cannot settle trip: Google return route from actual drop to depot must be reviewed first');}
const getGateway=()=>{if(!process.env.RAZORPAY_KEY_ID||!process.env.RAZORPAY_KEY_SECRET)fail(503,'Razorpay is not configured');return new Razorpay({key_id:process.env.RAZORPAY_KEY_ID,key_secret:process.env.RAZORPAY_KEY_SECRET})};
export function assertNewRazorpayOrdersEnabled(env=process.env){
 const key=env.RAZORPAY_KEY_ID||'';
 const permitted=env.NODE_ENV==='production'
   ? /^rzp_live_/.test(key)&&env.RAZORPAY_LIVE_APPROVED==='true'
   : /^rzp_test_/.test(key);
 if(!permitted)fail(503,'New online payments are disabled for this environment');
}
async function allowRide(req,ride){if(!ride)fail(404,'Trip missing');if(req.user.role==='CUSTOMER'&&ride.customerId!==req.user.id)fail(403,'Not your trip');if(req.user.role==='ADMIN')branchGuard(req,ride.branchId);if(req.user.role==='DRIVER'&&ride.assignedDriverId!==req.user.id)fail(403,'Not your trip')}
export const list =wrap(async(req,res)=>{const where={};if(req.query.rideId){const ride=await Ride.findByPk(positive(req.query.rideId));await allowRide(req,ride);where.rideId=ride.id;}else if(req.user.role==='CUSTOMER'){const rides=await Ride.findAll({where:{customerId:req.user.id},attributes:['id']});where.rideId=rides.map(x=>x.id)}else if(req.user.role==='DRIVER')where.collectedBy=req.user.id;else if(req.user.role==='ADMIN'){const rides=await Ride.findAll({where:{branchId:req.user.branchId},attributes:['id']});where.rideId=rides.map(x=>x.id)}
 res.json(await Payment.findAll({where,order:[['id','DESC']],limit:500}))});
const assertNoOpenUpi=async(ride,transaction)=>{if(await UpiPaymentAttempt.count({where:{rideId:ride.id,status:{[Op.notIn]:["PAYMENT_EXPIRED","REFUNDED","VERIFIED_PAID"]}},transaction}))fail(409,"Reconcile the open UPI payment before collecting another payment");};
const lockRide=(id,transaction)=>Ride.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE});
export const cash=wrap(async(req,res)=>{
 const amount=paise(req.body.amount);
 const cashRequestKey=req.get("Idempotency-Key")?requestKey(req.get("Idempotency-Key")):null;
 if(!amount||amount>100000000)fail(400,'Invalid cash amount');
 const {payment,replayed}=await walletTransaction(async transaction=>{
   const ride=await lockRide(positive(req.params.rideId),transaction);
   await allowRide(req,ride);
   if(ride.customerId && rewardsEnabled())await lockCustomer(ride.customerId,transaction);
   if(cashRequestKey){
     const prior=await Payment.findOne({where:{rideId:ride.id,cashRequestKey},transaction});
     if(prior){
       if(paise(prior.amount)!==amount||prior.collectedBy!==req.user.id)fail(409,'Cash request key conflict');
       return {payment:prior,replayed:true};
     }
   }
   if(ride.status!=='COMPLETED')fail(409,'Finish the trip before collecting cash');
   await assertNoOpenUpi(ride,transaction);
   if(await Payment.count({where:{rideId:ride.id,method:'RAZORPAY',status:'CREATED'},transaction}))
     fail(409,'Reconcile the open Razorpay payment before collecting cash','PAYMENT_PENDING');
   const totals=await recalculate(ride,transaction);
   ensureDepotReturnResolved(ride,totals);
   const due=paise(totals.outstanding);
   if(amount>due)fail(422,'Amount exceeds outstanding balance');
   if(ride.paymentPreference==='WALLET')await releaseRide(ride,transaction);
   const result=await Payment.create({rideId:ride.id,customerId:ride.customerId,collectedBy:req.user.id,
     amount:rupees(amount),cashRequestKey,method:'CASH',status:'SUCCESS',notes:req.body.notes||null},{transaction});
   await ride.update({paymentStatus:amount===due?'PAID':'PARTIAL'},{transaction});
   if(ride.paymentStatus==='PAID'&&ride.phase2SnapshotId){const snapshot=await sequelize.models.TripFinancialSnapshot.findByPk(ride.phase2SnapshotId,{transaction});if(snapshot)await collectObligation(snapshot,transaction);}
   await syncRideRewards(ride,Number(ride.finalFare),transaction);
   return {payment:result,replayed:false};
 });
 if(!replayed)await audit(req,'CASH_RECORDED','Payment',payment.id);
 res.status(replayed?200:201).json(payment);
});
export const createOrder=wrap(async(req,res)=>{
 const payment=await sequelize.transaction({isolationLevel:'READ COMMITTED'},async transaction=>{
   const ride=await lockRide(positive(req.params.rideId),transaction);
   await allowRide(req,ride);
   if(['ATTACHED','ACTING'].includes(ride.businessModel))fail(409,'Pay the assigned driver exactly the invoice total; company gateway collection is not permitted for this trip');
   if(ride.status!=='COMPLETED')fail(409,'Trip must finish before payment');
   await assertNoOpenUpi(ride,transaction);
   const totals=await recalculate(ride,transaction);
   ensureDepotReturnResolved(ride,totals);
   const amount=paise(totals.outstanding);
   if(!amount)fail(409,'Trip is fully paid');
   const pending=await Payment.findAll({where:{rideId:ride.id,method:'RAZORPAY',status:'CREATED'},transaction});
   if(pending.length){
     if(pending.length!==1||!pending[0].providerOrderId||paise(pending[0].amount)!==amount)
       fail(409,'Existing Razorpay orders require operator reconciliation','PAYMENT_PENDING');
     return pending[0];
   }
   if (ride.customerId && registrationOnlyUser(await User.findByPk(ride.customerId,{transaction}))) fail(403,'Use cash until customer account verification is available.');
   assertNewRazorpayOrdersEnabled();
   const gateway=getGateway();
   if(ride.paymentPreference==='WALLET')await releaseRide(ride,transaction);
   const order=await gateway.orders.create({amount,currency:'INR',receipt:`ride_${ride.id}_${Date.now()}`,notes:{rideId:String(ride.id)}});
   return Payment.create({rideId:ride.id,customerId:ride.customerId,amount:rupees(amount),method:'RAZORPAY',status:'CREATED',providerOrderId:order.id},{transaction});
 });
 res.json({orderId:payment.providerOrderId,amount:paise(payment.amount),currency:'INR',keyId:process.env.RAZORPAY_KEY_ID,recordId:payment.id});
});
async function markPaid(orderId,paymentId,req){
 const rec=await Payment.findOne({where:{providerOrderId:orderId}});
 if(!rec)fail(404,'Payment order not found');
 if(rec.status==='SUCCESS'){
   if(rec.providerPaymentId!==paymentId)fail(409,'Payment order already settled');
   return rec;
 }
 const rzpPayment=await getGateway().payments.fetch(paymentId);
 if(rzpPayment.order_id!==orderId||rzpPayment.status!=='captured'||rzpPayment.currency!=='INR'||
      Number(rzpPayment.amount)!==paise(rec.amount))
   fail(409,'Payment not captured or amount mismatch');
 const result=await walletTransaction(async transaction=>{
   const ride=await lockRide(rec.rideId,transaction);
   if(ride.customerId && rewardsEnabled())await lockCustomer(ride.customerId,transaction);
   const payment=await Payment.findByPk(rec.id,{transaction,lock:transaction.LOCK.UPDATE});
   if(payment.status==='SUCCESS'){
     if(payment.providerPaymentId!==paymentId)fail(409,'Payment order already settled');
     return payment;
   }
   if(payment.status!=='CREATED')fail(409,'Payment requires operator reconciliation');
   const totals=await recalculate(ride,transaction);
   ensureDepotReturnResolved(ride,totals);
   const due=paise(totals.outstanding), amount=paise(payment.amount);
   if(amount>due)fail(409,'Captured amount requires operator reconciliation');
   await payment.update({status:'SUCCESS',providerPaymentId:paymentId},{transaction});
   if(ride.paymentPreference==='WALLET')await releaseRide(ride,transaction);
   await ride.update({paymentStatus:amount===due?'PAID':'PARTIAL'},{transaction});
   await syncRideRewards(ride,Number(ride.finalFare),transaction);
   return payment;
 });
 if(req)await audit(req,'RAZORPAY_CAPTURED','Payment',result.id);
 return result;
}
export const verify =wrap(async(req,res)=>{const {razorpay_order_id:orderId,razorpay_payment_id:paymentId,razorpay_signature:signature}=req.body;
 if(!process.env.RAZORPAY_KEY_SECRET)fail(503,'Razorpay is not configured');
 if(!orderId||!paymentId||!signature)fail(400,'Missing gateway response');const rec=await Payment.findOne({where:{providerOrderId:orderId}});if(!rec)fail(404,'Unknown order');const ride=await Ride.findByPk(rec.rideId);await allowRide(req,ride);
 const expected=crypto.createHmac('sha256',process.env.RAZORPAY_KEY_SECRET||'').update(`${orderId}|${paymentId}`).digest('hex');if(!/^[a-f0-9]{64}$/.test(signature)||!crypto.timingSafeEqual(Buffer.from(signature),Buffer.from(expected)))fail(403,'Payment signature invalid');res.json(await markPaid(orderId,paymentId,req))});
export async function applyRideRefund(record,providerPayment){
 const amount=Number(providerPayment.amount_refunded);
 if(providerPayment.id!==record.providerPaymentId || providerPayment.order_id!==record.providerOrderId ||
   providerPayment.currency!=='INR'||Number(providerPayment.amount)!==paise(record.amount)||
   !Number.isSafeInteger(amount)||amount<1||amount>paise(record.amount))fail(409,'Provider refund does not match the settled ride');
 return walletTransaction(async transaction=>{
   const ride=await lockRide(record.rideId,transaction);
   const payment=await Payment.findByPk(record.id,{transaction,lock:transaction.LOCK.UPDATE});
   if(amount<=Number(payment.refundedPaise||0)||payment.status==='REVERSED')return;
   if(payment.status!=='SUCCESS')fail(409,'Payment is not settled');
   await payment.update({refundedPaise:amount,status:amount===paise(payment.amount)?'REVERSED':'SUCCESS'},{transaction});
   await recalculate(ride,transaction);
 });
}
export const webhook =wrap(async(req,res)=>{if(!Buffer.isBuffer(req.body))fail(400,'Raw event body is required');if(!process.env.RAZORPAY_WEBHOOK_SECRET)fail(503,'Webhook secret not configured');const signature=req.headers['x-razorpay-signature']||'';const expected=crypto.createHmac('sha256',process.env.RAZORPAY_WEBHOOK_SECRET).update(req.body).digest('hex');if(!/^[a-f0-9]{64}$/.test(signature)||!crypto.timingSafeEqual(Buffer.from(signature),Buffer.from(expected)))fail(403,'Invalid webhook signature');
 const payload=JSON.parse(req.body.toString('utf8'));if(['payment.captured','order.paid'].includes(payload.event)){const payment=payload.payload?.payment?.entity;if(payment?.order_id&&payment?.id)await markPaid(payment.order_id,payment.id,null)}
 if(payload.event==='refund.processed'){
   const event=payload.payload?.refund?.entity;
   const id=event?.payment_id;
   const record=id&&await Payment.findOne({where:{providerPaymentId:id,method:'RAZORPAY'}});
   if(record&&event?.id&&payload.payload?.payment?.entity?.captured!==false){
     const gateway=getGateway();
     const [refund,payment]=await Promise.all([gateway.payments.fetchRefund(id,event.id),gateway.payments.fetch(id)]);
     if(refund.id!==event.id || refund.payment_id!==id || refund.status!=='processed' ||
       refund.currency!=='INR' || !Number.isSafeInteger(refund.amount) || refund.amount<1 ||
       payment.amount_refunded<refund.amount)fail(409,'Provider refund is awaiting reconciliation');
     await applyRideRefund(record,payment);
   }
 }
 res.json({ok:true})});
