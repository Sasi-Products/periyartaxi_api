import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeServiceRequirements as n} from '../src/services/serviceRequirements.js';
test('legacy booking without requirements remains compatible',()=>assert.equal(n('VALET'),null));
test('valet validates mandatory fields and converts numbers',()=>assert.deepEqual(n('VALET',{eventName:' Wedding ',eventType:'WEDDING',expectedVehicles:'120',parkingType:'ON_SITE',unknown:'ignored'}),{eventName:'Wedding',eventType:'WEDDING',expectedVehicles:120,parkingType:'ON_SITE'}));
test('valet rejects negative capacity and missing event type',()=>{assert.throws(()=>n('VALET',{eventName:'Wedding'}));assert.throws(()=>n('VALET',{eventName:'Wedding',eventType:'WEDDING',expectedVehicles:-5,parkingType:'MIXED'}))});
test('rental validates return plan and scope',()=>{assert.equal(n('DRIVER_RENT',{purpose:'BUSINESS',journeyArea:'OUTSTATION',returnArrangement:'DISCUSS'}).purpose,'BUSINESS');assert.throws(()=>n('DRIVER_RENT',{purpose:'BUSINESS',journeyArea:'INVALID',returnArrangement:'DISCUSS'}))});
test('other services reject unrelated briefs',()=>assert.throws(()=>n('LOCAL',{})));
