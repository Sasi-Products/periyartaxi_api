import test from 'node:test';
import assert from 'node:assert/strict';
import { registrationToastRequested, registrationToastEnabled, registrationAvailable, registrationOnlyUser, registrationCodeHash,
  registrationOtpUsable, newRegistrationUser, REGISTRATION_HASH_PREFIX } from '../src/services/registrationToastPolicy.js';
const env={NODE_ENV:'production',CUSTOMER_OTP_DELIVERY:'registration_toast',OTP_DEV_MODE:'false'};
test('production registration-only mode does not enable developer OTP',()=>{assert.equal(registrationToastEnabled(env),true);assert.equal(registrationToastEnabled({...env,OTP_DEV_MODE:'true'}),false);assert.equal(registrationToastEnabled({...env,OTP_DEV_MODE:undefined}),false)});
for(const mode of ['sms','manual','staging',undefined])test(`no registration toast in ${mode} mode`,()=>{assert.equal(registrationToastRequested({...env,CUSTOMER_OTP_DELIVERY:mode}),false);assert.equal(registrationToastEnabled({...env,CUSTOMER_OTP_DELIVERY:mode}),false)});
for(const role of ['CUSTOMER','DRIVER','ADMIN','SUPER_ADMIN'])test(`blocks existing ${role}, including inactive accounts`,()=>{for(const active of [false,true])assert.equal(registrationAvailable({id:1,role,active},null),false)});
test('allows only a new number; existing provisional identity cannot reopen',()=>{assert.equal(registrationAvailable(null,null),true);assert.equal(registrationAvailable(null,{id:1}),false)});
test('new account cannot own the supplied login mobile',()=>{assert.deepEqual(newRegistrationUser('+919876543210',' Test '),{name:'Test',mobile:null,unverifiedMobile:'+919876543210',role:'CUSTOMER',active:true})});
test('accept only registration hash namespace',()=>{assert.equal(registrationCodeHash(REGISTRATION_HASH_PREFIX+'hash'),'hash');for(const hash of ['manual:hash','staging:hash','$2a$10$hash',null])assert.equal(registrationCodeHash(hash),null)});
const now=1_000_000; const valid={codeHash:REGISTRATION_HASH_PREFIX+'hash',attempts:0,usedAt:null,expiresAt:new Date(now+1)};
test('registration code expires, is one-time, and has five attempts',()=>{assert.equal(registrationOtpUsable(valid,now),true);for(const record of [{...valid,attempts:5},{...valid,attempts:-1},{...valid,usedAt:new Date(now)},{...valid,expiresAt:new Date(now)},{...valid,codeHash:'staging:hash'}])assert.equal(registrationOtpUsable(record,now),false)});

test('financial restrictions apply only to new unverified registration identities',()=>{assert.equal(registrationOnlyUser(newRegistrationUser('+919876543210','Test')),true);assert.equal(registrationOnlyUser({role:'CUSTOMER',mobile:'+919876543210'}),false);assert.equal(registrationOnlyUser({role:'CUSTOMER',mobile:null}),false);assert.equal(registrationOnlyUser({role:'DRIVER',unverifiedMobile:'+919876543210'}),false)});
