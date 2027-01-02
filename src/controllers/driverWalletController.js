import {applicableVersion} from '../business/service.js';
import {DriverProfile as BusinessDriverProfile} from '../models/index.js';
import {notifyLocalized} from '../services/fcm.js';
import {walletSettings,requireWalletSettings} from '../services/driverWalletSettings.js';
import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import Sequelize from 'sequelize';
import {sequelize,DriverWallet,DriverWalletTransaction as Ledger,DriverPayoutRequest as Payout,AuditLog} from '../models/index.js';
import {wrap,fail} from '../utils/http.js';
import {paise,rupees} from '../services/paise.js';
import {requireEnabled,amount,key,lockWallet,change} from '../services/driverWallet.js';
import {assertNewRazorpayOrdersEnabled} from './paymentsController.js';
const {Op}=Sequelize;
const tx=fn=>sequelize.transaction(fn);
const gateway=()=>{if(!process.env.RAZORPAY_KEY_ID||!process.env.RAZORPAY_KEY_SECRET)fail(503,'Gateway unavailable');return new Razorpay({key_id:process.env.RAZORPAY_KEY_ID,key_secret:process.env.RAZORPAY_KEY_SECRET});};
const text=(v,max)=>{if(typeof v!=='string'||!v.trim()||v.trim().length>max)fail(400,'Invalid text field');return v.trim();};
const page=req=>{const p=Number(req.query.page||1);if(!Number.isInteger(p)||p<1||p>10000)fail(400,'Invalid page');return p;};
const audit=(req,action,id,after,transaction)=>AuditLog.create({actorId:req.user.id,action,entity:'DriverWallet',entityId:String(id),after,ip:req.ip},{transaction});
const mask=p=>p?{method:p.method,upi_id:p.upiId? p.upiId.slice(0,2)+'***':null,account_number:p.accountNumber?'****'+p.accountNumber.slice(-4):null,ifsc_code:p.ifscCode,account_holder_name:p.accountHolderName}:null;
export const wallet=wrap(async(req,res)=>{
 requireEnabled();const id=req.user.id,p=page(req),filter=String(req.query.filter||'ALL');
 const types={EARNINGS:['TRIP_EARNING','INCENTIVE'],DEPOSITS:['DEPOSIT'],WITHDRAWALS:['WITHDRAWAL']};
 if(filter!=='ALL'&&!types[filter])fail(400,'Invalid filter');
 const result=await tx(async transaction=>{
 const w=await lockWallet(id,transaction);
 const now=new Date(Date.now()+19800000),day=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())-19800000);
 const week=new Date(day.getTime()-((now.getUTCDay()+6)%7)*86400000);
 const month=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1)-19800000);
 const sum=async start=>String(await Ledger.sum('amount',{where:{driverId:id,type:'TRIP_EARNING',status:'COMPLETED',createdAt:{[Op.gte]:start}},transaction})||0);
 const where={driverId:id};if(types[filter])where.type={[Op.in]:types[filter]};
 const rows=await Ledger.findAndCountAll({where,transaction,order:[['id','DESC']],limit:30,offset:(p-1)*30,attributes:{exclude:['providerPaymentId','providerOrderId']}});
 const saved=await Payout.findOne({where:{driverId:id},order:[['id','DESC']],transaction});
 const settings=await walletSettings(transaction);
 const profile=await BusinessDriverProfile.findOne({where:{userId:id},transaction});
 const version=await applicableVersion(sequelize,transaction);
 const centralCommission=['COMPANY','ATTACHED'].includes(profile?.businessModel)?version?.config?.attachedCommissionPct:profile?.businessModel==='ACTING'?version?.config?.actingCommissionPct:null;
 return {min_payout_amount:settings.min_payout_amount,commission_bps:centralCommission==null?null:paise(centralCommission),business_model:profile?.businessModel||'REVIEW_REQUIRED',wallet_eligible:['COMPANY','ATTACHED','ACTING'].includes(profile?.businessModel),available_balance:w.availableBalance,pending_payout_balance:w.pendingPayoutBalance,total_earned:w.totalEarned,currency:'INR',today_earnings:await sum(day),week_earnings:await sum(week),month_earnings:await sum(month),saved_payout_method:mask(saved),transactions:rows.rows,total:rows.count,page:p};
 });res.json(result);
});
export const deposit=wrap(async(req,res)=>{
 const profile=await BusinessDriverProfile.findOne({where:{userId:req.user.id}});
 if(!['COMPANY','ATTACHED','ACTING'].includes(profile?.businessModel))fail(422,'New wallet deposits require classified drivers');
 requireEnabled();const id=req.user.id,n=amount(req.body.amount),ref=key(req.body.requestKey);
 // Never mix synthetic credits with a real financial ledger.
 if(req.body.sandbox===true)fail(403,'Synthetic wallet credits are not supported in the financial ledger');
 if(process.env.NODE_ENV!=='production')fail(503,'Real wallet deposits require production gateway');
 assertNewRazorpayOrdersEnabled();
 const row=await tx(async transaction=>{
 await lockWallet(id,transaction);
 const existing=await Ledger.findOne({where:{driverId:id,type:'DEPOSIT',referenceId:ref},transaction});
 if(existing){if(paise(existing.amount)!==n)fail(409,'Request amount differs');return existing;}
 const order=await gateway().orders.create({amount:n,currency:'INR',receipt:'dw_'+crypto.randomBytes(12).toString('hex'),notes:{driverId:String(id),purpose:'driver_wallet'}});
 return Ledger.create({driverId:id,type:'DEPOSIT',direction:'CREDIT',amount:rupees(n),status:'PENDING',referenceId:ref,providerOrderId:order.id},{transaction});
 });
 res.json({id:row.id,status:row.status,orderId:row.providerOrderId,amount:n,currency:'INR',keyId:process.env.RAZORPAY_KEY_ID});
});
export const verifyDeposit=wrap(async(req,res)=>{
 requireEnabled();if(process.env.NODE_ENV!=='production')fail(503,'Real wallet deposits require production gateway');const id=req.user.id,{razorpay_order_id:o,razorpay_payment_id:p,razorpay_signature:s}=req.body;
 if(!o||!p||typeof s!=='string'||!/^[a-f0-9]{64}$/.test(s))fail(400,'Invalid gateway response');
 const g=gateway(),expected=crypto.createHmac('sha256',process.env.RAZORPAY_KEY_SECRET).update(o+'|'+p).digest('hex');
 if(!crypto.timingSafeEqual(Buffer.from(s),Buffer.from(expected)))fail(403,'Invalid signature');
 const row=await Ledger.findOne({where:{driverId:id,type:'DEPOSIT',providerOrderId:o}});if(!row)fail(404,'Order not found');
 const payment=await g.payments.fetch(p);
 if(payment.order_id!==o||payment.status!=='captured'||payment.currency!=='INR'||Number(payment.amount)!==paise(row.amount)||Number(payment.amount_refunded||0)!==0)fail(409,'Payment not captured or mismatched');
 const result=await tx(async transaction=>{
 const w=await lockWallet(id,transaction),r=await Ledger.findByPk(row.id,{transaction,lock:transaction.LOCK.UPDATE});
 if(r.status==='COMPLETED'){if(r.providerPaymentId!==p)fail(409,'Already settled');return r;}
 if(r.status!=='PENDING')fail(409,'Order not pending');
 await change(w,paise(r.amount),0,0,transaction);await r.update({status:'COMPLETED',providerPaymentId:p},{transaction});return r;
 });await notifyLocalized(id,'WALLET_CREDIT',{type:'wallet',transactionId:result.id},'wallet:deposit:'+result.id);res.json({id:result.id,status:result.status});
});
export const withdraw=wrap(async(req,res)=>{
 requireEnabled();const id=req.user.id,n=amount(req.body.amount),ref=key(req.body.requestKey);

 const method=req.body.method;let details={};
 if(method==='UPI'){const upiId=text(req.body.upi_id,120);if(!/^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$/.test(upiId))fail(400,'Invalid UPI ID');details={upiId};}
 else if(method==='BANK_TRANSFER'){const accountNumber=text(req.body.account_number,40),ifscCode=text(req.body.ifsc_code,11).toUpperCase();if(!/^\d{6,34}$/.test(accountNumber)||!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifscCode))fail(400,'Invalid bank details');details={accountNumber,ifscCode,accountHolderName:text(req.body.account_holder_name,140)};}
 else fail(400,'Invalid payout method');
 const result=await tx(async transaction=>{
 const w=await lockWallet(id,transaction),existing=await Payout.findOne({where:{driverId:id,requestKey:ref},transaction});
 if(existing){if(paise(existing.amount)!==n||existing.method!==method)fail(409,'Request differs');return existing;}
 const settings=await requireWalletSettings(transaction);if(n<amount(settings.min_payout_amount))fail(400,'Minimum payout is INR '+settings.min_payout_amount);
 await change(w,-n,n,0,transaction);
 const p=await Payout.create({driverId:id,amount:rupees(n),method,...details,status:'PENDING',requestKey:ref},{transaction});
 await Ledger.create({driverId:id,type:'WITHDRAWAL',direction:'DEBIT',amount:rupees(n),status:'PENDING',referenceId:String(p.id)},{transaction});return p;
 });await notifyLocalized(id,'PAYOUT_REQUESTED',{type:'wallet',payoutId:result.id},'wallet:request:'+result.id);res.status(201).json({id:result.id,status:result.status,amount:result.amount});
});
export const listPayouts=wrap(async(req,res)=>{
 requireEnabled();const p=page(req),status=req.query.status,where={};
 if(status){if(!['PENDING','APPROVED','PAID','REJECTED'].includes(status))fail(400,'Invalid status');where.status=status;}
 const rows=await Payout.findAndCountAll({where,order:[['id','DESC']],limit:30,offset:(p-1)*30});res.json({items:rows.rows,total:rows.count,page:p});
});
export const settle=paid=>wrap(async(req,res)=>{
 requireEnabled();const note=text(req.body.admin_note,500),reference=paid?text(req.body.payment_reference,120):null;
 const initial=await Payout.findByPk(req.params.id);if(!initial)fail(404,'Payout missing');
 const result=await tx(async transaction=>{
 const w=await lockWallet(initial.driverId,transaction),p=await Payout.findByPk(initial.id,{transaction,lock:transaction.LOCK.UPDATE});
 const status=paid?'PAID':'REJECTED';
 if(p.status===status){if(paid&&p.paymentReference!==reference)fail(409,'Payment reference differs');return p;}
 if(!['PENDING','APPROVED'].includes(p.status))fail(409,'Payout already finalized');
 const n=paise(p.amount),l=await Ledger.findOne({where:{driverId:p.driverId,type:'WITHDRAWAL',referenceId:String(p.id)},transaction,lock:transaction.LOCK.UPDATE});
 if(!l||l.status!=='PENDING')fail(409,'Ledger requires reconciliation');
 await change(w,paid?0:n,-n,0,transaction);
 await l.update({status:paid?'COMPLETED':'REJECTED',note},{transaction});
 await p.update({status,adminNote:note,processedBy:req.user.id,processedAt:new Date(),paymentReference:reference},{transaction});
 await audit(req,'DRIVER_PAYOUT_'+status,p.id,{amount:p.amount,note,paymentReference:reference},transaction);return p;
 });await notifyLocalized(result.driverId,paid?'PAYOUT_PAID':'PAYOUT_REJECTED',{type:'wallet',payoutId:result.id},'wallet:settle:'+result.id);res.json({id:result.id,status:result.status});
});
export const adjust=wrap(async(req,res)=>{
 requireEnabled();const id=req.params.driverId,n=amount(req.body.amount),ref=key(req.body.requestKey),note=text(req.body.note,500),direction=req.body.direction;
 if(!['CREDIT','DEBIT'].includes(direction))fail(400,'Invalid direction');
 const type=direction==='CREDIT'?'INCENTIVE':'DEDUCTION';
 const result=await tx(async transaction=>{
 const w=await lockWallet(id,transaction),existing=await Ledger.findOne({where:{driverId:id,type,referenceId:ref},transaction});
 if(existing){if(paise(existing.amount)!==n)fail(409,'Request differs');return existing;}
 await change(w,direction==='CREDIT'?n:-n,0,0,transaction);
 const row=await Ledger.create({driverId:id,type,direction,amount:rupees(n),status:'COMPLETED',referenceId:ref,note},{transaction});
 await audit(req,'DRIVER_WALLET_ADJUST',id,{direction,amount:row.amount,note,reference:ref},transaction);return row;
 });res.json(result);
});

