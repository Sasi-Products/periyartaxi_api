import { registrationOnlyUser } from '../services/registrationToastPolicy.js';
import { Payment, Ride, User } from '../models/index.js';
import { wrap, fail, positive } from '../utils/http.js';
import { recalculate } from '../services/rideFinance.js';
import { paise } from '../services/paise.js';
import { atomic, rows, one, query, lockWallet, entry, reserveFunds, releaseRide, requestKey, auditedReason,
  walletTestMode, walletFunding, walletSpending, walletSplit, chargeRide } from '../services/walletLedger.js';
import { receipt, provider, linkOrder, checkout, getRecharge, verifyCheckout, refreshPayment,
  webhookSecret, signatureMatches, rawHash, reference, reconcilePayment, reconcileRefund, submitRefund } from '../services/walletProvider.js';

const ledgerFields='id,kind,delta_paise AS deltaPaise,balance_after_paise AS balanceAfterPaise,reference,related_id AS relatedId,created_at AS createdAt';
const ledgerView=row=>({...row,deltaPaise:Number(row.deltaPaise),balanceAfterPaise:Number(row.balanceAfterPaise)});
const showFunds=row=>({balancePaise:Number(row?.balance_paise||0),reservedPaise:Number(row?.reserved_paise||0),frozen:Boolean(row?.frozen)});
const history=async(customer,before=4294967296)=>(await rows(
  'SELECT '+ledgerFields+' FROM wallet_ledger WHERE customer_id=:customer AND id < :before ORDER BY id DESC LIMIT 100',
  {customer,before})).map(ledgerView);
export const transactions=wrap(async(req,res)=>{
  res.json(await history(req.user.id, req.query.before?positive(req.query.before):undefined));
});
const chargeFields='id,status,amount_paise AS amountPaise,provider_order_id AS orderId,provider_payment_id AS paymentId,updated_at AS updatedAt';
const recentRecharges=async customer=>(await rows(`SELECT c.id,c.status,c.amount_paise AS amountPaise,c.provider_order_id AS orderId,
 c.provider_payment_id AS paymentId,c.updated_at AS updatedAt,r.status AS refundStatus,r.provider_refund_id AS refundId
 FROM wallet_recharges c LEFT JOIN wallet_refunds r ON r.recharge_id=c.id
 WHERE c.customer_id=:customer ORDER BY c.id DESC LIMIT 100`,{customer})).map(r=>({...r,amountPaise:Number(r.amountPaise)}));
