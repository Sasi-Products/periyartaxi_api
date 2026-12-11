import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import jwt from 'jsonwebtoken';
import {verifyBooking} from './booking.js';
import {verifyLiveRide} from './liveRide.js';
import {verifyPlaces} from './places.js';
if(!/^pt_recovery_test(?:_[a-z0-9]+)?$/.test(process.env.DB_NAME||'') || process.env.DB_HOST!=='127.0.0.1') throw Error('Use isolated loopback pt_recovery_test with schema only');
Object.assign(process.env,{NODE_ENV:'test',REWARDS_ENABLED:'true',TRACKING_PUBLIC_ORIGIN:'https://tracking.example.test',OPEN_DESTINATION_ENABLED:'true',JWT_SECRET:crypto.randomBytes(48).toString('hex'),OTP_DEV_MODE:'false',
 WALLET_MODE:'test',WALLET_SPEND_ENABLED:'true',WALLET_SPLIT_ENABLED:'true',WALLET_RAZORPAY_KEY_ID:'rzp_test_synthetic',
 WALLET_RAZORPAY_KEY_SECRET:'fixture_wallet_secret',WALLET_RAZORPAY_WEBHOOK_SECRET:'fixture_wallet_webhook',
 MSG91_AUTH_KEY:'synthetic',MSG91_FLOW_ID:'synthetic',GOOGLE_MAPS_SERVER_KEY:'synthetic',GOOGLE_PLACES_SERVER_KEY:'synthetic'});
