// Controller/model integration with database adapters stubbed in tests only.
// These checks do not claim MySQL DDL or live database integration.
import test from 'node:test';
import assert from 'node:assert/strict';
import db from '../src/config/dbConfig.js';
import {Ride,DriverProfile,Vehicle,BusinessFinancialSettingsVersion as Version,AuditLog,AttachedVehicleOwner as Owner} from '../src/models/index.js';
import routes from '../src/business/routes.js';
const route=(path,method)=>routes.stack.find(l=>l.route?.path===path&&l.route.methods[method]).route.stack.map(l=>l.handle);
async function call(path,method,user,body={}){
 const req={user,body,query:{},params:{},ip:'127.0.0.1'};let output,status=200;
 const res={json(v){output=v;return res;},status(v){status=v;return res;},set(){return res;}};
 await new Promise((resolve,reject)=>{const handlers=route(path,method);let i=0;const next=e=>{if(e)return reject(e);if(i>=handlers.length)return resolve();try{Promise.resolve(handlers[i++](req,res,next)).then(()=>{if(output!==undefined)resolve();},reject)}catch(error){reject(error)}};next();});return {status,output};
}
test('settings API denies Admin, customer and driver',async()=>{for(const role of ['ADMIN','CUSTOMER','DRIVER'])await assert.rejects(call('/settings','post',{id:2,role}),{status:403})});
test('settings update writes version and mandatory audit in one transaction',async t=>{
 const tx={LOCK:{UPDATE:'UPDATE'}};t.mock.method(db,'transaction',async f=>f(tx));t.mock.method(db,'query',async (_q,o)=>{assert.equal(o.transaction,tx);return [[]]});
 t.mock.method(Version,'findOne',async()=>({id:7,config:{attachedCommissionPct:'10.00'},effectiveAt:new Date('2020-01-01Z')}));
 const create=t.mock.method(Version,'create',async(v,o)=>{assert.equal(o.transaction,tx);assert.equal(v.previousVersionId,7);return {id:8,...v}});
 const audit=t.mock.method(AuditLog,'create',async(v,o)=>{assert.equal(o.transaction,tx);assert.equal(v.before.attachedCommissionPct,'10.00');return v});
 const result=await call('/settings','post',{id:1,role:'SUPER_ADMIN'},{config:{actingCommissionPct:'12.00'},effectiveAt:new Date(Date.now()+60000).toISOString(),expectedVersionId:7,reason:'Authorised business change'});
 assert.equal(result.status,201);assert.equal(result.output.config.actingCommissionPct,'12.00');assert.equal(create.mock.callCount(),1);assert.equal(audit.mock.callCount(),1);
});
test('stale settings version rejects without persisting',async t=>{
 t.mock.method(db,'transaction',async f=>f({}));t.mock.method(db,'query',async()=>[[]]);t.mock.method(Version,'findOne',async()=>({id:5}));const create=t.mock.method(Version,'create',async()=>assert.fail('Must not create'));
 await assert.rejects(call('/settings','post',{id:1,role:'SUPER_ADMIN'},{config:{},effectiveAt:new Date(Date.now()+60000).toISOString(),expectedVersionId:4,reason:'Stale settings review'}),{status:409});assert.equal(create.mock.callCount(),0);
});
test('backdating rejected by API',async()=>await assert.rejects(call('/settings','post',{id:1,role:'SUPER_ADMIN'},{config:{},effectiveAt:'2020-01-01T00:00:00Z',reason:'Historical rewrite attempt'}),{status:400}));
test('owner creation writes scoped record and audit atomically',async t=>{
 const tx={};t.mock.method(db,'transaction',async f=>f(tx));t.mock.method(Owner,'create',async(v,o)=>{assert.equal(o.transaction,tx);return {id:4,...v,toJSON(){return {id:4,...v}}}});const audit=t.mock.method(AuditLog,'create',async(v,o)=>{assert.equal(o.transaction,tx);return v});
 const result=await call('/owners','post',{id:1,role:'SUPER_ADMIN'},{name:'Test Owner',mobile:'9999999999',branchId:1});assert.equal(result.status,201);assert.equal(audit.mock.callCount(),1);
});
test('fare finalization snapshots effective configuration exactly once',async t=>{
 t.mock.method(Version,'findOne',async()=>({id:9,config:{attachedCommissionPct:'15.00'}}));
 const r=Ride.build({id:2,businessModel:'COMPANY',bookingSource:'ADMIN_CRM',paymentRecipient:'COMPANY',finalFare:'100.00'},{isNewRecord:false});r.changed('assignedDriverId',false);r.changed('vehicleId',false);
 await Ride.runHooks('beforeSave',r,{});assert.equal(r.financialSnapshot.versionId,9);assert.equal(r.financialSnapshot.config.attachedCommissionPct,'15.00');
 const first=structuredClone(r.financialSnapshot);r._previousDataValues.financialSnapshot=structuredClone(first);r.changed('financialSnapshot',false);r.changed('financialSettingsVersionId',false);r.finalFare='120.00';
 await Ride.runHooks('beforeSave',r,{});assert.deepEqual(r.financialSnapshot,first);
 assert.equal('financialSnapshot' in r.toJSON(),false);
});
test('snapshot replacement rejected',async()=>{
 const r=Ride.build({id:2,financialSnapshot:{versionId:2}},{isNewRecord:false});r._previousDataValues.financialSnapshot={versionId:1};r.changed('assignedDriverId',false);r.changed('vehicleId',false);
 await assert.rejects(Ride.runHooks('beforeSave',r,{}),{status:409});
});
test('assignment hook classifies attached payment recipient and wallet responsibility',async t=>{
 t.mock.method(DriverProfile,'findOne',async()=>({businessModel:'ATTACHED',attachedOwnerId:3}));t.mock.method(Vehicle,'findByPk',async()=>({ownershipType:'ATTACHED',attachedOwnerId:3}));
 const r=Ride.build({id:1,service:'LOCAL',assignedDriverId:4,vehicleId:9,businessModel:'REVIEW_REQUIRED'},{isNewRecord:false});
 await Ride.runHooks('beforeSave',r,{});assert.equal(r.businessModel,'ATTACHED');assert.equal(r.paymentRecipient,'DRIVER');assert.equal(r.walletDeductionRequired,true);assert.equal(r.attachedOwnerId,3);
});
test('partial settings update preserves existing non-default values',async t=>{
 t.mock.method(db,'transaction',async f=>f({}));t.mock.method(db,'query',async()=>[[]]);t.mock.method(Version,'findOne',async()=>({id:2,config:{actingCommissionPct:'17.00',companyUpiName:'Preserved company name'},effectiveAt:new Date('2020-01-01Z')}));
 t.mock.method(Version,'create',async v=>({id:3,...v}));t.mock.method(AuditLog,'create',async v=>v);
 const {output}=await call('/settings','post',{id:1,role:'SUPER_ADMIN'},{config:{settlementDays:12},expectedVersionId:2,effectiveAt:new Date(Date.now()+60000).toISOString(),reason:'Update only settlement cycle'});
 assert.equal(output.config.actingCommissionPct,'17.00');assert.equal(output.config.companyUpiName,'Preserved company name');assert.equal(output.config.settlementDays,12);
});
