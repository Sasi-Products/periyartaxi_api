import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editDetails, archive, verify } from '../src/controllers/driversController.js';
import { sequelize, User, DriverProfile, Ride, RideDriver, DriverShift, Assignment, AuditLog } from '../src/models/index.js';

function fixture(t, { busy=false, branchId=1, status='REJECTED', documents={photo:'p',license:'l',aadhaar:'a',signedAgreement:'s'} }={}) {
  const trx={LOCK:{UPDATE:'UPDATE'}};
  const events=[];
  const record=values=>({...values, async update(patch,opts){assert.equal(opts.transaction,trx);Object.assign(this,patch);}, toJSON(){const {update,toJSON,...data}=this;return data;}});
  const user=record({id:7,role:'DRIVER',branchId,active:true,tokenVersion:2,name:'Test Driver',mobile:'+919000000001',username:'test.driver',passwordHash:'not-returned'});
  const profile=record({id:8,userId:7,verification:status,licenseNumber:'TEST-LICENCE',licenseExpiry:'2099-01-01',aadhaarLast4:'1234',documents,joinedOn:'2025-01-01',backgroundCheckStatus:'CLEARED',adminEnabled:true,available:true,salaryRate:1000});
  t.mock.method(sequelize,'transaction',async work=>work(trx));
  t.mock.method(User,'findByPk',async(id,opts)=>{assert.equal(id,7);assert.equal(opts.lock,'UPDATE');return user;});
  t.mock.method(DriverProfile,'findOne',async()=>profile);
  t.mock.method(RideDriver,'findAll',async()=>[]);
  t.mock.method(Ride,'count',async()=>busy?1:0);
  t.mock.method(DriverShift,'update',async()=>{events.push('shift');});
  t.mock.method(Assignment,'update',async()=>{events.push('assignment');});
  t.mock.method(AuditLog,'create',async data=>{events.push(data.action);});
  const req={params:{id:'7'},body:{},user:{id:1,role:'SUPER_ADMIN'},ip:'127.0.0.1'};
  const call=(handler,body={},actor=req.user)=>new Promise((resolve,reject)=>handler({...req,body,user:actor},{json:resolve},reject));
  return {user,profile,events,call};
}

test('rejected driver can be approved without bypassing verification',async t=>{
  const f=fixture(t);await f.call(verify,{approved:true,note:'Reviewed'});assert.equal(f.profile.verification,'APPROVED');assert.equal(f.profile.available,false);assert.ok(f.events.includes('DRIVER_VERIFICATION'));
});
test('missing identity documents still prevent approval',async t=>{
  const f=fixture(t,{documents:{}});await assert.rejects(f.call(verify,{approved:true}),{status:422});assert.equal(f.profile.verification,'REJECTED');
});
test('ordinary salary edits retain existing approval and never return password hashes',async t=>{
  const f=fixture(t,{status:'APPROVED'});const result=await f.call(editDetails,{salaryRate:'2200'});assert.equal(f.profile.salaryRate,2200);assert.equal(f.profile.verification,'APPROVED');assert.equal(result.user.passwordHash,undefined);
});
test('licence edit requires a fresh document review',async t=>{
  const f=fixture(t,{status:'APPROVED'});await f.call(editDetails,{licenseNumber:'UPDATED-LICENCE'});assert.equal(f.profile.verification,'NOT_SUBMITTED');assert.equal(f.profile.available,false);
});
test('archive disables access and duty while preserving records',async t=>{
  const f=fixture(t);await f.call(archive);assert.equal(f.user.active,false);assert.equal(f.user.tokenVersion,3);assert.equal(f.profile.adminEnabled,false);assert.equal(f.profile.available,false);assert.deepEqual(f.events,['shift','assignment','DRIVER_ARCHIVED']);
});
test('unfinished rides and cross-branch access prevent archive',async t=>{
  const f=fixture(t,{busy:true});await assert.rejects(f.call(archive),{status:409});await assert.rejects(f.call(archive,{}, {id:3,role:'ADMIN',branchId:2,permissions:['drivers.manage']}),{status:403});assert.equal(f.user.active,true);assert.equal(f.events.length,0);
});

test('the assigned verification permission works without edit or archive permission',async t=>{
  const driver=fixture(t);
  const verifier={id:3,role:'ADMIN',branchId:1,permissions:['drivers.verify']};
  await assert.rejects(driver.call(archive,{},verifier),{status:403});
  await driver.call(verify,{approved:true},verifier);
  assert.equal(driver.profile.verification,'APPROVED');
});
