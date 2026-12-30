import test from 'node:test';
import assert from 'node:assert/strict';
import {bookedLocalDistance} from '../src/services/bookedLocalDistance.js';
const ride={service:'LOCAL',openDestination:false,distanceKm:5.902,quote:{overviewPolyline:'abc'}};
const meta={settlementMode:'CUSTOMER_ROUTE'}, env={NODE_ENV:'development',LOCAL_BOOKED_ROUTE_SETTLEMENT:'true'};
test('explicit development route policy labels distance accurately',()=>assert.deepEqual(bookedLocalDistance(ride,meta,env),{distanceKm:5.902,distanceSource:'BOOKED_ROUTE_POLICY',provisional:false}));
test('production, disabled, open, outstation and missing route stay blocked',()=>{for(const [r,e] of [[ride,{...env,NODE_ENV:'production'}],[ride,{}],[{...ride,openDestination:true},env],[{...ride,service:'OUTSTATION'},env],[{...ride,quote:{}},env],[{...ride,distanceKm:0},env]])assert.equal(bookedLocalDistance(r,meta,e),null)});
