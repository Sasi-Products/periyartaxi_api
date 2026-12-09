import crypto from 'node:crypto';
import { fail } from '../utils/http.js';
import { atomic, one, query, lockWallet, entry, available, reserveFunds, walletFunding } from './walletLedger.js';

export const receipt=id=>'periyar_wallet_'+id;
const keyId=()=>process.env.WALLET_RAZORPAY_KEY_ID||'';
const secret=()=>process.env.WALLET_RAZORPAY_KEY_SECRET||'';
export function signatureMatches(key,value,signature){
  return Boolean(key) && typeof signature==='string' && /^[a-f0-9]{64}$/i.test(signature) &&
    crypto.timingSafeEqual(Buffer.from(signature,'hex'),crypto.createHmac('sha256',key).update(value).digest());
}
export function reference(value,prefix){
  if(typeof value!=='string'||!new RegExp('^'+prefix+'_[a-zA-Z0-9]{1,100}$').test(value))fail(400,'Invalid provider reference');
  return value;
}
export async function provider(path,{body,refundKey}={}){
  if(!/^rzp_test_/.test(keyId())||!secret()||process.env.NODE_ENV==='production')fail(503,'Wallet test provider unavailable');
  try{
    const result=await fetch('https://api.razorpay.com/v1/'+path,{
      method:body?'POST':'GET',signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Basic '+Buffer.from(keyId()+':'+secret()).toString('base64'),
        ...(body?{'Content-Type':'application/json'}:{}),
        ...(refundKey?{'X-Refund-Idempotency':refundKey}:{})},
      ...(body?{body:JSON.stringify(body)}:{})
    });
    if(!result.ok)fail(502,'Wallet provider request needs reconciliation','WALLET_PROVIDER');
    return await result.json();
  }catch(error){
    if(error.status)throw error;
    fail(502,'Wallet provider request needs reconciliation','WALLET_PROVIDER');
  }
}
const rechargeRow='SELECT * FROM wallet_recharges WHERE id=:id';
export const getRecharge=(id,transaction)=>one(rechargeRow,{id},transaction);
export const checkout=recharge=>({id:recharge.id,status:recharge.status,amount:Number(recharge.amount_paise),
  orderId:recharge.provider_order_id,currency:'INR',keyId:walletFunding()?keyId():null});

export async function linkOrder(recharge,order){
  const id=recharge.id, providerOrderId=reference(order.id,'order');
  if(order.receipt!==receipt(id)||order.currency!=='INR'||Number(order.amount)!==Number(recharge.amount_paise))
    fail(409,'Provider order does not match the recharge');
  return atomic(async t=>{
    const row=await one(rechargeRow+' FOR UPDATE',{id},t);
    if(row.provider_order_id && row.provider_order_id!==providerOrderId)fail(409,'A different provider order is already linked');
    if(!row.provider_order_id)await query("UPDATE wallet_recharges SET provider_order_id=:providerOrderId,status='PENDING' WHERE id=:id",{id,providerOrderId},t);
    return getRecharge(id,t);
  });
}
async function recordEvent(event,id,status,transaction){
  if(!event)return;
  const prior=await one('SELECT payload_hash FROM wallet_provider_events WHERE event_id=:eventId FOR UPDATE',event,transaction);
  if(prior){
    if(prior.payload_hash!==event.hash)fail(409,'Provider event identity conflict');
    await query('UPDATE wallet_provider_events SET status=:status WHERE event_id=:eventId',{...event,status},transaction);
    return;
  }
  await query(`INSERT INTO wallet_provider_events (event_id,event_type,recharge_id,provider_reference,payload_hash,status)
   VALUES (:eventId,:type,:id,:providerRef,:hash,:status)`,{...event,id,status},transaction);
}

export async function reconcilePayment(recharge,payment,event){
  const paymentId=reference(payment.id,'pay'), id=recharge.id;
  if(payment.order_id!==recharge.provider_order_id||payment.currency!=='INR'||Number(payment.amount)!==Number(recharge.amount_paise)){
    if(!event)fail(409,'Provider payment does not match the recharge');
    return atomic(async t=>{
      await one(rechargeRow+' FOR UPDATE',{id},t);
      await query("UPDATE wallet_recharges SET status='REVIEW' WHERE id=:id AND status NOT IN ('SUCCESS','REFUNDED')",{id},t);
      await recordEvent(event,id,'EXCEPTION',t);
      return getRecharge(id,t);
    });
  }
  return atomic(async t=>{
    const row=await one(rechargeRow+' FOR UPDATE',{id},t);
    if(row.provider_payment_id){
      const same=row.provider_payment_id===paymentId;
      await recordEvent(event,id,same?'APPLIED':'EXCEPTION',t);
      if(!same)await query("UPDATE wallet_recharges SET status='REVIEW' WHERE id=:id AND status='SUCCESS'",{id},t);
      return getRecharge(id,t);
    }
    if(payment.status==='captured' && Number(payment.amount_refunded||0)===0){
      const account=await lockWallet(row.customer_id,t);
      await entry(account,{kind:'RECHARGE',delta:Number(row.amount_paise),reference:'recharge:'+id,relatedId:id},t);
      await query("UPDATE wallet_recharges SET status='SUCCESS',provider_payment_id=:paymentId WHERE id=:id",{id,paymentId},t);
      await recordEvent(event,id,'APPLIED',t);
    } else {
      const status=payment.status==='failed'?'FAILED':Number(payment.amount_refunded||0)>0?'REVIEW':'PENDING';
      await query("UPDATE wallet_recharges SET status=:status WHERE id=:id AND status<>'REVIEW'",{id,status},t);
      await recordEvent(event,id,status==='REVIEW'?'EXCEPTION':status,t);
    }
    return getRecharge(id,t);
  });
}
export async function verifyCheckout(recharge,body){
  const {orderId,paymentId,signature}=body;
  if(orderId!==recharge.provider_order_id ||
      !signatureMatches(secret(),orderId+'|'+paymentId,signature))fail(403,'Payment signature invalid');
  return reconcilePayment(recharge,await provider('payments/'+reference(paymentId,'pay')));
}
export async function refreshPayment(recharge){
  if(!recharge.provider_order_id||recharge.provider_payment_id)return recharge;
  const order=reference(recharge.provider_order_id,'order');
  const {items=[]}=await provider('orders/'+order+'/payments');
  const payment=items.find(p=>p.status==='captured'&&Number(p.amount_refunded||0)===0) ??
    items.find(p=>p.status==='authorized') ?? items[0];
  return payment?reconcilePayment(recharge,payment):recharge;
}

