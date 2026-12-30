import test from 'node:test';
import assert from 'node:assert/strict';
import {bookingRoadRoute,normalizedPoint,routeMatches} from '../src/services/bookingRoadRoute.js';
import {decodePolyline} from '../src/services/googleMaps.js';
const encoded='_p~iF~ps|U_ulLnnqC_mqNvxq`@';
const points=decodePolyline(encoded);
const pickup=points[0],dropoff=points.at(-1);
test('JSON text and numeric points normalize',()=>assert.deepEqual(normalizedPoint(JSON.stringify(pickup)),pickup));
test('valid saved route does not call provider',async()=>{
 const result=await bookingRoadRoute({pickup,dropoff,quote:{overviewPolyline:encoded}},()=>{throw Error('unexpected fetch')});
 assert.equal(result.source,'BOOKED');assert.deepEqual(result.routePoints,points);
});
test('wrong order rejected',()=>assert.equal(routeMatches(points,dropoff,pickup),false));
test('missing geometry is recalculated from booking pins',async()=>{
 const result=await bookingRoadRoute({pickup,dropoff,quote:{}},async(a,b)=>{assert.deepEqual(a,pickup);assert.deepEqual(b,dropoff);return{overviewPolyline:encoded}});
 assert.equal(result.source,'RECALCULATED');
});
test('unrelated provider geometry fails closed',async()=>{
 await assert.rejects(bookingRoadRoute({pickup:dropoff,dropoff:pickup,quote:{}},async()=>({overviewPolyline:encoded})),/does not match/);
});
