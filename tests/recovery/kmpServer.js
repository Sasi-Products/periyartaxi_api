// Loopback-only fixture for a real Ktor -> Express -> SQL integration test.
import fs from 'node:fs';
import {fakeWalletProvider} from './walletProvider.js';
import crypto from 'node:crypto';
import {fakeGooglePlaces} from './places.js';
if(process.env.DB_HOST!=='127.0.0.1' || !/^pt_recovery_test_[a-z0-9]+$/.test(process.env.DB_NAME||'') || !process.env.PT_TEST_SMS)
  throw Error('A dedicated local test database and private synthetic SMS file are required');
Object.assign(process.env,{NODE_ENV:'test',JWT_SECRET:crypto.randomBytes(48).toString('hex'),
  REWARDS_ENABLED:'true',WALLET_MODE:'test',WALLET_SPEND_ENABLED:'true',WALLET_SPLIT_ENABLED:'false',
  WALLET_RAZORPAY_KEY_ID:'rzp_test_kmpfixture',WALLET_RAZORPAY_KEY_SECRET:'synthetic_kmp_wallet',
  GOOGLE_MAPS_SERVER_KEY:'fixture',GOOGLE_PLACES_SERVER_KEY:'synthetic',MSG91_AUTH_KEY:'fixture',MSG91_FLOW_ID:'fixture',OTP_DEV_MODE:'false'});
const {Branch,LocalPackage,PricingRule,OutstationPlan,Vehicle,sequelize}=await import('../../src/models/index.js');
for(const model of Object.values(sequelize.models)) if(await model.count()) throw Error('Empty synthetic database required');
const branch=await Branch.create({name:'QA branch',code:'QA',polygon:[],depotLat:11.30,depotLng:77.70});
await LocalPackage.create({branchId:branch.id,name:'QA package',hours:2,kms:20,baseFare:200,extraKm:10,extraHour:20});
await PricingRule.create({branchId:branch.id,service:'LOCAL_PACKAGE',vehicleType:'SEDAN',config:{boundaryFee:0}});
await Vehicle.create({branchId:branch.id,registration:'QA-KMP-SEDAN',type:'SEDAN',seats:4,verification:'APPROVED'});
for(const [service,vehicleType,config] of [
  ['LOCAL','SEDAN',{baseFare:150}],['OUTSTATION','SEDAN',{shortThresholdKm:100}],
  ['DRIVER_RENT','AUTOMATIC',{minimumFare:325}],['VALET','ALL',{perDriverBaseFare:80}]
])await PricingRule.create({branchId:branch.id,service,vehicleType,config});
await OutstationPlan.create({branchId:branch.id,vehicleType:'SEDAN',band:'BELOW',name:'QA short plan',minKm:0,maxKm:100,
  includedKm:30,includedHours:3,baseFare:500,extraKm:5,extraHour:25});
const start=new Date(Date.now()-60000).toISOString(), end=new Date(Date.now()+3600000).toISOString();
await sequelize.query("INSERT INTO reward_program (id,config) VALUES (1,:config)",{replacements:{
 config:JSON.stringify({active:true,services:['LOCAL_PACKAGE'],earnPoints:10,earnPerPaise:10000,
  paisePerPoint:100,minimumPoints:5,maxPoints:20,expiryDays:30})}});
await sequelize.query("INSERT INTO offers (code,branch_id,active,config) VALUES ('KMPTEST',:branch,TRUE,:config)",{replacements:{
 branch:branch.id,config:JSON.stringify({title:'QA packaged ride',description:'Isolated test',type:'FIXED',value:3000,
  minFarePaise:5000,maxDiscountPaise:0,totalLimit:0,perCustomerLimit:1,startsAt:start,endsAt:end,
  firstRide:true,stackCoupons:false,stackRewards:false,services:['LOCAL_PACKAGE'],vehicles:['SEDAN'],customerId:null})}});
globalThis.fetch=async(url,options)=>{
 if(url.startsWith("https://api.razorpay.com/v1/"))return fakeWalletProvider(url,options);
 if(url==='https://control.msg91.com/api/v5/flow/'){
  fs.writeFileSync(process.env.PT_TEST_SMS,JSON.parse(options.body).OTP,{mode:0o600});return Response.json({type:'success'});
 }
 if(url==='https://routes.googleapis.com/directions/v2:computeRoutes') return Response.json({routes:[{distanceMeters:5000,duration:'900s'}]});
 if (url.startsWith('https://places.googleapis.com/')) return fakeGooglePlaces(url,options);
 throw Error('Unexpected external dependency');
};
const {default:app}=await import('../../src/index.js');
app.listen(38081,'127.0.0.1',()=>console.log('Synthetic KMP API ready'));
