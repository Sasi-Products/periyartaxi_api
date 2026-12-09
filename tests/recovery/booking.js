import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

export async function verifyBooking({api,token,otherToken,branch,packageDraft,models}) {
  const {Ride,User,PricingRule,Vehicle,DriverProfile,DriverShift,DriverLocation} = models;
  const admin=await User.create({name:'QA operator',role:'SUPER_ADMIN'});
  const adminToken=jwt.sign({sub:admin.id,ver:0,role:admin.role},process.env.JWT_SECRET,{expiresIn:'5m'});
  const polygon=[{lat:11.32,lng:77.69},{lat:11.36,lng:77.69},{lat:11.36,lng:77.74},{lat:11.32,lng:77.74}];
  await branch.update({polygon});
  const row=await PricingRule.findOne({where:{branchId:branch.id,service:'LOCAL',vehicleType:'SEDAN'}});
  const openTariff={enabled:true,minimumFare:120,includedKm:3,includedHours:1,extraKm:20,extraHour:80,boundaryPolicy:'LOCAL_ONLY'};
  await row.update({config:{baseFare:120,openDestination:openTariff}});
  await Vehicle.create({branchId:branch.id,registration:'QA-SEDAN-1',type:'SEDAN',seats:4,verification:'APPROVED'});

  const stops=[{lat:11.34,lng:77.715,address:'First stop'},{lat:11.345,lng:77.716,address:'Second stop'}];
  const body={...packageDraft,packageId:undefined,service:'LOCAL',stops,paymentPreference:'RAZORPAY'};
  const fare=await api('trips/quote',{token,body});
  assert.equal(fare.distanceKm,7);
  assert.equal(fare.availability.status,'SCHEDULED');
  assert.deepEqual(fare.fleetSeats,{minimum:4,maximum:4});
  const headers={'Idempotency-Key':crypto.randomUUID()};
  const confirmed={...body,quoteToken:fare.quoteToken};
  const before=await Ride.count();
  const [one,two]=await Promise.all([
    api('trips',{body:confirmed,token,headers,status:[200,201]}),
    api('trips',{body:confirmed,token,headers,status:[200,201]})
  ]);
  assert.equal(one.ride.id,two.ride.id);
  assert.equal(await Ride.count(),before+1);
  assert.equal(one.ride.bookingRequestKey,undefined);
  assert.deepEqual(one.ride.stops,stops);
  assert.equal(one.ride.paymentPreference,'RAZORPAY');
  const id=one.ride.id;
  assert.equal((await api('trips/booking-request',{token,headers})).ride.id,id);
  await api('trips/booking-request',{token:otherToken,headers,status:404});
  assert.equal((await api('trips',{body:{...confirmed,paymentPreference:'CASH'},token,headers,status:409})).code,'BOOKING_KEY_CONFLICT');
  const oldClaims=jwt.decode(fare.quoteToken);
  const expired=jwt.sign({...oldClaims,exp:Math.floor(Date.now()/1000)-1},process.env.JWT_SECRET);
  assert.equal((await api('trips',{body:{...confirmed,quoteToken:expired},token,headers})).ride.id,id);
  const freshKey={'Idempotency-Key':crypto.randomUUID()};
  assert.equal((await api('trips',{body:{...confirmed,quoteToken:expired},token,headers:freshKey,status:409})).code,'QUOTE_EXPIRED');
  assert.equal((await api('trips',{body:{...confirmed,stops:[...stops].reverse()},token,headers:freshKey,status:409})).code,'QUOTE_CHANGED');

  const amend={dropoff:body.dropoff,dropoffAddress:'Updated drop',stops:[stops[1]],reason:'Passenger no longer needs the first stop'};
  const change=await api('trips/'+id+'/route-change/quote',{token,body:amend});
  assert.ok(change.total<change.previousFare);
  const update={...amend,quoteToken:change.quoteToken};
  const amended=await api('trips/'+id+'/route-change',{token,body:update});
  assert.equal(amended.routeRevision,1);
  assert.deepEqual(amended.stops,[stops[1]]);
  assert.equal((await api('trips/'+id,{token:adminToken})).events[0].event,'CUSTOMER_ROUTE_APPROVED');
  await api('trips/'+id+'/route-change',{token,body:update,status:409});
  assert.ok((await api('trips',{token})).some(r=>r.id===id));
  assert.ok((await api('trips',{token:adminToken})).some(r=>r.id===id));

  const outside={...body,stops:[{lat:11.3601,lng:77.72,address:'Outside stop'}]};
  const converted=await api('trips/quote',{token,body:outside});
  assert.equal(converted.estimate.convertedFrom,'LOCAL');
  assert.equal((await api('trips',{token,body:{...outside,quoteToken:converted.quoteToken},status:409})).code,'CONVERSION_REQUIRED');
  const invalidPackage=await api('trips/quote',{token,body:{...packageDraft,packageId:999999},status:404});
  assert.match(invalidPackage.error,/package/i);
  await api('trips/quote',{token,body:{...body,service:'OUTSTATION',tripMode:'ROUND_TRIP',returnAt:new Date().toISOString()},status:400});

  const options=await api('trips/booking-options?branchId='+branch.id,{token});
  assert.deepEqual(options.openDestinationCategories,['SEDAN']);
  const open={...body,dropoff:null,stops:[],openDestination:true,scheduledAt:null};
  const openQuote=await api('trips/quote',{token,body:open});
  assert.equal(openQuote.estimate.total,120);
  assert.equal(openQuote.availability.status,'NO_DRIVERS_NOW');
  const openRide=(await api('trips',{token,body:{...open,quoteToken:openQuote.quoteToken},headers:{'Idempotency-Key':crypto.randomUUID()},status:201})).ride;
  assert.equal(openRide.dropoff,null);
  assert.equal(openRide.openDestination,true);
  for(let i=0;i<25;i++){
    if((await api('trips/'+openRide.id,{token})).status==='NO_DRIVER')break;
    await new Promise(resolve=>setTimeout(resolve,70));
  }
  assert.equal((await api('trips/'+openRide.id,{token})).status,'NO_DRIVER');
  // Arrange a started synthetic journey to exercise the operator's real finish endpoint.
  await Ride.update({status:'IN_PROGRESS',startedAt:new Date(Date.now()-2*3600000)},{where:{id:openRide.id}});
  const finish={adminOverride:true,reason:'Synthetic verification for isolated QA',
    actualDropoff:body.dropoff,actualDropoffReason:'Verified passenger drop pin',actualKm:5,
    manualReason:'Verified passenger distance only',openRouteWithinBoundary:true};
  await api('trips/'+openRide.id+'/finish',{token:adminToken,body:{...finish,actualDropoff:outside.stops[0]},status:422});
  await api('trips/'+openRide.id+'/finish',{token:adminToken,body:{...finish,openRouteWithinBoundary:false},status:422});
  const completed=await api('trips/'+openRide.id+'/finish',{token:adminToken,body:finish});
  assert.equal(completed.status,'COMPLETED');
  assert.deepEqual(completed.actualDropoff,body.dropoff);
  assert.ok(Number(completed.finalFare)>=240);

  const acting=await User.create({name:'QA acting driver',branchId:branch.id,role:'DRIVER'});
  await DriverProfile.create({userId:acting.id,kind:'ACTING',available:true,adminEnabled:true,verification:'APPROVED',rentCapabilities:['MANUAL']});
  await DriverShift.create({driverId:acting.id,branchId:branch.id,startsAt:new Date(Date.now()-60000)});
  await DriverLocation.create({driverId:acting.id,branchId:branch.id,...body.pickup,reportedAt:new Date()});
  await PricingRule.create({branchId:branch.id,service:'DRIVER_RENT',vehicleType:'ALL',config:{minimumFare:250}});
  const hire={...body,scheduledAt:null,service:'DRIVER_RENT',hours:2,dropoff:null,stops:[],
    customerVehicle:{category:'MANUAL',brand:'QA vehicle',model:'QA model'}};
  assert.equal((await api('trips/quote',{token,body:hire})).availability.eligibleDrivers,1);
  for(const category of ['AUTOMATIC','LUXURY'])
    assert.equal((await api('trips/quote',{token,body:{...hire,customerVehicle:{...hire.customerVehicle,category}}})).availability.eligibleDrivers,0);
  const valet={...hire,service:'VALET',requiredDrivers:2};
  assert.equal((await api('trips/quote',{token,body:valet})).availability.status,'NO_DRIVERS_NOW');
  await api('trips/quote',{token,body:{...valet,requiredDrivers:1.5},status:400});

  const tier={branchId:branch.id,vehicleType:'SEDAN',band:'ABOVE',name:'QA active plan',minKm:100,maxKm:180,
    minHours:0,maxHours:8,includedKm:100,includedHours:5,baseFare:1000,extraKm:10,extraHour:40};
  const [a,b]=await Promise.all([
    api('pricing/outstation-plans',{token:adminToken,body:tier,status:[201,409]}),
    api('pricing/outstation-plans',{token:adminToken,body:{...tier,name:'QA concurrent plan'},status:[201,409]})
  ]);
  const active=[a,b].find(x=>x.id);
  assert.equal([a,b].filter(x=>x.id).length,1);
  const inactive=await api('pricing/outstation-plans',{token:adminToken,body:{...tier,active:false},status:201});
  await api('pricing/outstation-plans/'+inactive.id,{token:adminToken,body:{active:true},method:'PATCH',status:409});
  await api('pricing/outstation-plans/'+active.id,{token:adminToken,method:'DELETE'});
  assert.equal((await api('pricing/outstation-plans/'+inactive.id,{token:adminToken,body:{active:true},method:'PATCH'})).active,true);
  console.log('PASS booking retry and concurrency, customer/admin retrieval, ordered mapped stops, amendment and audit, conversion, quote expiry, fleet eligibility, open-destination settlement, and concurrent Outstation plan activation');
}
