import {partnerFor,debitCommission} from '../partner/ledger.js';
import {commissionSplit} from '../partner/money.js';
import {sequelize as db,TripFinancialSnapshot as Snapshot,TripWalletObligation as Obligation,TripFinancialAdjustment as Adjustment,DriverWalletTransaction as Ledger,RideDriver,Payment,AuditLog} from '../models/index.js';
import {applicableVersion} from '../business/service.js';
import {calculate,publicInvoice,minor,decimal,fail,snapshotColumns} from './engine.js';
import {fromTariff} from './components.js';
import {lockWallet,change} from '../services/driverWallet.js';
export function source(req,body){return ['ADMIN','SUPER_ADMIN'].includes(req.user.role)?'ADMIN_CRM':req.bookingChannel==='CUSTOMER_MOBILE_APP'?'CUSTOMER_MOBILE_APP':'CUSTOMER_WEB';}
export async function contextFor(service,transaction){if(process.env.PHASE2_FINANCE_ENABLED!=='true')return null;const v=await applicableVersion(db,transaction);const rule=v?.config?.farePolicy?.services?.[service];if(!v?.config?.farePolicy?.enabled||!rule)return null;if(rule.caApproval?.approved!==true)fail('CA approval required before financial activation',409);return {configVersionId:v.id,settings:v.config,rule};}
export async function quoteFinance(req,body,result,transaction,overrideContext){
 const ctx=overrideContext===undefined?await contextFor(result.estimate.service,transaction):overrideContext;
 if(!ctx)return result;
 const e=result.estimate;
 if(e.invoice)fail('Invoice already calculated; use the original tariff estimate');
 const components=fromTariff({estimate:e,settings:ctx.settings,rule:ctx.rule});
 const discount=decimal(BigInt(e.promotion?.totalDiscountPaise||0));
 const model=e.service==='DRIVER_RENT'?'ACTING':body.businessModel&&body.businessModel!=='REVIEW_REQUIRED'?body.businessModel:'UNASSIGNED';
 const financial=calculate({components,discount,businessModel:model,bookingSource:ctx.bookingSource||source(req,body),service:e.service,...ctx});
 e.financialEstimate=financial;
 e.financialContext={...ctx,bookingSource:ctx.bookingSource||source(req,body)};e.invoice=publicInvoice(financial);e.tariffTotal=e.promotion?.basePaise!=null?Number(e.promotion.basePaise)/100:e.total;e.total=Number(financial.finalCustomerPayable);return result;
}
export function visibleEstimate(estimate){const {financialContext,financialEstimate,...e}=estimate;return e;}
export async function collectObligation(snapshot,transaction){
 let o=await Obligation.findOne({where:{snapshotId:snapshot.id},transaction,lock:transaction.LOCK.UPDATE});if(!o||o.status!=='PENDING')return o;
 if(process.env.DRIVER_WALLET_ENABLED!=='true')return o;
 if((typeof snapshot.context==='string'?JSON.parse(snapshot.context):snapshot.context)?.deferWalletUntilPayment){const ride=await db.models.Ride.findByPk(snapshot.rideId,{transaction});if(ride?.paymentStatus!=='PAID')return o;}
 const wallet=await lockWallet(o.driverId,transaction),ref='phase2-'+snapshot.id;
 const existing=await Ledger.findOne({where:{driverId:o.driverId,type:'DEDUCTION',referenceId:ref},transaction});
 if(existing){if(existing.status!=='COMPLETED'||minor(existing.amount)!==minor(o.amount))fail('Wallet posting conflict',409);await o.update({status:'SETTLED',ledgerId:existing.id,settledAt:new Date()},{transaction});return o;}
 if(minor(wallet.availableBalance)<minor(o.amount))return o; // No negative-wallet policy has been authorised.
 const n=Number(minor(o.amount));if(!Number.isSafeInteger(n))fail('Wallet amount exceeds supported range');
 await change(wallet,-n,0,0,transaction);
 const ledger=await Ledger.create({driverId:o.driverId,type:'DEDUCTION',direction:'DEBIT',amount:o.amount,status:'COMPLETED',referenceId:ref,note:'Phase 2 invoice commission + customer GST + platform fee; snapshot '+snapshot.id},{transaction});
 await o.update({status:'SETTLED',ledgerId:ledger.id,settledAt:new Date()},{transaction});return o;
}
export async function finalFinance(ride,{tariffEstimate,waiting,extras,elapsedSeconds},transaction,actorId){
 const context=ride.quote?.estimate?.financialContext;if(!context)return null;
 if(!transaction)fail('Final financial posting requires a database transaction',409);
 const existing=await Snapshot.findOne({where:{rideId:ride.id},transaction});if(existing)return existing;
 const components=fromTariff({estimate:tariffEstimate,settings:context.settings,rule:context.rule,waiting,extras,elapsedSeconds});
 const result=calculate({components,discount:decimal(BigInt(ride.quote?.estimate?.promotion?.totalDiscountPaise||0)),businessModel:ride.businessModel,bookingSource:ride.bookingSource,service:ride.service,...context,confirmedTotal:ride.metadata?.approvedInclusiveTotal?.amount??null});
 if(result.paymentRecipient==='DRIVER'){
  const links=await RideDriver.findAll({where:{rideId:ride.id,status:'ASSIGNED'},transaction});
  if(!ride.assignedDriverId||new Set(links.map(x=>x.driverId)).size>1)fail('Explicit wallet responsibility allocation is required for multiple drivers');
  if(ride.paymentPreference==='WALLET')fail('Direct-paid driver trips cannot also debit a customer wallet');
  if(ride.paymentPreference==='RAZORPAY')fail('Direct-paid driver trips cannot also collect through the company gateway');
 }
 const partnerOwnerId=await partnerFor(ride,transaction);
 const split=commissionSplit(minor(result.driverWalletDeduction),minor(partnerOwnerId?result.periyarCommission:'0.00'));
 const snapshot=await Snapshot.create({rideId:ride.id,driverId:ride.assignedDriverId,ownerId:ride.attachedOwnerId,configVersionId:context.configVersionId,...snapshotColumns(result),calculation:result,context:{...context,partnerOwnerId,partnerCommission:decimal(split.partner),driverResidualObligation:decimal(split.driver),deferWalletUntilPayment:process.env.PHASE1_PAYMENTS_ENABLED==='true'&&!['WALLET','RAZORPAY'].includes(ride.paymentPreference)},approvedBy:actorId||null},{transaction});
 await AuditLog.create({actorId:actorId||null,action:'TRIP_FINANCIAL_SNAPSHOT_FINALISED',entity:'TripFinancialSnapshot',entityId:String(snapshot.id),after:{rideId:ride.id,calculation:result}},{transaction});
 if(partnerOwnerId)await debitCommission(ride,partnerOwnerId,result.periyarCommission,transaction,actorId);
 if(result.paymentRecipient==='DRIVER'&&split.driver>0n){await Obligation.create({snapshotId:snapshot.id,driverId:ride.assignedDriverId,amount:decimal(split.driver)},{transaction});await collectObligation(snapshot,transaction);}
 return snapshot;
}
export async function frozenSettlement(ride,transaction){
 const s=await Snapshot.findByPk(ride.phase2SnapshotId,{transaction});if(!s)fail('Financial snapshot missing',409);
 const total=Number(s.calculation.finalCustomerPayable),payments=await Payment.findAll({where:{rideId:ride.id,status:'SUCCESS'},transaction});
 const paid=payments.reduce((n,p)=>n+minor(p.amount)-BigInt(p.refundedPaise||0),0n),bill=minor(s.calculation.finalCustomerPayable);
 await ride.update({paymentStatus:paid>=bill?'PAID':paid>0n?'PARTIAL':'UNPAID'},{transaction});
 return {total,paid:Number(decimal(paid)),outstanding:Number(decimal(paid>=bill?0n:bill-paid)),invoice:s.calculation,timing:ride.metadata?.timing};
}
export async function prepareTariff(result,transaction,overrideContext){
 const ctx=overrideContext===undefined?await contextFor(result.estimate.service,transaction):overrideContext;
 if(ctx){const components=fromTariff({estimate:result.estimate,settings:ctx.settings,rule:ctx.rule});result.estimate.total=Number(decimal(Object.values(components).reduce((s,v)=>s+minor(v),0n)));}
 return ctx;
}
