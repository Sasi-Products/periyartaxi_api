import test from 'node:test';
import assert from 'node:assert/strict';
import {taxiArea,aggregateTaxiAreas} from '../src/services/nearbyTaxiAreas.js';
import {decodePolyline,getRoute} from '../src/services/googleMaps.js';
const cell=taxiArea({lat:11.341,lng:77.717});
const entry=(id,vehicleId=id,previewCell=cell)=>({driverId:id,vehicleId,previewCell});
test('nearby cells are coarse and deterministic',()=>{assert.equal(cell,taxiArea({lat:11.35,lng:77.718}));assert.deepEqual(aggregateTaxiAreas([entry(1),entry(2)]),[{lat:11.35,lng:77.71}]);});
test('one vehicle cannot disclose its position',()=>assert.deepEqual(aggregateTaxiAreas([entry(1)]),[]));
test('duplicates do not create an area',()=>{assert.deepEqual(aggregateTaxiAreas([entry(1),entry(1,2)]),[]);assert.deepEqual(aggregateTaxiAreas([entry(1),entry(2,1)]),[]);});
test('different areas are not combined',()=>assert.deepEqual(aggregateTaxiAreas([entry(1),entry(2,2,'567:3886')]),[]));
test('invalid positions never render',()=>{assert.equal(taxiArea({lat:NaN,lng:0}),null);assert.deepEqual(aggregateTaxiAreas([entry(1,1,'9999:1'),entry(2,2,'9999:1')]),[]);});
test('route decoder preserves provider vertices',()=>assert.deepEqual(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@'),[{lat:38.5,lng:-120.2},{lat:40.7,lng:-120.95},{lat:43.252,lng:-126.453}]));
test('invalid/truncated geometry returns no path',()=>{assert.deepEqual(decodePolyline('_p~iF'),[]);assert.deepEqual(decodePolyline('!'),[]);});
test('provider requests high quality route and rejects missing geometry',async()=>{
 const original=globalThis.fetch,key=process.env.GOOGLE_MAPS_SERVER_KEY;process.env.GOOGLE_MAPS_SERVER_KEY='synthetic';
 try{globalThis.fetch=async(url,req)=>{assert.equal(JSON.parse(req.body).polylineQuality,'HIGH_QUALITY');return Response.json({routes:[{distanceMeters:1000,duration:'100s'}]});};
 await assert.rejects(getRoute({lat:11.34,lng:77.71},{lat:11.35,lng:77.72}),e=>e.code==='ROUTE_GEOMETRY_UNAVAILABLE');}
 finally{globalThis.fetch=original;if(key===undefined)delete process.env.GOOGLE_MAPS_SERVER_KEY;else process.env.GOOGLE_MAPS_SERVER_KEY=key;}
});

test('successful provider response is preserved without simplification',async()=>{
 const original=globalThis.fetch,key=process.env.GOOGLE_MAPS_SERVER_KEY;process.env.GOOGLE_MAPS_SERVER_KEY='synthetic';
 const encoded='_p~iF~ps|U_ulLnnqC_mqNvxq`@';
 try{globalThis.fetch=async()=>Response.json({routes:[{distanceMeters:1000,duration:'100s',polyline:{encodedPolyline:encoded}}]});
 const route=await getRoute({lat:38.5,lng:-120.2},{lat:43.252,lng:-126.453});assert.equal(route.overviewPolyline,encoded);assert.deepEqual(route.routePoints,decodePolyline(encoded));}
 finally{globalThis.fetch=original;if(key===undefined)delete process.env.GOOGLE_MAPS_SERVER_KEY;else process.env.GOOGLE_MAPS_SERVER_KEY=key;}
});
