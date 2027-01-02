import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePaise,formatPaise,commissionSplit} from '../src/partner/money.js';
test('top-up conversion is exact without floating-point rounding',()=>{assert.equal(parsePaise('1000.01'),100001n);assert.equal(formatPaise(100001n),'1000.01');assert.equal(formatPaise(-1050n),'-10.50');});
test('reject invalid amount format',()=>{for(const value of ['-1','1.001','1e3','NaN','10000000'])assert.throws(()=>parsePaise(value));});
test('commission only charged to partner; remaining fees stay with driver',()=>{assert.deepEqual(commissionSplit(13500n,10000n),{partner:10000n,driver:3500n});assert.deepEqual(commissionSplit(10000n,10000n),{partner:10000n,driver:0n});assert.throws(()=>commissionSplit(100n,101n));});
test('wallet balance example',()=>assert.equal(formatPaise(parsePaise('1000')-parsePaise('75')-parsePaise('120')),'805.00'));