const getAccount=customer=>one('SELECT * FROM wallet_accounts WHERE customer_id=:customer',{customer});
async function myRecharge(req){
  const recharge=await getRecharge(positive(req.params.id));
  if(!recharge||recharge.customer_id!==req.user.id)fail(404,'Recharge unavailable');
  return recharge;
}
export const summary=wrap(async(req,res)=>{
  const customer=req.user.id;
  const [account,transactions,recharges]=await Promise.all([getAccount(customer),history(customer),recentRecharges(customer)]);
  res.json({...showFunds(account),fundingEnabled:!registrationOnlyUser(req.user)&&walletFunding()&&!account?.frozen,spendEnabled:!registrationOnlyUser(req.user)&&walletSpending()&&!account?.frozen,
    splitEnabled:!registrationOnlyUser(req.user)&&walletSplit(),transactions,recharges});
});
export const createRecharge=wrap(async(req,res)=>{
  if(registrationOnlyUser(req.user))fail(403,'Wallet recharge is unavailable until account verification.');
  if(!walletFunding())fail(403,'Wallet funding is disabled');
  const amount=req.body.amountPaise, key=requestKey(req.get('Idempotency-Key'));
  if(!Number.isSafeInteger(amount)||amount<10000||amount>1000000)fail(400,'Top up between ₹100 and ₹10,000');
  const customer=req.user.id;
  const {recharge,created}=await atomic(async t=>{
    const account=await lockWallet(customer,t);
    if(account.frozen)fail(409,'Wallet requires reconciliation');
    const existing=await one('SELECT * FROM wallet_recharges WHERE customer_id=:customer AND request_key=:key',{customer,key},t);
    if(existing){
      if(Number(existing.amount_paise)!==amount)fail(409,'Recharge key already used with a different amount');
      return {recharge:existing,created:false};
    }
    const [id]=await query("INSERT INTO wallet_recharges (customer_id,request_key,amount_paise,status) VALUES (:customer,:key,:amount,'INITIATED')",{customer,key,amount},t);
    return {recharge:await getRecharge(id,t),created:true};
  });
  if(!created)return res.json(checkout(recharge));
  try{
    const order=await provider('orders',{body:{amount,currency:'INR',receipt:receipt(recharge.id)}});
    res.status(201).json(checkout(await linkOrder(recharge,order)));
  }catch(error){
    await query("UPDATE wallet_recharges SET status='ORDER_UNKNOWN' WHERE id=:id AND status='INITIATED'",{id:recharge.id});
    throw error;
  }
});
export const verify=wrap(async(req,res)=>res.json(checkout(await verifyCheckout(await myRecharge(req),req.body))));
export const refresh=wrap(async(req,res)=>res.json(checkout(await refreshPayment(await myRecharge(req)))));
export const pay=wrap(async(req,res)=>{
  if(registrationOnlyUser(req.user))fail(403,'Wallet payment is unavailable until account verification.');
  const id=positive(req.params.id), key=requestKey(req.get('Idempotency-Key'));
  const payment=await atomic(async t=>{
    const ride=await Ride.findByPk(id,{transaction:t,lock:t.LOCK.UPDATE});
    if(!ride||ride.customerId!==req.user.id)fail(404,'Ride unavailable');
    return chargeRide(ride,req.user.id,key,req.body.split===true,t);
  });
  res.json(payment);
});
export const release=wrap(async(req,res)=>{
  await atomic(async t=>{
    const ride=await Ride.findByPk(positive(req.params.id),{transaction:t,lock:t.LOCK.UPDATE});
    if(!ride||ride.customerId!==req.user.id)fail(404,'Ride unavailable');
    if(!['COMPLETED','CANCELLED'].includes(ride.status))fail(409,'Reservation stays with the booking until completion or cancellation');
    await releaseRide(ride,t);
  });
  res.sendStatus(204);
});
export const webhook=wrap(async(req,res)=>{
  if(!Buffer.isBuffer(req.body))fail(400,'Raw event body is required');
  if(!signatureMatches(webhookSecret(),req.body,req.get('X-Razorpay-Signature')))fail(403,'Invalid webhook signature');
  let payload;
  try{payload=JSON.parse(req.body.toString('utf8'))}catch{fail(400,'Invalid event JSON')}
  const type=payload.event;
  const hash=rawHash(req.body);
  const eventId=req.get('X-Razorpay-Event-Id')||hash;
  if(!/^[a-zA-Z0-9_-]{1,140}$/.test(eventId))fail(400,'Invalid event ID');
  if(['payment.captured','payment.failed','payment.authorized','order.paid'].includes(type)){
    const hint=payload.payload?.payment?.entity;
    const orderId=hint?.order_id||payload.payload?.order?.entity?.id;
    const recharge=orderId&&await one('SELECT * FROM wallet_recharges WHERE provider_order_id=:orderId',{orderId});
    if(recharge&&hint?.id){
      const providerRef=reference(hint.id,'pay');
      await reconcilePayment(recharge,await provider('payments/'+providerRef),{type,eventId,hash,providerRef});
    } else if(recharge&&orderId){
      const {items=[]}=await provider('orders/'+reference(orderId,'order')+'/payments');
      const paid=items.find(p=>p.status==='captured');
      if(paid)await reconcilePayment(recharge,paid,{type,eventId,hash,providerRef:paid.id});
    }
  }else if(['refund.processed','refund.created','refund.failed'].includes(type)){
    const hint=payload.payload?.refund?.entity;
    const paymentId=hint?.payment_id;
    const recharge=paymentId&&await one('SELECT * FROM wallet_recharges WHERE provider_payment_id=:paymentId',{paymentId});
    if(recharge&&hint?.id){
      const providerRef=reference(hint.id,'rfnd');
      await reconcileRefund(recharge,await provider('refunds/'+providerRef),{type,eventId,hash,providerRef});
    }
  }
  res.json({ok:true});
});

