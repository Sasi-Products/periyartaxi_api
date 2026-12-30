import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardRange,dashboardScope,overview,live } from '../src/controllers/workspaceDashboard.js';
import {sequelize} from '../src/models/index.js';
test('inclusive period and equal preceding period',()=>{
 assert.deepEqual(dashboardRange({from:'2026-12-01',to:'2026-12-30'}),{from:'2026-12-01',to:'2026-12-30',next:'2026-12-31',days:30,previousFrom:'2026-11-01',previousTo:'2026-12-01'});
 assert.throws(()=>dashboardRange({from:'2026-02-30',to:'2026-03-01'}));
 assert.throws(()=>dashboardRange({from:'2024-01-01',to:'2026-12-30'}));
});
test('branch scope cannot be bypassed by ordinary administrator',()=>{
 assert.equal(dashboardScope({role:'ADMIN',branchId:3},4),3);
 assert.equal(dashboardScope({role:'SUPER_ADMIN'},4),4);
 assert.equal(dashboardScope({role:'SUPER_ADMIN'},''),null);
 assert.throws(()=>dashboardScope({role:'ADMIN'},4),{status:403});
});
const response=()=>({set(){},json(data){this.body=data}});
test('overview is read-only, branch-scoped and protects address and passenger details',async()=>{
 const orig=sequelize.query;const calls=[];
 sequelize.query=async(sql,options)=>{calls.push([sql,options.replacements]);return sql.includes('AS activeTrips')?[{activeTrips:2}]:sql.includes('AS engagedDrivers')?[{bookings:'4',grossFare:'100'}]:[]};
 try{
  const res=response();await overview({user:{role:'ADMIN',branchId:8,permissions:['dashboard.view']},query:{from:'2026-12-01',to:'2026-12-02',branchId:7}},res,e=>{throw e});
  assert.equal(res.body.current.bookings,4);assert.equal(res.body.activeTrips,2);assert.deepEqual(res.body.recent,[]);assert.deepEqual(res.body.drivers,[]);assert.deepEqual(res.body.pickups,[]);
  assert.ok(calls.every(([sql,p])=>sql.startsWith('SELECT')&&sql.includes('branch_id = :branch')&&p.branch===8));
  assert.equal(calls[1][1].from,'2026-11-29');
 }finally{sequelize.query=orig}
});
test('live marker lookup filters invalid locations and disabled drivers',async()=>{
 const orig=sequelize.query;
 sequelize.query=async(sql,opt)=>{assert.match(sql,/admin_enabled=1/);assert.match(sql,/expires_at > :now/);assert.equal(opt.replacements.branch,3);return [{lat:11,lng:77},{lat:99,lng:77}]};
 try{const res=response();await live({user:{role:'ADMIN',branchId:3},query:{}},res,e=>{throw e});assert.equal(res.body.markers.length,1)}finally{sequelize.query=orig}
});

test('named SQL replacements have whitespace before each placeholder',async()=>{
 const orig=sequelize.query; const calls=[];
 sequelize.query=async(sql,options)=>{calls.push(sql);for(const m of sql.matchAll(/:([a-zA-Z]+)\b/g)){assert.match(sql[m.index-1],/\s/);assert.ok(Object.hasOwn(options.replacements,m[1]));}return [];};
 try{await overview({user:{role:'SUPER_ADMIN'},query:{from:'2026-12-01',to:'2026-12-02',branchId:3}},response(),e=>{throw e});await live({user:{role:'SUPER_ADMIN'},query:{branchId:3}},response(),e=>{throw e});assert.ok(calls.some(sql=>sql.includes('pickup_address')));assert.ok(calls.some(sql=>sql.includes('expires_at > :now')));}finally{sequelize.query=orig;}
});
