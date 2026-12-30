import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('migration is additive and does not rewrite existing production rows',()=>{
 const sql=readFileSync(new URL('../sql/phase1/001_business_model.sql',import.meta.url),'utf8');
 assert.doesNotMatch(sql,/\b(DROP|TRUNCATE|RENAME)\s+(TABLE|DATABASE)\b/i);
 for(const table of ['users','driver_profiles','vehicles','assignments','rides','pricing_rules','payroll'])assert.doesNotMatch(sql,new RegExp('(?:UPDATE|DELETE FROM|INSERT INTO)\\s+`?'+table+'`?\\b','i'));
 assert.match(sql,/DEFAULT 'REVIEW_REQUIRED'/);assert.match(sql,/configuration history is append-only/);
});
test('safe rollback retains financial and classification history',()=>{
 const sql=readFileSync(new URL('../sql/phase1/rollback.sql',import.meta.url),'utf8');
 assert.doesNotMatch(sql,/^\s*(DROP|DELETE|UPDATE|TRUNCATE)/im);
});
