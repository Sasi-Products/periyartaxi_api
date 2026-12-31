import test from 'node:test';import assert from 'node:assert/strict';import {bookedLocalDistance,collectibleBookedFare} from '../src/services/bookedLocalDistance.js';
const ride={service:'LOCAL',openDestination:false,distanceKm:3.1,quote:{overviewPolyline:'abc'},finalFare:101.51,metadata:{settlementMode:'CUSTOMER_ROUTE',timing:{distanceSource:'ROUTE_ESTIMATE',distanceKm:3.1}}};
test('fixed route settles without office approval',()=>assert.equal(bookedLocalDistance(ride,ride.metadata).provisional,false));
test('existing booked estimate can be collected',()=>assert.equal(collectibleBookedFare(ride),true));
test('open route and mismatched distance remain protected',()=>{assert.equal(collectibleBookedFare({...ride,openDestination:true}),false);assert.equal(collectibleBookedFare({...ride,distanceKm:4}),false)});
