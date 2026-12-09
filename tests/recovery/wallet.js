import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { Payment, Ride, User, sequelize } from '../../src/models/index.js';
import { walletFunding } from '../../src/services/walletLedger.js';

const sign=(secret,value)=>crypto.createHmac('sha256',secret).update(value).digest('hex');
const key=()=>crypto.randomUUID();
const headers=()=>({'Idempotency-Key':key()});
export async function verifyWallet({api,token,otherToken,customer,otherCustomer,packageDraft}){
  const mode=process.env.NODE_ENV;
  process.env.NODE_ENV='production';
  try{assert.equal(walletFunding(),false)}finally{process.env.NODE_ENV=mode}
  const superuser=await User.create({name:'Wallet test operator',role:'SUPER_ADMIN',active:true});
  const auditor=await User.create({name:'Wallet view only',role:'ADMIN',active:true,permissions:['wallet.view']});
  const auth=user=>jwt.sign({sub:user.id,role:user.role,ver:user.tokenVersion},process.env.JWT_SECRET,{expiresIn:'15m'});
  const admin=auth(superuser);
  assert.equal((await api('wallet',{token})).balancePaise,0);
  await api('wallet/admin',{token,status:403});
  await api('wallet/admin/customers/'+customer+'/adjust',{token:auth(auditor),headers:headers(),body:{deltaPaise:10000,reason:'Unauthorized test attempt'},status:403});
  const begin=(token,amountPaise,attempt=headers(),status=201)=>api('wallet/recharges',{token,headers:attempt,body:{amountPaise},status});
  const initial=headers(), recharge=await begin(token,50000,initial);
  const duplicate=await begin(token,50000,initial,200);
  assert.equal(duplicate.id,recharge.id);
  assert.equal(duplicate.orderId,recharge.orderId);
  await begin(token,60000,initial,409);
  const bodyFor=(orderId,state)=>{
    const paymentId='pay_'+orderId.split('_')[1]+state;
    return {orderId,paymentId,signature:sign(process.env.WALLET_RAZORPAY_KEY_SECRET,orderId+'|'+paymentId)};
  };
  const confirm=(r,token,state,status=200)=>api('wallet/recharges/'+r.id+'/verify',{token,body:bodyFor(r.orderId,state),status});
  await confirm(recharge,otherToken,'captured',404);
  await confirm(recharge,token,'wrong',409);
  assert.equal((await confirm(recharge,token,'authorized')).status,'PENDING');
  assert.equal((await api('wallet',{token})).balancePaise,0);
  const hook=(payload,id,valid=true)=>api('wallet/webhook',{body:payload,
    headers:{'X-Razorpay-Signature':valid?sign(process.env.WALLET_RAZORPAY_WEBHOOK_SECRET,JSON.stringify(payload)):'invalid','X-Razorpay-Event-Id':id},
    status:valid?200:403});
  const payload={event:'payment.captured',payload:{payment:{entity:{id:bodyFor(recharge.orderId,'captured').paymentId,order_id:recharge.orderId}}}};
  await hook(payload,'invalid-test-hook',false);
  await Promise.all([hook(payload,'wallet-capture-replay'),hook(payload,'wallet-capture-replay'),confirm(recharge,token,'captured')]);
  assert.equal((await api('wallet',{token})).balancePaise,50000);
  const failed=await begin(token,10000);
  assert.equal((await confirm(failed,token,'failed')).status,'FAILED');
  assert.equal((await api('wallet',{token})).balancePaise,50000);

  const draft={...packageDraft,paymentPreference:'WALLET'};
  const fare=await api('trips/quote',{token,body:draft});
  const book=(status=201)=>api('trips',{token,headers:headers(),body:{...draft,quoteToken:fare.quoteToken},status});
  const a=(await book()).ride, b=(await book()).ride;
  assert.equal((await api('wallet',{token})).reservedPaise,40000);
  await book(422);
  await api('trips/'+b.id+'/cancel',{token,body:{reason:'Test reservation release'}});
  assert.equal((await api('wallet',{token})).reservedPaise,20000);
  await Ride.update({status:'COMPLETED'},{where:{id:a.id}});
  const pay=(id,token,attempt=headers(),split=false,status=200)=>api('wallet/rides/'+id+'/pay',{token,body:{split},headers:attempt,status});
  await pay(a.id,otherToken,headers(),false,404);
  const holdKey=headers();
  const [paid,replayed]=await Promise.all([pay(a.id,token,holdKey),pay(a.id,token,holdKey)]);
  assert.equal(paid.id,replayed.id);
  assert.equal((await api('trips/'+a.id,{token})).paymentStatus,'PAID');
  assert.equal((await api('wallet',{token})).balancePaise,30000);
  assert.equal(await Payment.count({where:{rideId:a.id,method:'WALLET'}}),1);

  const splitOrder=await begin(otherToken,10000);
  await confirm(splitOrder,otherToken,'captured');
  const direct=await Ride.create({branchId:a.branchId,customerId:otherCustomer,service:'LOCAL_PACKAGE',
    status:'COMPLETED',pickup:packageDraft.pickup,dropoff:packageDraft.dropoff,estimatedFare:200,quote:{estimate:{total:200}}});
  await pay(direct.id,otherToken,headers(),false,422);
  const partial=await pay(direct.id,otherToken,headers(),true);
  assert.equal(Number(partial.amount),100);
  assert.equal((await api('trips/'+direct.id,{token:otherToken})).paymentStatus,'PARTIAL');
  const cashAttempt=headers();
  await api('payments/cash/'+direct.id,{token:admin,headers:cashAttempt,body:{amount:'100.00'},status:201});
  await api('payments/cash/'+direct.id,{token:admin,headers:cashAttempt,body:{amount:'100.00'},status:200});
  assert.equal(await Payment.count({where:{rideId:direct.id,method:'CASH'}}),1);
  assert.equal((await api('trips/'+direct.id,{token:otherToken})).paymentStatus,'PAID');

  const reason='Approved synthetic reversal';
  await api('wallet/admin/payments/'+paid.id+'/reverse',{token:admin,body:{reason}});
  await api('wallet/admin/payments/'+paid.id+'/reverse',{token:admin,body:{reason}});
  const refund=await api('wallet/admin/recharges/'+recharge.id+'/refund',{token:admin,body:{reason:'Synthetic original-source refund'}});
  assert.equal(refund.status,'REFUNDED');
  const refundPayload={event:'refund.processed',payload:{refund:{entity:{id:refund.providerRefundId,payment_id:bodyFor(recharge.orderId,'captured').paymentId}}}};
  await hook(refundPayload,'wallet-refund-hook');
  assert.equal((await api('wallet',{token})).balancePaise,0);
  const adjustment=headers();
  for(let i=0;i<2;i++)await api('wallet/admin/customers/'+customer+'/adjust',{token:admin,headers:adjustment,body:{deltaPaise:10001,reason:'Isolated reconciliation fixture'}});
  const makeCompleted=()=>Ride.create({branchId:a.branchId,customerId:customer,service:'LOCAL',
    pickup:packageDraft.pickup,dropoff:packageDraft.dropoff,status:'COMPLETED',estimatedFare:100,quote:{estimate:{total:100}}});
  const [rideOne,rideTwo]=await Promise.all([makeCompleted(),makeCompleted()]);
  const outcomes=await Promise.all([pay(rideOne.id,token,headers(),false,[200,422]),pay(rideTwo.id,token,headers(),false,[200,422])]);
  assert.equal(outcomes.filter(result=>result.method==='WALLET').length,1);
  const report=await api('wallet/admin?customerId='+customer,{token:admin});
  assert.equal(Number(report.liability.liabilityPaise),1);
  assert.equal(report.exceptions.length,0);
  assert.equal(report.paymentExceptions.length,0);
  const [eventRows]=await sequelize.query("SELECT COUNT(*) AS n FROM wallet_provider_events WHERE event_id='wallet-capture-replay'");
  assert.equal(Number(eventRows[0].n),1);
  console.log('PASS wallet funding lock, signed capture, failure, duplicate callbacks, holds, contention, split cash, reversal, provider refund and reconciliation');
}
