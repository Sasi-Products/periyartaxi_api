import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { Payment, Ride, User, sequelize } from '../../src/models/index.js';
import { applyRideRefund } from '../../src/controllers/paymentsController.js';

const key=()=>({'Idempotency-Key':crypto.randomUUID()});
const auth=user=>jwt.sign({sub:user.id,role:user.role,ver:user.tokenVersion},process.env.JWT_SECRET,{expiresIn:'15m'});
const adjust=(api,customer,token,points,headers=key(),status=200)=>api('rewards/admin/customers/'+customer+'/adjust',{
  token,headers,body:{points,reason:'Synthetic rewards verification'},status
});

export async function verifyRewards({api,token,otherToken,customer,otherCustomer,packageDraft}){
  const admin=auth(await User.create({name:'Rewards test operator',role:'SUPER_ADMIN',active:true}));
  const viewer=auth(await User.create({name:'Scoped rewards viewer',role:'ADMIN',branchId:packageDraft.branchId,active:true,permissions:['rewards.view']}));
  const manager=auth(await User.create({name:'Scoped rewards manager',role:'ADMIN',branchId:packageDraft.branchId,active:true,permissions:['rewards.view','rewards.manage']}));
  const config={active:true,services:['LOCAL_PACKAGE'],earnPoints:10,earnPerPaise:10000,paisePerPoint:100,minimumPoints:5,maxPoints:20,expiryDays:30};
  const overview=(who=token)=>api('rewards?branchId='+packageDraft.branchId+'&service=LOCAL_PACKAGE&vehicleType=SEDAN',{token:who});
  assert.equal((await overview()).availablePoints,0);
  await api('rewards/admin',{token,status:403});
  await api('rewards/admin/settings',{token:viewer,method:'PUT',body:config,status:403});
  await api('rewards/admin/settings',{token:manager,method:'PUT',body:config,status:403});
  await adjust(api,customer,manager,40,key(),403);
  await api('rewards/admin/settings',{token:admin,method:'PUT',body:config});
  const adjustmentKey=key();
  await adjust(api,customer,admin,40,adjustmentKey);
  assert.equal((await adjust(api,customer,admin,40,adjustmentKey)).availablePoints,40);
  await adjust(api,customer,admin,41,adjustmentKey,409);

  const template={title:'Synthetic discount',description:'Isolated test terms',type:'FIXED',value:3000,
    minFarePaise:15000,maxDiscountPaise:0,totalLimit:0,perCustomerLimit:1,services:['LOCAL_PACKAGE'],
    vehicles:['SEDAN'],branchId:packageDraft.branchId,active:true,firstRide:false,stackCoupons:false,stackRewards:true,
    startsAt:new Date(Date.now()-3600000).toISOString(),endsAt:new Date(Date.now()+3600000).toISOString()};
  const campaign=(code,overrides={},who=admin,status=201)=>api('rewards/admin/campaigns',{token:who,body:{...template,code,...overrides},status});
  await campaign('GLOBAL-DENIED',{branchId:null},manager,403);
  await campaign('SCOPED-TEST',{},manager);
  await campaign('ELIGIBLE-07',{customerId:customer});
  await campaign('EXPIRED-07',{endsAt:new Date(Date.now()-1000).toISOString()});
  await campaign('FIRST-07',{firstRide:true});
  await campaign('PERCENT-07',{type:'PERCENT',value:2500,maxDiscountPaise:3500,stackCoupons:true});
  await campaign('COMBINE-07',{value:2000,stackCoupons:true});
  await campaign('LIMIT-07',{totalLimit:1});
  const quote=(fields,who=token,status=200)=>api('trips/quote',{token:who,body:{...packageDraft,...fields},status});
  const book=(fields,q,who=token,headers=key(),status=201)=>api('trips',{
    token:who,headers,body:{...packageDraft,...fields,quoteToken:q.quoteToken},status
  });
  const active=(await overview()).offers.map(offer=>offer.code);
  assert.ok(active.includes('ELIGIBLE-07'));
  assert.ok(!active.includes('EXPIRED-07'));
  assert.ok(!(await overview(otherToken)).offers.some(offer=>offer.code==='ELIGIBLE-07'));
  await quote({couponCodes:['EXPIRED-07']},token,422);
  await quote({couponCodes:['ELIGIBLE-07']},otherToken,422);
  await quote({couponCodes:['FIRST-07']},token,422);
  await quote({couponCodes:['ELIGIBLE-07','COMBINE-07']},token,422);
  await quote({couponCodes:['ELIGIBLE-07','ELIGIBLE-07']},token,422);
  await quote({rewardPoints:4},token,422);
  const stacked=await quote({couponCodes:['COMBINE-07','PERCENT-07']});
  assert.equal(stacked.estimate.total,145);
  assert.equal(stacked.estimate.promotion.coupons[1].discountPaise,3500);

  const selected={couponCodes:['ELIGIBLE-07'],rewardPoints:10};
  const revised=await quote(selected);
  assert.equal(revised.estimate.promotion.basePaise,20000);
  assert.equal(revised.estimate.total,160);
  await book({...selected,rewardPoints:11},revised,token,key(),409);
  const bookingKey=key();
  const [a,b]=await Promise.all([book(selected,revised,token,bookingKey,[200,201]),book(selected,revised,token,bookingKey,[200,201])]);
  assert.equal(a.ride.id,b.ride.id);
  const stored=await Ride.findByPk(a.ride.id);
  assert.equal(Number(stored.estimatedFare),160);
  assert.deepEqual(stored.quote.estimate.promotion,revised.estimate.promotion);
  assert.equal((await overview()).availablePoints,30);
  await quote(selected,token,422);
  const cancel=()=>api('trips/'+a.ride.id+'/cancel',{token,body:{reason:'Restore points for isolated test'}});
  await Promise.all([cancel(),cancel()]);
  assert.equal((await overview()).availablePoints,40);
  assert.equal((await overview()).entries.filter(row=>row.rideId===a.ride.id&&row.kind==='RESTORE').length,1);

  const race={couponCodes:['LIMIT-07']};
  const [q1,q2]=await Promise.all([quote(race),quote(race,otherToken)]);
  const result=await Promise.all([book(race,q1,token,key(),[201,422]),book(race,q2,otherToken,key(),[201,422])]);
  assert.equal(result.filter(item=>item.ride?.id).length,1);
  const pointRace={rewardPoints:20};
  await adjust(api,otherCustomer,admin,20);
  const pointQuote=await quote(pointRace,otherToken);
  const simultaneous=await Promise.all([
    book(pointRace,pointQuote,otherToken,key(),[201,422]),book(pointRace,pointQuote,otherToken,key(),[201,422])
  ]);
  assert.equal(simultaneous.filter(item=>item.ride?.id).length,1);
  assert.equal((await overview(otherToken)).availablePoints,0);

  const rewardRide=(await book({paymentPreference:'CASH'},await quote({paymentPreference:'CASH'}))).ride;
  await Ride.update({status:'COMPLETED',finalFare:200},{where:{id:rewardRide.id}});
  assert.equal((await overview()).pendingPoints,20);
  assert.equal((await overview()).availablePoints,40);
  const paid=await api('payments/cash/'+rewardRide.id,{token:admin,headers:key(),body:{amount:200},status:201});
  const paidOverview=await overview();
  assert.equal(paidOverview.availablePoints,60);
  assert.equal(paidOverview.pendingPoints,0);
  // Convert the fixture payment into a provider-backed row to exercise verified refund reconciliation.
  const payment=await Payment.findByPk(paid.id);
  await payment.update({method:'RAZORPAY',providerPaymentId:'pay_rewards_fixture',providerOrderId:'order_rewards_fixture'});
  const refund={id:payment.providerPaymentId,order_id:payment.providerOrderId,currency:'INR',amount:20000,amount_refunded:5000};
  await assert.rejects(()=>applyRideRefund(payment,{...refund,amount:19999}),/Provider refund/);
  await Promise.all([applyRideRefund(payment,refund),applyRideRefund(payment,refund)]);
  assert.equal((await overview()).availablePoints,40);
  assert.equal((await overview()).entries.filter(row=>row.kind==='EARN_REVERSAL'&&row.rideId===rewardRide.id).length,1);
  assert.equal((await Ride.findByPk(rewardRide.id)).paymentStatus,'PARTIAL');
  await applyRideRefund(payment,{...refund,amount_refunded:20000});
  assert.equal((await Ride.findByPk(rewardRide.id)).paymentStatus,'UNPAID');
  assert.equal((await overview()).availablePoints,40);
  await sequelize.query("UPDATE reward_entries SET expires_at=DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 1 DAY) WHERE customer_id=:customer AND points>0",{replacements:{customer}});
  assert.equal((await overview()).availablePoints,0);
  await quote({rewardPoints:10},token,422);

  const report=await api('rewards/admin',{token:viewer});
  assert.ok(report.uses.some(row=>row.code==='ELIGIBLE-07'&&row.status==='VOID'));
  assert.equal(report.uses.filter(row=>row.code==='LIMIT-07'&&row.status==='APPLIED').length,1);
  assert.ok(report.campaigns.every(row=>row.branchId===packageDraft.branchId));
  console.log('PASS rewards eligibility, expiry, discount snapshots, stacking, concurrent coupon and points limits, booking retry, cancellation restoration, paid accrual, refunds, and branch access');
}
