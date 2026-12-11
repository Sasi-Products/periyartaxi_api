import test from 'node:test';
import assert from 'node:assert/strict';
import { driverRentCatalog,validateDriverRentVehicle } from '../src/services/driverRentCatalog.js';
const vehicle={category:'MANUAL',brand:'Toyota',model:'Innova Crysta'};
test('catalogue contains unique brands and non-empty unique model names',()=>{
 assert.ok(driverRentCatalog.length>=20);
 assert.equal(new Set(driverRentCatalog.map(x=>x.brand)).size,driverRentCatalog.length);
 for(const x of driverRentCatalog){assert.ok(x.brand.trim()&&x.models.length);assert.equal(new Set(x.models).size,x.models.length);assert.ok(x.models.every(m=>m.trim()));}
});
test('selected brand and model are accepted',()=>assert.doesNotThrow(()=>validateDriverRentVehicle(vehicle)));
test('other vehicles are accepted',()=>assert.doesNotThrow(()=>validateDriverRentVehicle({...vehicle,brand:'Other manufacturer',model:'Vintage model'})));
test('invalid categories, empty names and non-string values fail',()=>{
 for(const v of [null,{...vehicle,category:'SEDAN'},{...vehicle,brand:' '},{...vehicle,model:{}},{...vehicle,model:'a'.repeat(91)},{...vehicle,brand:'Bad\nName'}])assert.throws(()=>validateDriverRentVehicle(v),{status:400});
});
