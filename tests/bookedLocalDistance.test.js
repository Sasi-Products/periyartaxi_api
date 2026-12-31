import test from 'node:test';import assert from 'node:assert/strict';import {bookedLocalDistance} from '../src/services/bookedLocalDistance.js';
const ride={service:'LOCAL',openDestination:false,distanceKm:3.1,quote:{overviewPolyline:'abc'}};
test('booked distance is a fixed route tariff basis',()=>{assert.equal(bookedLocalDistance(ride,{settlementMode:'CUSTOMER_ROUTE'}).distanceKm,3.1);assert.equal(bookedLocalDistance({...ride,openDestination:true},{settlementMode:'CUSTOMER_ROUTE'}),null)});
