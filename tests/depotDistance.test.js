import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceBreakdown, depotForBranch, DEPOT_MODE } from '../src/services/depotDistance.js';
import { quoteFare } from '../src/services/fare.js';

test('Salem detour is included exactly once: 140 passenger + 100 return = 240',()=>{
 const b=distanceBreakdown({emptyPickupKm:0,passengerKm:140,emptyReturnKm:100});
 assert.equal(b.billableKm,240);
 const fare=quoteFare({service:'OUTSTATION',distanceKm:b.billableKm,hours:5,tripMode:'ONE_WAY',depotDistance:{...b,mode:DEPOT_MODE}});
 assert.equal(fare.billedKm,240);
 assert.equal(fare.total,3120);
});
test('Early passenger drop 10 km before depot still includes the last empty leg',()=>{
 const b=distanceBreakdown({emptyPickupKm:0,passengerKm:190,emptyReturnKm:10});
 assert.equal(b.billableKm,200);
});
test('Empty branch-to-pickup road distance is billed once',()=>{
 const b=distanceBreakdown({emptyPickupKm:7,passengerKm:140,emptyReturnKm:100});
 assert.equal(b.billableKm,247);
});
test('Below 100 depot km uses short fare; exact 100 uses long fare',()=>{
 const short=quoteFare({service:'OUTSTATION',distanceKm:99,hours:3});
 assert.equal(short.total,450+(99-30)*13);
 const long=quoteFare({service:'OUTSTATION',distanceKm:100,hours:5});
 assert.equal(long.total,1300);
});
test('Round-trip completed distance is never multiplied again',()=>{
 const b=distanceBreakdown({emptyPickupKm:0,passengerKm:240,emptyReturnKm:0});
 const fare=quoteFare({service:'OUTSTATION',distanceKm:b.billableKm,tripMode:'ROUND_TRIP',hours:5,depotDistance:b});
 assert.equal(fare.billedKm,240);
 assert.equal(fare.total,3120);
});
test('Legacy multipliers remain an opt-in historical mode only',()=>{
 const legacy=quoteFare({service:'OUTSTATION',distanceKm:100,tripMode:'ROUND_TRIP',config:{roundTripDistanceMultiplier:2},distancePricingMode:'LEGACY_MULTIPLIER'});
 const modern=quoteFare({service:'OUTSTATION',distanceKm:100,tripMode:'ROUND_TRIP',config:{roundTripDistanceMultiplier:2}});
 assert.equal(legacy.billedKm,200);assert.equal(modern.billedKm,100);
});
test('Outstation quotation requires an explicitly selected depot',()=>{
 assert.throws(()=>depotForBranch({name:'Erode',centerLat:11.34,centerLng:77.71}),/Set the branch depot/);
 assert.equal(depotForBranch({depotLat:11.341,depotLng:77.717,depotAddress:'Erode Bus Stand'}).address,'Erode Bus Stand');
});
test('Reject invalid or negative components',()=>{
 assert.throws(()=>distanceBreakdown({emptyPickupKm:-1,passengerKm:100,emptyReturnKm:100}));
});
test('Quoted depot-to-depot uses three individual road routes and full passenger detour',async()=>{
 const {quoteDepotJourney}=await import('../src/services/depotDistance.js');
 const d={lat:11.34,lng:77.71},pickup={lat:11.35,lng:77.74},drop={lat:11.65,lng:78.1};
 const fn=async(a,b)=>{
   if(a.lat===d.lat&&b.lat===pickup.lat)return {distanceKm:8,durationMinutes:15};
   if(a.lat===drop.lat&&b.lat===d.lat)return {distanceKm:100,durationMinutes:150};
   throw Error('Unplanned route');
 };
 const out=await quoteDepotJourney({branch:{depotLat:d.lat,depotLng:d.lng,depotAddress:'Erode Bus Stand'},pickup,dropoff:drop,
  tripMode:'ONE_WAY',outboundRoute:{distanceKm:140,durationMinutes:220},routeFn:fn});
 assert.equal(out.emptyPickupKm,8);assert.equal(out.passengerKm,140);
 assert.equal(out.emptyReturnKm,100);assert.equal(out.billableKm,248);
});
test('Round trip uses return passenger leg once and empty return only from final passenger drop',async()=>{
 const {quoteDepotJourney}=await import('../src/services/depotDistance.js');
 const d={lat:11.34,lng:77.71},pickup={lat:11.35,lng:77.74},drop={lat:11.65,lng:78.1};
 const fn=async(a,b)=>{
  if(a.lat===d.lat&&b.lat===pickup.lat)return {distanceKm:8,durationMinutes:12};
  if(a.lat===pickup.lat&&b.lat===d.lat)return {distanceKm:8,durationMinutes:12};
  if(a.lat===drop.lat&&b.lat===pickup.lat)return {distanceKm:100,durationMinutes:130};
  throw Error('Unplanned route');
 };
 const out=await quoteDepotJourney({branch:{depotLat:d.lat,depotLng:d.lng},pickup,dropoff:drop,tripMode:'ROUND_TRIP',outboundRoute:{distanceKm:100,durationMinutes:120},routeFn:fn});
 assert.equal(out.billableKm,216);
 assert.equal(out.passengerKm,200);
 assert.equal(out.passengerDurationMinutes,250);
});
test('Changed passenger final drop updates the estimated empty return without doubling passenger travel',async()=>{
 const {finalizedDepotJourney}=await import('../src/services/depotDistance.js');
 const planned=distanceBreakdown({emptyPickupKm:0,passengerKm:200,emptyReturnKm:0,depot:{lat:11.34,lng:77.71},returnDropoff:{lat:11.34,lng:77.71}});
 const actual={lat:11.4,lng:77.75};
 const ride={actualDropoff:actual,metadata:{}};
 const result=await finalizedDepotJourney(ride,planned,190,'OPERATOR_ODOMETER',async()=>({distanceKm:10}));
 assert.equal(result.passengerKm,190);assert.equal(result.emptyReturnKm,10);assert.equal(result.billableKm,200);
});
