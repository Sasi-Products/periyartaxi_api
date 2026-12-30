import test from 'node:test';
import assert from 'node:assert/strict';
import {blockedOfferDrivers} from '../src/services/dispatchOfferPolicy.js';
const now=200000;
const offer=(id,driverId,status,expiresAt)=>({id,driverId,status,expiresAt:new Date(expiresAt)});
test('pending offers remain unique while new drivers may receive the booking',()=>{
 assert.deepEqual([...blockedOfferDrivers([offer(1,26,'PENDING',now+1000)],now)],[26]);
});
test('expired offers can retry after the automatic cooldown',()=>{
 assert.equal(blockedOfferDrivers([offer(1,26,'EXPIRED',now-59000)],now).has(26),true);
 assert.equal(blockedOfferDrivers([offer(1,26,'EXPIRED',now-60001)],now).has(26),false);
});
test('explicit retry skips cooldown but not live offers or accepted drivers',()=>{
 const rows=[offer(1,1,'EXPIRED',now-1),offer(2,2,'PENDING',now+1),offer(3,3,'ACCEPTED',now-1)];
 assert.deepEqual([...blockedOfferDrivers(rows,now,true)].sort(),[2,3]);
});
test('automatic dispatch respects declines, newer requests supersede old declines',()=>{
 assert.equal(blockedOfferDrivers([offer(1,26,'REJECTED',now-90000)],now).has(26),true);
 assert.equal(blockedOfferDrivers([offer(1,26,'REJECTED',now-90000),offer(2,26,'EXPIRED',now-61000)],now).has(26),false);
});
