import { syncRideRewards, lockCustomer, enabled as rewardsEnabled } from "./rewards.js";
import { QueryTypes } from 'sequelize';
import { Payment, sequelize } from '../models/index.js';
import { fail } from '../utils/http.js';
import { paise, rupees } from './paise.js';
import { recalculate } from './rideFinance.js';

export const walletTestMode=()=>process.env.WALLET_MODE==='test' && process.env.NODE_ENV!=='production';
export const walletFunding=()=>walletTestMode() && /^rzp_test_/.test(process.env.WALLET_RAZORPAY_KEY_ID||'') &&
  Boolean(process.env.WALLET_RAZORPAY_KEY_SECRET);
export const walletSpending=()=>walletTestMode() && process.env.WALLET_SPEND_ENABLED==='true';
export const walletSplit=()=>walletSpending() && process.env.WALLET_SPLIT_ENABLED==='true';
export const eligibleWalletRide=ride=>['LOCAL','LOCAL_PACKAGE','OUTSTATION','DRIVER_RENT','VALET'].includes(ride.service);

export const query=(sql,replacements,transaction)=>sequelize.query(sql,{replacements,transaction});
export const rows=(sql,replacements,transaction)=>sequelize.query(sql,{type:QueryTypes.SELECT,replacements,transaction});
export const one=async(...args)=>(await rows(...args))[0];
export async function atomic(work){
  // Each callback here is DB-only, so a rolled-back contention failure can be retried safely.
  for(let attempt=0;;attempt++){
    try{return await sequelize.transaction({isolationLevel:'READ COMMITTED'},work)}
    catch(error){
      if(attempt===2||!['ER_CHECKREAD','ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT'].includes(error.parent?.code))throw error;
    }
  }
}

export function requestKey(value){
  if(typeof value!=='string'||!/^[-_a-zA-Z0-9]{16,64}$/.test(value)) fail(400,'Valid idempotency key required');
  return value;
}
export function auditedReason(value){
  const text=typeof value==='string'?value.trim():'';
  if(text.length<12||text.length>500)fail(400,'Provide an audit reason of 12 to 500 characters');
  return text;
}

export async function lockWallet(customer,transaction) {
  const existing=await one('SELECT * FROM wallet_accounts WHERE customer_id=:customer FOR UPDATE',{customer},transaction);
  if(existing)return existing;
  await query('INSERT INTO wallet_accounts (customer_id) VALUES (:customer) ON DUPLICATE KEY UPDATE customer_id=customer_id',{customer},transaction);
  return one('SELECT * FROM wallet_accounts WHERE customer_id=:customer FOR UPDATE',{customer},transaction);
}
export const available=account=>Number(account.balance_paise)-Number(account.reserved_paise);
export function usable(account){if(account.frozen)fail(409,'This wallet requires reconciliation','WALLET_FROZEN')}

