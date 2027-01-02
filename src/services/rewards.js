import {firstNAvailable} from './firstRidePolicy.js';
import {quoteFinance,prepareTariff} from '../finance/service.js';
import { registrationOnlyUser } from './registrationToastPolicy.js';
import { QueryTypes } from 'sequelize';
import { sequelize, User } from '../models/index.js';
import { fail } from '../utils/http.js';
import { paise, rupees } from './paise.js';

export const rows=(sql,replacements,transaction)=>sequelize.query(sql,{type:QueryTypes.SELECT,replacements,transaction});
export const query=(sql,replacements,transaction)=>sequelize.query(sql,{replacements,transaction});
export const one=async(...args)=>(await rows(...args))[0];
export const enabled=()=>process.env.REWARDS_ENABLED==='true';
export const program=async t=>{
  const row=await one('SELECT config FROM reward_program WHERE id=1',{},t);
  return row?json(row.config):{active:false,services:[]};
};
export const json=value=>typeof value==='string'?JSON.parse(value):value;
export const couponCode=value=>{
  const code=String(value||'').trim().toUpperCase();
  if(!/^[A-Z0-9_-]{2,32}$/.test(code))fail(400,'Invalid coupon code');
  return code;
};
export async function lockCustomer(customer,t){
  await User.findByPk(customer,{transaction:t,lock:t.LOCK.UPDATE,attributes:['id']});
}
async function lots(customer,t,expired=false){
  return rows(`SELECT e.id,e.points,e.expires_at AS expiresAt,e.points-COALESCE(a.used,0) AS remaining
    FROM reward_entries e LEFT JOIN (SELECT credit_id,SUM(points) used FROM reward_allocations GROUP BY credit_id) a ON a.credit_id=e.id
    WHERE e.customer_id=:customer AND e.points>0
      AND (:expired OR e.expires_at IS NULL OR e.expires_at>CURRENT_TIMESTAMP)
      AND e.points>COALESCE(a.used,0) ORDER BY e.expires_at IS NULL,e.expires_at,e.id`,{customer,expired},t);
}
const sum=(items,key)=>items.reduce((n,item)=>n+Number(item[key]),0);
export async function balance(customer,t){
  const credits=await lots(customer,t);
  const debt=Number((await one('SELECT COALESCE(SUM(debt_delta),0) AS total FROM reward_entries WHERE customer_id=:customer',{customer},t)).total);
  return {credits,debt,available:Math.max(0,sum(credits,'remaining')-debt)};
}
export async function post({customer,branch=null,ride=null,kind,points,debtDelta=0,expires=null,actor=null,reason=null,reference},t){
  const [id]=await query(`INSERT INTO reward_entries (customer_id,branch_id,ride_id,kind,points,debt_delta,expires_at,actor_id,reason,reference)
    VALUES (:customer,:branch,:ride,:kind,:points,:debtDelta,:expires,:actor,:reason,:reference)`,
  {customer,branch,ride,kind,points,debtDelta,expires,actor,reason,reference},t);
  return id;
}
async function allocate(id,credits,amount,t){
  let remaining=amount;
  for(const credit of credits){
    const points=Math.min(Number(credit.remaining),remaining);
    if(points>0)await query('INSERT INTO reward_allocations VALUES (:id,:credit,:points)',{id,credit:credit.id,points},t);
    remaining-=points;
    if(!remaining)break;
  }
  if(remaining)fail(409,'Reward allocation changed');
}
async function repayDebt(customer,reference,t){
  const {credits,debt}=await balance(customer,t);
  const points=Math.min(debt,sum(credits,'remaining'));
  if(points<=0)return;
  const debit=await post({customer,kind:'DEBT_REPAY',points:0,debtDelta:-points,reference:'debt:'+reference},t);
  await allocate(debit,credits,points,t);
}
export const expiresIn=days=>new Date(Date.now()+days*86400000);
export async function adjustPoints({customer,branch,actor,points,reason,reference,days},t){
  await lockCustomer(customer,t);
  const prior=await one('SELECT points,reason FROM reward_entries WHERE reference=:reference',{reference},t);
  if(prior){if(Number(prior.points)!==points||prior.reason!==reason)fail(409,'Adjustment reference already used');return}
  const snapshot=await balance(customer,t);
  if(points<0&&snapshot.available< -points)fail(422,'Insufficient available points');
  const id=await post({customer,branch,actor,kind:'ADJUSTMENT',points,reason,reference,expires:points>0?expiresIn(days):null},t);
  if(points<0)await allocate(id,snapshot.credits,-points,t);
  else await repayDebt(customer,'entry:'+id,t);
}
export function offerEligible(offer,config,customer,context,now=Date.now()){
  return Boolean(offer.active)&& Date.parse(config.startsAt)<=now && now<Date.parse(config.endsAt)
    && (!config.customerId||config.customerId===customer)
    && (!offer.branch_id||!context.branchId||offer.branch_id===context.branchId)
    && (!config.services.length||!context.service||config.services.includes(context.service))
    && (!config.vehicles.length||!context.vehicleType||config.vehicles.includes(context.vehicleType));
}
async function limits(offer,cfg,customer,t){
  const record=await one(`SELECT COUNT(*) AS total,COALESCE(SUM(customer_id=:customer),0) AS mine FROM offer_uses
    WHERE offer_id=:id AND status='APPLIED'`,{customer,id:offer.id},t);
  if(cfg.totalLimit&&Number(record.total)>=cfg.totalLimit||cfg.perCustomerLimit&&Number(record.mine)>=cfg.perCustomerLimit)return false;
  // New first-N policy counts every non-cancelled booking, including pending reservations.
  // Customer row is locked by the booking transaction before this check.
  if(cfg.firstRideCount>0){
    const used=await one("SELECT COUNT(*) AS count FROM rides WHERE customer_id=:customer AND status<>'CANCELLED'",{customer},t);
    return firstNAvailable(cfg.firstRideCount,used.count);
  }
  if(!cfg.firstRide)return true;
  const first=await one(`SELECT
    EXISTS(SELECT 1 FROM rides WHERE customer_id=:customer AND status='COMPLETED' AND payment_status='PAID') AS paid,
    EXISTS(SELECT 1 FROM offer_uses u 
      WHERE u.customer_id=:customer AND u.status='APPLIED' AND u.first_ride=TRUE) AS reserved`,{customer},t);
  return !first.paid&&!first.reserved;
}
export async function visibleOffers(customer,context){
  if(!enabled())return [];
  if(customer && registrationOnlyUser(await User.findByPk(customer))) return [];
  const list=await rows('SELECT * FROM offers WHERE active=TRUE ORDER BY id DESC LIMIT 500',{});
  const result=[];
  for(const offer of list){
    const cfg=json(offer.config);
    if(offerEligible(offer,cfg,customer,context)&&await limits(offer,cfg,customer))
      result.push({code:offer.code,branchId:offer.branch_id,...cfg,customerId:undefined});
  }
  return result;
}
async function tariffRewards(customer,body,result,t){
  const codes=body.couponCodes??[], points=body.rewardPoints??0;
  if(!Array.isArray(codes)||codes.length>3||!Number.isSafeInteger(points)||points<0)fail(400,'Invalid promotion selection');
  if((codes.length||points)&&(!enabled()||!customer))fail(422,'Promotions are unavailable');
  if(!enabled())return;
  if(customer && registrationOnlyUser(await User.findByPk(customer,{transaction:t}))) {
    if(codes.length||points)fail(422,'Offers and rewards require a recoverable customer account.');
    return;
  }
  const config=await program(t);
  const eligible=config.active&&config.services.includes(result.estimate.service);
  const rule=eligible?{earnPoints:config.earnPoints,earnPerPaise:config.earnPerPaise,expiryDays:config.expiryDays}:null;
  const basePaise=paise(result.estimate.total);
  let remaining=basePaise;
  const coupons=[];
  const normalized=codes.map(couponCode);
  if(new Set(normalized).size!==normalized.length)fail(422,'Coupon is already applied');
  const locked=normalized.length?await rows('SELECT * FROM offers WHERE code IN (:codes) ORDER BY id'+(t?' FOR UPDATE':''),{codes:normalized},t):[];
  for(const code of normalized){
    const offer=locked.find(row=>row.code===code);
    if(!offer)fail(422,'Coupon is unavailable');
    const cfg=json(offer.config);
    if(!offerEligible(offer,cfg,customer,{branchId:Number(body.branchId),service:result.estimate.service,vehicleType:String(result.estimate.service==='DRIVER_RENT'?body.customerVehicle?.category||'':body.vehicleType||'')})
      ||basePaise<cfg.minFarePaise||!await limits(offer,cfg,customer,t))fail(422,'Coupon conditions are not met');
    if((codes.length>1&&!cfg.stackCoupons)||(points>0&&!cfg.stackRewards)||((cfg.firstRide||cfg.firstRideCount>0)&&codes.length>1))
      fail(422,'This coupon cannot be combined with the selected promotion');
    const computed=cfg.type==='FIXED'?cfg.value:Number(BigInt(remaining)*BigInt(cfg.value)/10000n);
    const discount=Math.min(remaining,computed,cfg.maxDiscountPaise||remaining);
    if(!discount)fail(422,'Coupon does not reduce this fare');
    coupons.push({id:offer.id,code,discountPaise:discount,firstRide:cfg.firstRide===true});
    remaining-=discount;
  }
  let rewardDiscountPaise=0;
  if(points){
    if(!eligible||points<config.minimumPoints||points>config.maxPoints||points>(await balance(customer,t)).available)
      fail(422,'Requested points are unavailable or outside the booking limits');
    rewardDiscountPaise=points*config.paisePerPoint;
    if(rewardDiscountPaise>remaining)fail(422,'Redeem fewer points for this fare');
    remaining-=rewardDiscountPaise;
  }
  if(coupons.length||points||rule){
    result.estimate.total=Number(rupees(remaining));
    result.estimate.promotion={basePaise,coupons,points,rewardDiscountPaise,totalDiscountPaise:basePaise-remaining,earnRule:rule};
  }
}
export async function commitRewards(ride,snapshot,t){
  if(!snapshot)return;
  const customer=ride.customerId, branch=ride.branchId;
  for(const coupon of snapshot.coupons)
    await query("INSERT INTO offer_uses (offer_id,ride_id,customer_id,branch_id,discount_paise,first_ride,status) VALUES (:offer,:ride,:customer,:branch,:discount,:firstRide,'APPLIED')",
      {offer:coupon.id,ride:ride.id,customer,branch,discount:coupon.discountPaise,firstRide:coupon.firstRide},t);
  if(snapshot.points){
    const debit=await post({customer,branch,ride:ride.id,kind:'REDEEM',points:-snapshot.points,reference:'redeem:'+ride.id},t);
    await allocate(debit,(await balance(customer,t)).credits,snapshot.points,t);
  }
}
export async function cancelRewards(ride,t){
  const promotion=ride.quote?.estimate?.promotion;
  if(!promotion?.totalDiscountPaise)return;
  const customer=ride.customerId;
  await lockCustomer(customer,t);
  await query("UPDATE offer_uses SET status='VOID' WHERE ride_id=:ride AND status='APPLIED'",{ride:ride.id},t);
  const credits=await rows(`SELECT a.credit_id AS source,a.points,e.expires_at AS expiresAt FROM reward_allocations a
    JOIN reward_entries d ON d.id=a.debit_id JOIN reward_entries e ON e.id=a.credit_id
    WHERE d.reference=:reference`,{reference:'redeem:'+ride.id},t);
  for(const c of credits)await post({customer,branch:ride.branchId,ride:ride.id,kind:'RESTORE',points:c.points,expires:c.expiresAt,
    reference:'restore:'+ride.id+':'+c.source},t);
  if(credits.length)await repayDebt(customer,'restore:'+ride.id,t);
}
export const earnings=(ride,net)=> {
  const rule=ride.quote?.estimate?.promotion?.earnRule;
  return rule&&net>0?Math.floor(paise(net)/rule.earnPerPaise)*rule.earnPoints:0;
};
export async function syncRideRewards(ride,net,t){
  if(!ride.customerId||!ride.quote?.estimate?.promotion?.earnRule||ride.status!=='COMPLETED')return;
  if(!t)return sequelize.transaction({isolationLevel:'READ COMMITTED'},async transaction=>{
    const current=await ride.constructor.findByPk(ride.id,{transaction,lock:transaction.LOCK.UPDATE});
    return syncRideRewards(current,Number(current.finalFare||0),transaction);
  });
  const customer=ride.customerId, branch=ride.branchId;
  const points=ride.paymentStatus==='PAID'?earnings(ride,net):0;
  await lockCustomer(customer,t);
  const latest=await one("SELECT id,kind,points,debt_delta FROM reward_entries WHERE ride_id=:ride AND kind IN ('EARN','EARN_REVERSAL') ORDER BY id DESC LIMIT 1",{ride:ride.id},t);
  if(latest?.kind==='EARN'){
    if(Number(latest.points)===points)return;
    const outstanding=(await lots(customer,t,true)).find(credit=>credit.id===latest.id);
    const unused=Number(outstanding?.remaining||0);
    const reversal=await post({customer,branch,ride:ride.id,kind:'EARN_REVERSAL',points:-latest.points,
      debtDelta:latest.points-unused,reference:'earn-reverse:'+latest.id},t);
    if(unused)await allocate(reversal,[outstanding],unused,t);
  }
  if(points>0)await post({customer,branch,ride:ride.id,kind:'EARN',points,expires:expiresIn(ride.quote.estimate.promotion.earnRule.expiryDays),
    reference:'earn:'+ride.id+':'+(latest?.id||0)},t);
  if(points>0||latest?.kind==='EARN')await repayDebt(customer,'ride:'+ride.id+':'+(latest?.id||0),t);
}

export async function priceRewards(customer,body,result,t,financeContext,request){const context=await prepareTariff(result,t,financeContext);await tariffRewards(customer,body,result,t);if(body.__internalFinanceContext!==undefined)throw Object.assign(new Error('Invalid financial input'),{status:400});return quoteFinance(request||{user:{id:customer,role:customer?'CUSTOMER':'ADMIN'}},body,result,t,context);}