export async function reconcileRefund(recharge,refund,event){
  const ref=reference(refund.id,'rfnd'), id=recharge.id;
  if(refund.payment_id!==recharge.provider_payment_id)fail(409,'Refund payment mismatch');
  return atomic(async t=>{
    const row=await one(rechargeRow+' FOR UPDATE',{id},t);
    const local=await one('SELECT * FROM wallet_refunds WHERE recharge_id=:id FOR UPDATE',{id},t);
    if(row.status==='REFUNDED' && !local){await recordEvent(event,id,'APPLIED',t);return {status:'REFUNDED'}}
    if(local?.status==='REFUNDED' && ref===local.provider_refund_id){await recordEvent(event,id,'APPLIED',t);return local}
    if((local?.provider_refund_id&&local.provider_refund_id!==ref)||Number(refund.amount)!==Number(row.amount_paise)){
      const account=await lockWallet(row.customer_id,t);
      await query('UPDATE wallet_accounts SET frozen=TRUE WHERE customer_id=:customer',{customer:account.customer_id},t);
      await query("UPDATE wallet_recharges SET status='REVIEW' WHERE id=:id",{id},t);
      await recordEvent(event,id,'EXCEPTION',t);
      return {status:'REVIEW'};
    }
    if(!local && refund.status!=='processed'){await recordEvent(event,id,'PENDING',t);return {status:'PENDING'}}
    // A dashboard refund can be applied when the original credit is still available.
    const account=await lockWallet(row.customer_id,t);
    const amount=Number(row.amount_paise);
    if(!local && available(account)<amount){
      await query('UPDATE wallet_accounts SET frozen=TRUE WHERE customer_id=:customer',{customer:row.customer_id},t);
      await query("UPDATE wallet_recharges SET status='REVIEW' WHERE id=:id",{id},t);
      await recordEvent(event,id,'EXCEPTION',t);
      return {status:'REVIEW'};
    }
    if(local?.status==='FAILED'&&refund.status!=='processed'){await recordEvent(event,id,'FAILED',t);return local}
    const status=refund.status==='processed'?'REFUNDED':refund.status==='failed'?'FAILED':'PENDING';
    if(local&&['REQUESTED','PENDING'].includes(local.status)&&['REFUNDED','FAILED'].includes(status))
      await reserveFunds(account,-amount,t);
    if(status==='REFUNDED'){
      if(available(account)<amount){
        await query('UPDATE wallet_accounts SET frozen=TRUE WHERE customer_id=:customer',{customer:row.customer_id},t);
        await query("UPDATE wallet_recharges SET status='REVIEW' WHERE id=:id",{id},t);
        await recordEvent(event,id,'EXCEPTION',t);
        return {status:'REVIEW'};
      }
      await entry(account,{kind:'RECHARGE_REFUND',delta:-amount,reference:'refund:'+id,relatedId:id,actor:local?.actor_id,reason:local?.reason},t);
      await query("UPDATE wallet_recharges SET status='REFUNDED' WHERE id=:id",{id},t);
    }
    if(local)await query('UPDATE wallet_refunds SET status=:status,provider_refund_id=:ref WHERE recharge_id=:id',{id,status,ref},t);
    await recordEvent(event,id,status==='REFUNDED'?'APPLIED':status,t);
    return {status,providerRefundId:ref};
  });
}
export async function submitRefund(recharge){
  const id=recharge.id;
  const refund=await one('SELECT * FROM wallet_refunds WHERE recharge_id=:id',{id});
  if(refund.status==='REFUNDED'||refund.status==='FAILED')return refund;
  const payment=reference(recharge.provider_payment_id,'pay');
  const result=refund.provider_refund_id
    ? await provider('refunds/'+reference(refund.provider_refund_id,'rfnd'))
    : await provider('payments/'+payment+'/refund',{body:{amount:Number(refund.amount_paise),receipt:'wallet_refund_'+id},refundKey:'periyar-wallet-refund-'+id});
  return reconcileRefund(recharge,result);
}

export const webhookSecret=()=>process.env.WALLET_RAZORPAY_WEBHOOK_SECRET;
export const rawHash=value=>crypto.createHash('sha256').update(value).digest('hex');
