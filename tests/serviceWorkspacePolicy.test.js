import test from 'node:test';
import assert from 'node:assert/strict';
import {date,choice,integer,summarizeServices} from '../src/services/serviceWorkspacePolicy.js';
test('calendar validation rejects invalid dates and accepts leap day',()=>{
 assert.equal(date('2028-02-29'),'2028-02-29');
 assert.throws(()=>date('2027-02-29'),/Invalid date/);
 assert.throws(()=>date('2026-13-01'),/Invalid date/);
});
test('enumerated values and pagination reject invalid inputs',()=>{
 assert.equal(choice('LOCAL',['LOCAL'],'service'),'LOCAL');
 assert.throws(()=>choice('UNKNOWN',['LOCAL'],'service'),/Invalid/);
 for(const v of [0,101,1.5,'bad'])assert.throws(()=>integer(v,25,100),/Invalid pagination/);
});
test('counts are complete, legacy types grouped, fare counted only for completed',()=>{
 const result=summarizeServices([{service:'LOCAL',status:'COMPLETED',count:'2',fare:'150.50'},{service:'LOCAL',status:'NO_DRIVER',count:'3',fare:'80'},{service:'VALET',status:'CANCELLED',count:'1',fare:'60'},{service:'LEGACY',status:'REQUESTED',count:'4',fare:null}]);
 const local=result.find(r=>r.service==='LOCAL');
 assert.deepEqual(local,{service:'LOCAL',total:5,completed:2,active:3,cancelled:0,needsDriver:3,grossFare:150.5});
 assert.equal(result.find(r=>r.service==='OTHER').active,4);
 assert.equal(result.find(r=>r.service==='VALET').grossFare,0);
 assert.equal(result.find(r=>r.service==='OUTSTATION').total,0);
});