export const cashDeposit=wrap(async(req,res)=>{
 requireEnabled();const id=req.params.driverId,n=amount(req.body.amount),receipt=text(req.body.receipt,100),note=text(req.body.note,300);
 const ref='office-cash-'+crypto.createHash('sha256').update(receipt.toUpperCase()).digest('hex');
 const result=await tx(async transaction=>{
  const w=await lockWallet(id,transaction);
  const profile=await BusinessDriverProfile.findOne({where:{userId:id},transaction});
  if(!['COMPANY','ATTACHED','ACTING'].includes(profile?.businessModel))fail(422,'Only classified drivers can fund this wallet');
  const existing=await Ledger.findOne({where:{providerPaymentId:ref},transaction});
  if(existing){if(Number(existing.driverId)!==Number(id)||paise(existing.amount)!==n)fail(409,'Receipt already recorded');return existing;}
  await change(w,n,0,0,transaction);
  const row=await Ledger.create({driverId:id,type:'DEPOSIT',direction:'CREDIT',amount:rupees(n),status:'COMPLETED',referenceId:ref,providerPaymentId:ref,note:'Office cash receipt '+receipt+' — '+note},{transaction});
  await audit(req,'DRIVER_WALLET_OFFICE_CASH',id,{receipt,amount:row.amount,note},transaction);
  return row;
 });
 res.json(result);
});

export const adminWalletSummary=wrap(async(req,res)=>{
 const id=req.params.driverId,p=page(req);
 const w=await DriverWallet.findByPk(id);
 const rows=await Ledger.findAndCountAll({where:{driverId:id},order:[['id','DESC']],limit:30,offset:(p-1)*30});
 res.json({available_balance:w?.availableBalance||'0.00',pending_payout_balance:w?.pendingPayoutBalance||'0.00',transactions:rows.rows,total:rows.count});
});