const {sequelize,Branch,PricingRule,LocalPackage,OutstationPlan,User,Ride,CustomerProfile,CustomerSession,Vehicle,DriverProfile,DriverShift,DriverLocation}=await import('../../src/models/index.js');
const {verifyWallet}=await import('./wallet.js');
let worker,port,otp;
const messages=new Map();
async function start(){
 worker=fork(new URL('./server.js',import.meta.url),[],{stdio:['ignore','ignore','inherit','ipc']});
 worker.on('message',m=>{if(m.otp){otp=m.otp;messages.set(m.mobile,m.otp)}});
 const [message]=await once(worker,'message');port=message.port;assert.ok(port);
}
async function stop(){if(worker){const exit=once(worker,'exit');worker.kill();await exit;worker=null}}
async function api(path,{body,token,status=200,method=body?'POST':'GET',headers={}}={}){
 const res=await fetch('http://127.0.0.1:'+port+'/api/'+path,{method,headers:{'Content-Type':'application/json',...headers,...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
 const data=res.status===204?null:await res.json();
 assert.ok([status].flat().includes(res.status),path+' HTTP '+res.status+' '+(data?.code||'')+' '+(data?.error||''));return data;
}
async function login(mobile='12025550148'){
 otp=null;await api('auth/otp/request',{body:{mobile}});
 assert.ok(otp);return api('auth/otp/verify',{body:{mobile,otp}});
}
try{
 for(const m of Object.values(sequelize.models)) assert.equal(await m.count(),0,'Fresh synthetic schema required');
 const branch=await Branch.create({name:'Test branch',code:'FIXTURE',polygon:[]});
 const plan=await LocalPackage.create({branchId:branch.id,name:'QA package',hours:2,kms:20,baseFare:200,extraKm:10,extraHour:20});
 await start();const {verifyRouteAuthentication}=await import("./routes.js");await verifyRouteAuthentication(port);const first=await login(),existing=await login();
 assert.equal(first.user.id,existing.user.id);assert.equal(await CustomerProfile.count(),1);
 const secondAccount=await login('12025550149');
 await verifyPlaces(api,first.token,secondAccount.token);
 const token=first.token, claims=jwt.verify(token,process.env.JWT_SECRET);
 assert.equal(claims.exp-claims.iat,900);
 const session=await CustomerSession.findByPk(claims.sid);
 assert.equal(session.tokenHash,crypto.createHash('sha256').update(first.refreshToken).digest('hex'));
 assert.equal((await api('branches',{token}))[0].id,branch.id);
 assert.equal((await api('pricing/packages?branchId='+branch.id,{token}))[0].id,plan.id);
 const body={branchId:branch.id,service:'LOCAL_PACKAGE',packageId:plan.id,vehicleType:'SEDAN',pickup:{lat:11.34,lng:77.71},dropoff:{lat:11.35,lng:77.72},scheduledAt:new Date(Date.now()+86400000).toISOString()};
 assert.equal((await api('trips/quote',{token,body,status:422})).code,'PRICING_UNAVAILABLE');
 await PricingRule.create({branchId:branch.id,service:'LOCAL_PACKAGE',vehicleType:'SEDAN',config:{boundaryFee:0}});
 assert.equal((await api('trips/quote',{token,body})).estimate.total,200);
 const {ride}=await api('trips',{token,body,status:201});assert.equal(ride.customerId,first.user.id);
 const stored=await Ride.findByPk(ride.id);assert.equal(stored.quote.estimate.total,200);
 assert.deepEqual((await api('trips/'+ride.id,{token})).pickup,body.pickup);
 for(const [service,vehicleType,config] of [
    ['DRIVER_RENT','MANUAL',{minimumFare:300}],['LOCAL','SEDAN',{baseFare:120}],['VALET','ALL',{perDriverBaseFare:60}],['OUTSTATION','SEDAN',{shortThresholdKm:100}]]) {
   await PricingRule.create({branchId:branch.id,service,vehicleType,config});
 }
 await api('trips/quote',{token,body:{...body,service:'OUTSTATION'},status:422});
 await branch.update({depotLat:11.30,depotLng:77.70});
 const tariff=await OutstationPlan.create({branchId:branch.id,vehicleType:'SEDAN',band:'BELOW',name:'Synthetic short plan',minKm:0,maxKm:100,includedKm:20,includedHours:2,baseFare:150,extraKm:10,extraHour:15});
 for(const service of ['LOCAL','OUTSTATION','VALET','DRIVER_RENT']){
   const draft={...body,packageId:null,service,hours:2,customerVehicle:{category:'MANUAL',brand:'Test',model:'Test'}};
   const q=await api('trips/quote',{token,body:draft});
   const receipt=await api('trips',{token,body:draft,status:201});
   assert.equal(Number(receipt.ride.estimatedFare),q.estimate.total);
   if(service==='OUTSTATION'){
     assert.equal(q.estimate.outstationPlanSnapshot.id,tariff.id);
     assert.equal(q.depotDistance.billableKm,15);
     const round=await api('trips/quote',{token,body:{...draft,tripMode:'ROUND_TRIP'}});
     assert.equal(round.depotDistance.billableKm,20);
     await tariff.update({baseFare:999});assert.equal((await Ride.findByPk(receipt.ride.id)).quote.estimate.total,150);
   }
 }
 await verifyBooking({api,token,otherToken:secondAccount.token,branch,packageDraft:body,
  models:{Ride,User,PricingRule,Vehicle,DriverProfile,DriverShift,DriverLocation}});
 await verifyLiveRide({api,token,otherToken:secondAccount.token,branch,packageDraft:body,latestOtp:()=>otp,reconnect:async()=>{await stop();await start()}});
 await verifyWallet({api,token,otherToken:secondAccount.token,customer:first.user.id,otherCustomer:secondAccount.user.id,packageDraft:body});
 const {verifyRewards}=await import('./rewards.js');
 await verifyRewards({api,token,otherToken:secondAccount.token,customer:first.user.id,otherCustomer:secondAccount.user.id,packageDraft:body});
 const {verifyAccount}=await import('./account.js');
 await verifyAccount({api,token,otherToken:secondAccount.token,userId:first.user.id,branch,packageDraft:body,port,login,otpFor:mobile=>messages.get(mobile)});
 const driver=await User.create({name:'Synthetic archive driver',role:'DRIVER',branchId:branch.id});
 await DriverProfile.create({userId:driver.id,licenseNumber:'QA-LICENCE',licenseExpiry:'2099-01-01',aadhaarLast4:'0001',
   documents:{photo:'qa/photo',license:'qa/license',aadhaar:'qa/aadhaar'},verification:'REJECTED',adminEnabled:true});
 const reviewer=await User.create({name:'Synthetic reviewer',role:'ADMIN',branchId:branch.id,permissions:['drivers.verify']});
 const operator=await User.create({name:'Synthetic operator',role:'SUPER_ADMIN'});
 const staffToken=user=>jwt.sign({sub:user.id,role:user.role,ver:user.tokenVersion},process.env.JWT_SECRET,{expiresIn:'5m'});
 const driverPath='drivers/'+driver.id;
 await api(driverPath,{token:staffToken(reviewer),method:'DELETE',status:403});
 await api(driverPath+'/verify',{token:staffToken(reviewer),body:{approved:true}});
 const vehicle=await Vehicle.create({branchId:branch.id,registration:'QA-ARCHIVE-1',type:'SEDAN',seats:4,verification:'APPROVED'});
 const assignment={driverId:driver.id,vehicleId:vehicle.id,startsAt:new Date(Date.now()+60_000).toISOString(),endsAt:new Date(Date.now()+3600_000).toISOString()};
 const assignments=await Promise.all([1,2].map(()=>api('assignments',{token:staffToken(operator),body:assignment,status:[201,409]})));
 assert.equal(assignments.filter(row=>row?.driverId===driver.id).length,1);
 await api(driverPath,{token:staffToken(operator),method:'DELETE'});
 await api('auth/me',{token:staffToken(driver),status:401});
 assert.equal((await DriverProfile.findOne({where:{userId:driver.id}})).adminEnabled,false);
 const completed=await Ride.findOne({where:{customerId:first.user.id,status:'COMPLETED'}});
 assert.ok(completed);
 const review={rating:5,comment:'Synthetic feedback'};
 await api('reviews/'+completed.id,{token:secondAccount.token,body:review,status:404});
 assert.equal((await api('reviews/'+completed.id,{token,body:review,status:201})).rating,5);
 await api('reviews/'+completed.id,{token,body:review,status:409});
 console.log('PASS driver verification permissions, concurrent assignments, soft archive, token revocation, and ride rating ownership/idempotency');
 await stop();process.env.REWARDS_ENABLED='false';await start();
 const paused=await api('rewards',{token});
 assert.equal(paused.enabled,false);assert.deepEqual(paused.offers,[]);
 assert.ok(paused.entries.length>0);
 await api('trips/quote',{token,status:422,body:{...body,couponCodes:['SCOPED-TEST']}});
 assert.equal((await api('auth/me',{token})).user.id,first.user.id);
 const expired=jwt.sign({...claims,exp:Math.floor(Date.now()/1000)-1},process.env.JWT_SECRET);
 assert.equal((await api('auth/me',{token:expired,status:401})).code,'ACCESS_EXPIRED');
 const attempt={refreshToken:first.refreshToken,requestId:crypto.randomUUID()};
 const rotate=(body,status=200)=>api('auth/refresh',{body,status});
 const [a,b]=await Promise.all([rotate(attempt),rotate(attempt)]);assert.equal(a.refreshToken,b.refreshToken);
 await api('auth/me',{token:a.token});
 await rotate({...attempt,requestId:crypto.randomUUID()},401);
 await api('auth/me',{token:a.token,status:401});await api('auth/me',{token:existing.token});
 await api('auth/logout',{token:existing.token,body:{},status:204});await api('auth/me',{token:existing.token,status:401});
 await rotate({refreshToken:existing.refreshToken,requestId:crypto.randomUUID()},401);
 const third=await login();
 const other=await login();
 const devices=await api('auth/sessions',{token:third.token});
 assert.ok(devices.some(d=>d.current));const id=jwt.decode(other.token).sid;
 const revoked=await fetch('http://127.0.0.1:'+port+'/api/auth/sessions/'+id,{method:'DELETE',headers:{authorization:'Bearer '+third.token}});
 assert.equal(revoked.status,204);await api('auth/me',{token:other.token,status:401});
 await api('auth/me',{token:third.token});
 const legacy=jwt.sign({sub:first.user.id,ver:claims.ver,role:'CUSTOMER'},process.env.JWT_SECRET,{expiresIn:'5m'});
 const upgraded=await api('auth/session/upgrade',{token:legacy,body:{}});
 await api('auth/me',{token:upgraded.token});assert.ok(upgraded.refreshToken);
 await User.update({active:false},{where:{id:third.user.id}});
 await rotate({refreshToken:third.refreshToken,requestId:crypto.randomUUID()},401);
 console.log('PASS OTP new/existing, hashed storage, catalogs, pricing error, quote/create/read, backend restart, expiry, rotation retry, replay, logout, independent sessions and deactivation');
}finally{await stop();await sequelize.close()}