export async function entry(account,{kind,delta,reference,relatedId=null,actor=null,reason=null},transaction) {
  const balance=Number(account.balance_paise)+delta;
  if (!Number.isSafeInteger(balance)||balance>100000000000||balance<Number(account.reserved_paise))
    fail(422,'Insufficient available wallet balance','WALLET_BALANCE');
  const customer=account.customer_id;
  await query(`INSERT INTO wallet_ledger (customer_id,kind,delta_paise,balance_after_paise,reference,related_id,actor_id,reason)
    VALUES (:customer,:kind,:delta,:balance,:reference,:relatedId,:actor,:reason)`,
    {customer,kind,delta,balance,reference,relatedId,actor,reason},transaction);
  await query('UPDATE wallet_accounts SET balance_paise=:balance WHERE customer_id=:customer',{customer,balance},transaction);
  account.balance_paise=balance;
}
export async function reserveFunds(account,amount,transaction){
  if(amount>0){usable(account);if(available(account)<amount)fail(422,'Insufficient available wallet balance','WALLET_BALANCE')}
  const reserved=Number(account.reserved_paise)+amount;
  if(reserved<0)fail(409,'Reservation requires reconciliation');
  await query('UPDATE wallet_accounts SET reserved_paise=:reserved WHERE customer_id=:customer',
    {reserved,customer:account.customer_id},transaction);
  account.reserved_paise=reserved;
}
export async function reserveRide(ride,total,transaction) {
  if(!walletSpending()||!eligibleWalletRide(ride))fail(403,'Wallet booking is disabled');
  const customer=ride.customerId, amount=paise(total);
  if(!customer||amount<=0)fail(422,'An eligible fare and customer are required');
  const account=await lockWallet(customer,transaction);
  await reserveFunds(account,amount,transaction);
  await query("INSERT INTO wallet_holds VALUES (:ride,:customer,:amount,'ACTIVE')",{ride:ride.id,customer,amount},transaction);
}
export async function releaseRide(ride,transaction,status='RELEASED'){
  const values={ride:ride.id,status};
  const hold=await one("SELECT * FROM wallet_holds WHERE ride_id=:ride AND status='ACTIVE' FOR UPDATE",values,transaction);
  if(!hold)return;
  const account=await lockWallet(hold.customer_id,transaction);
  await reserveFunds(account,-Number(hold.amount_paise),transaction);
  await query('UPDATE wallet_holds SET status=:status WHERE ride_id=:ride',values,transaction);
}
export async function resizeRideHold(ride,total,transaction){
  const values={ride:ride.id};
  const hold=await one("SELECT * FROM wallet_holds WHERE ride_id=:ride AND status='ACTIVE' FOR UPDATE",values,transaction);
  if(!hold)return;
  const amount=paise(total);
  const account=await lockWallet(hold.customer_id,transaction);
  await reserveFunds(account,amount-Number(hold.amount_paise),transaction);
  await query('UPDATE wallet_holds SET amount_paise=:amount WHERE ride_id=:ride',{...values,amount},transaction);
}
export async function chargeRide(ride,customer,key,split,transaction){
  if(rewardsEnabled()||ride.quote?.estimate?.promotion?.earnRule)await lockCustomer(customer,transaction);
  const reference='ride:'+ride.id+':'+key;
  const previous=await one("SELECT related_id FROM wallet_ledger WHERE reference=:reference AND kind='RIDE_DEBIT'",{reference},transaction);
  if(previous)return Payment.findByPk(previous.related_id,{transaction});
  if(!walletSpending()||!eligibleWalletRide(ride)||ride.status!=='COMPLETED')fail(409,'This ride cannot be paid from the wallet');
  if(split&&!walletSplit())fail(403,'Split settlement is disabled');
  if(await Payment.count({where:{rideId:ride.id,method:'RAZORPAY',status:'CREATED'},transaction}))
    fail(409,'Finish reconciling the existing online payment first','PAYMENT_PENDING');
  const total=await recalculate(ride,transaction);
  if(total.depotDistance?.status==='REQUIRES_RETURN_ROUTE_REVIEW')fail(409,'Review the depot return route first');
  const due=paise(total.outstanding);
  if(!due)fail(409,'Ride is already settled');
  await releaseRide(ride,transaction,'CONSUMED');
  const account=await lockWallet(customer,transaction);
  usable(account);
  const charged=split?Math.min(available(account),due):due;
  if(charged<=0||charged>available(account))fail(422,'Insufficient available wallet balance','WALLET_BALANCE');
  const payment=await Payment.create({rideId:ride.id,customerId:customer,amount:rupees(charged),method:'WALLET',status:'SUCCESS'},{transaction});
  await entry(account,{kind:'RIDE_DEBIT',delta:-charged,reference,relatedId:payment.id,actor:customer},transaction);
  await ride.update({paymentStatus:charged===due?'PAID':'PARTIAL'},{transaction});
  await syncRideRewards(ride,Number(ride.finalFare),transaction);
  return payment;
}
