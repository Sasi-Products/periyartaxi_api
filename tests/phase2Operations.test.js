import test from 'node:test';
import assert from 'node:assert/strict';
import {queueFilters,PAYMENT_TABS,assertNoOverlap,validateInterval,paymentTotals} from '../src/phase2/operationsPolicy.js';
import {overtimeTotal} from '../src/phase1/workPolicy.js';
test('payment queues do not equate OCR or driver reports with verified bank credit',()=>{
 assert.deepEqual(PAYMENT_TABS.VERIFIED_PAID,['VERIFIED_PAID']);
 assert(!PAYMENT_TABS.OCR_PASSED.includes('VERIFIED_PAID'));
 assert(PAYMENT_TABS.PENDING_AUDIT.includes('DRIVER_CONFIRMED'));
});
test('queue filters bound pagination and reject unknown status / destination',()=>{
 assert.equal(queueFilters({}).pageSize,25);
 for(const q of [{page:0},{pageSize:101},{status:'PAID'},{tab:'FAKE'},{recipientType:'OWNER'},{driverId:'1 OR 1=1'},{from:'tomorrow'}])assert.throws(()=>queueFilters(q));
 assert.throws(()=>queueFilters({from:'2026-12-26T10:00:00Z',to:'2026-12-26T09:00:00Z'}));
});
const shift={id:1,checkInAt:'2026-12-25T20:00:00Z',checkOutAt:'2026-12-26T04:00:00Z'};
test('attendance rejects overnight overlap and accepts adjacent shifts',()=>{
 assert.throws(()=>assertNoOverlap({checkInAt:'2026-12-26T03:00:00Z',checkOutAt:'2026-12-26T08:00:00Z'},[shift]),{status:409});
 assert.doesNotThrow(()=>assertNoOverlap({checkInAt:shift.checkOutAt,checkOutAt:'2026-12-26T08:00:00Z'},[shift]));
 assert.doesNotThrow(()=>assertNoOverlap(shift,[shift],1));
});
test('open shifts and orphan clock-outs cannot bypass correction validation',()=>{
 assert.throws(()=>validateInterval(null,shift.checkOutAt));
 assert.throws(()=>assertNoOverlap(shift,[{id:2,checkInAt:'2026-12-25T19:00:00Z',checkOutAt:null}]));
});
test('45 minute historical overtime at 55 per hour is exactly 41.25',()=>{
 assert.deepEqual(overtimeTotal([{approvalStatus:'APPROVED',checkInAt:'2026-12-25T20:00:00Z',checkOutAt:'2026-12-26T04:45:00Z',approvedBreakMinutes:0,scheduleSnapshot:{dailyMinutes:480,hourlyOvertime:'55.00'}}]),{minutes:45,amount:'41.25'});
});
test('collection totals separate bank credit, driver receipts, cash and customer wallet exactly',()=>{
 const row=(method,collectedBy,reconciled,gross,refundedPaise='0')=>({method,collectedBy,reconciled,gross,refundedPaise});
 const actual=paymentTotals([row('UPI',null,1,'100.01','1'),row('UPI',null,0,'20.00'),row('UPI',7,1,'70.01'),row('CASH',null,0,'10.00'),row('WALLET',null,1,'5.00')]);
 assert.deepEqual(actual,{companyBank:'100.00',driverCollected:'70.01',companyCash:'10.00',customerWallet:'5.00',unreconciled:'20.00',unclassified:'0.00'});
 assert.throws(()=>paymentTotals([row('UPI',null,1,'1','101')]));
});

import {sameEvidenceRetry} from '../src/phase2/operationsPolicy.js';
test('identical upload retry returns prior evidence only for the same attempt and UTR',()=>{
 const e={attemptId:'first',sha256:'hash',utr:'123456789012'};
 assert(sameEvidenceRetry(e,e));
 for(const x of [{...e,attemptId:'second'},{...e,sha256:'changed'},{...e,utr:'123456789013'}])assert.equal(sameEvidenceRetry(e,x),false);
});
test('string zero reconciliation flag is never counted as bank verified',()=>{
 assert.equal(paymentTotals([{method:'UPI',collectedBy:null,reconciled:'0',gross:'1.00',refundedPaise:'0'}]).unreconciled,'1.00');
});
