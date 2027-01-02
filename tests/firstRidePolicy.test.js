import test from 'node:test';
import assert from 'node:assert/strict';
import {firstNAvailable} from '../src/services/firstRidePolicy.js';
test('first three bookings eligible, fourth excluded',()=>{
 for(const count of [0,1,2])assert.equal(firstNAvailable(3,count),true);
 for(const count of [3,4,100])assert.equal(firstNAvailable(3,count),false);
});
test('database COUNT strings are supported',()=>assert.equal(firstNAvailable(3,'2'),true));
test('invalid eligibility inputs fail closed',()=>{
 for(const n of [0,-1,101,2.5,NaN])assert.equal(firstNAvailable(n,0),false);
 for(const c of [-1,NaN,2.5,Infinity])assert.equal(firstNAvailable(3,c),false);
});