const testMutation=()=>{if(!walletTestMode())fail(403,'Wallet operations require approved test configuration')};
export const admin=wrap(async(req,res)=>{
  const customer=req.query.customerId?positive(req.query.customerId):null;
  const kind=req.query.kind||null, from=req.query.from||null, to=req.query.to||null;
  if([from,to].some(d=>d&&!/^\d{4}-\d\d-\d\d$/.test(d)))fail(400,'Use date filters in YYYY-MM-DD format');
  const before=req.query.before?positive(req.query.before):4294967296;
  const args={customer,kind,from,to,before};
  const [accounts,ledger,liability,exceptions,recharges,refunds,events]=await Promise.all([
    rows(`SELECT a.customer_id AS customerId,u.name,a.balance_paise AS balancePaise,a.reserved_paise AS reservedPaise,a.frozen
       FROM wallet_accounts a JOIN users u ON u.id=a.customer_id
       WHERE (:customer IS NULL OR a.customer_id=:customer) ORDER BY a.customer_id DESC LIMIT 250`,args),
    rows(`SELECT ${ledgerFields},customer_id AS customerId,actor_id AS actorId,reason FROM wallet_ledger
       WHERE (:customer IS NULL OR customer_id=:customer) AND (:kind IS NULL OR kind=:kind)
       AND (:from IS NULL OR created_at >= :from) AND (:to IS NULL OR created_at < DATE_ADD(:to, INTERVAL 1 DAY))
       AND id < :before ORDER BY id DESC LIMIT 200`,args),
    one(`SELECT COALESCE(SUM(balance_paise),0) AS liabilityPaise,COALESCE(SUM(reserved_paise),0) AS reservedPaise
       FROM wallet_accounts WHERE (:customer IS NULL OR customer_id=:customer)`,args),
    rows(`SELECT a.customer_id AS customerId,a.balance_paise AS balancePaise,COALESCE(l.net,0) AS ledgerPaise,
       a.reserved_paise AS reservedPaise,COALESCE(h.amount,0)+COALESCE(f.amount,0) AS expectedReservePaise,a.frozen
       FROM wallet_accounts a LEFT JOIN (SELECT customer_id,SUM(delta_paise) net FROM wallet_ledger GROUP BY customer_id) l USING(customer_id)
       LEFT JOIN (SELECT customer_id,SUM(amount_paise) amount FROM wallet_holds WHERE status='ACTIVE' GROUP BY customer_id) h USING(customer_id)
       LEFT JOIN (SELECT c.customer_id,SUM(r.amount_paise) amount FROM wallet_refunds r JOIN wallet_recharges c ON c.id=r.recharge_id
             WHERE r.status IN ('REQUESTED','PENDING') GROUP BY c.customer_id) f USING(customer_id)
       WHERE (:customer IS NULL OR a.customer_id=:customer)
       AND (a.frozen OR a.balance_paise<>COALESCE(l.net,0) OR a.reserved_paise<>COALESCE(h.amount,0)+COALESCE(f.amount,0)) LIMIT 200`,args),
    rows(`SELECT ${chargeFields},customer_id AS customerId FROM wallet_recharges
       WHERE (:customer IS NULL OR customer_id=:customer) ORDER BY id DESC LIMIT 200`,args),
    rows(`SELECT r.id,r.recharge_id AS rechargeId,c.customer_id AS customerId,r.amount_paise AS amountPaise,
       r.status,r.provider_refund_id AS providerRefundId,r.actor_id AS actorId,r.reason
       FROM wallet_refunds r JOIN wallet_recharges c ON c.id=r.recharge_id
       WHERE (:customer IS NULL OR c.customer_id=:customer) ORDER BY r.id DESC LIMIT 200`,args),
    rows(`SELECT e.event_id AS eventId,e.event_type AS type,e.recharge_id AS rechargeId,e.status
       FROM wallet_provider_events e JOIN wallet_recharges c ON c.id=e.recharge_id
       WHERE (:customer IS NULL OR c.customer_id=:customer) ORDER BY e.created_at DESC LIMIT 100`,args)
  ]);
  const paymentExceptions=await rows(`SELECT p.id AS paymentId,p.ride_id AS rideId,p.customer_id AS customerId FROM payments p
    LEFT JOIN (SELECT related_id,
      SUM(CASE WHEN kind='RIDE_DEBIT' THEN -delta_paise ELSE 0 END) AS debit,
      SUM(CASE WHEN kind='RIDE_REVERSAL' THEN delta_paise ELSE 0 END) AS refund
      FROM wallet_ledger WHERE kind IN ('RIDE_DEBIT','RIDE_REVERSAL') GROUP BY related_id) l ON l.related_id=p.id
    WHERE p.method='WALLET' AND (:customer IS NULL OR p.customer_id=:customer)
      AND (COALESCE(l.debit,0)<>p.amount*100 OR COALESCE(l.refund,0)<>(CASE WHEN p.status='REVERSED' THEN p.amount*100 ELSE 0 END)) LIMIT 200`,args);
  res.json({accounts,ledger:ledger.map(ledgerView),liability,exceptions,recharges,refunds,events,paymentExceptions,
    mutationsEnabled:walletTestMode(),fundingEnabled:walletFunding(),nextBefore:ledger.length===200?ledger.at(-1).id:null});
});
export const adjust=wrap(async(req,res)=>{
  testMutation();
  const customer=positive(req.params.id), actor=req.user.id;
  const reference='adjust:'+customer+':'+requestKey(req.get('Idempotency-Key'));
  const delta=req.body.deltaPaise, reason=auditedReason(req.body.reason);
  if(!Number.isSafeInteger(delta)||!delta||Math.abs(delta)>1000000)fail(400,'Invalid adjustment amount');
  const user=await User.findByPk(customer);
  if(!user||user.role!=='CUSTOMER'||!user.active)fail(404,'Active customer unavailable');
  await atomic(async t=>{
    const account=await lockWallet(customer,t);
    const found=await one('SELECT delta_paise,reason FROM wallet_ledger WHERE reference=:reference',{reference},t);
    if(found){if(Number(found.delta_paise)!==delta||found.reason!==reason)fail(409,'Adjustment key conflict');return}
    await entry(account,{kind:'ADJUSTMENT',delta,reference,actor,reason},t);
  });
  res.json(showFunds(await getAccount(customer)));
});
export const reverse=wrap(async(req,res)=>{
  testMutation();
  const id=positive(req.params.id), actor=req.user.id, reason=auditedReason(req.body.reason);
  const initial=await Payment.findByPk(id);
  if(!initial||initial.method!=='WALLET')fail(404,'Wallet payment unavailable');
  const payment=await atomic(async t=>{
    const ride=await Ride.findByPk(initial.rideId,{transaction:t,lock:t.LOCK.UPDATE});
    const row=await Payment.findByPk(id,{transaction:t,lock:t.LOCK.UPDATE});
    if(row.status==='REVERSED')return row;
    if(row.status!=='SUCCESS')fail(409,'Payment cannot be reversed');
    const account=await lockWallet(row.customerId,t);
    await entry(account,{kind:'RIDE_REVERSAL',delta:paise(row.amount),reference:'reverse:'+id,relatedId:id,actor,reason},t);
    await row.update({status:'REVERSED'},{transaction:t});
    await recalculate(ride,t);
    return row;
  });
  res.json(payment);
});
export const refund=wrap(async(req,res)=>{
  if(!walletFunding())fail(403,'Wallet test refunds are disabled');
  const id=positive(req.params.id), actor=req.user.id, reason=auditedReason(req.body.reason);
  const recharge=await atomic(async t=>{
    const row=await one('SELECT * FROM wallet_recharges WHERE id=:id FOR UPDATE',{id},t);
    if(!row?.provider_payment_id)fail(404,'Captured recharge unavailable');
    const existing=await one('SELECT * FROM wallet_refunds WHERE recharge_id=:id',{id},t);
    if(existing)return row;
    if(row.status!=='SUCCESS')fail(409,'Recharge requires reconciliation');
    const amount=Number(row.amount_paise);
    await reserveFunds(await lockWallet(row.customer_id,t),amount,t);
    await query(`INSERT INTO wallet_refunds (recharge_id,amount_paise,actor_id,reason,status)
     VALUES (:id,:amount,:actor,:reason,'REQUESTED')`,{id,amount,actor,reason},t);
    return row;
  });
  res.json(await submitRefund(recharge));
});
export const reconcile=wrap(async(req,res)=>{
  testMutation();
  const row=await getRecharge(positive(req.params.id));
  if(!row)fail(404,'Recharge unavailable');
  const orderId=req.body.orderId;
  const recharge=orderId?await linkOrder(row,await provider('orders/'+reference(orderId,'order'))):row;
  res.json(checkout(await refreshPayment(recharge)));
});
