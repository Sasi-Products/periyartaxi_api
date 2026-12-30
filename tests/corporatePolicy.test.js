import test from 'node:test';
import assert from 'node:assert/strict';
import {profiles,validDate,dateRange,corporatePermissions} from '../src/corporate/policy.js';
test('valid calendar dates including leap years',()=>{assert.equal(validDate('2024-02-29'),true);assert.equal(validDate('2026-02-30'),false);assert.equal(validDate('2026-13-01'),false);assert.equal(validDate('2026-1-01'),false)});
test('inclusive date range and invalid ranges',()=>{assert.equal(dateRange('2026-12-30','2026-12-31').next,'2027-01-01');assert.throws(()=>dateRange('2026-12-31','2026-12-30'));assert.throws(()=>dateRange('2025-01-01','2026-12-30'))});
test('role templates do not grant staff administration',()=>{for(const p of Object.values(profiles))assert.ok(!p.includes('users.manage'));assert.equal(Object.keys(profiles).length,8)});
test('read-only roles have no mutation permissions and accountant independent approvals',()=>{assert.ok(profiles['Read-only Management'].includes('management.readonly'));assert.ok(profiles['Read-only Management'].every(p=>p.endsWith('.view')||p==='management.readonly'));assert.ok(profiles.Accountant.includes('operations.approve'));assert.ok(!profiles.Accountant.includes('operations.submit'));assert.ok(corporatePermissions.includes('corporate.billing'))});
