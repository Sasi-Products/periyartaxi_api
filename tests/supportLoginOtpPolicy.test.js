import test from 'node:test';
import assert from 'node:assert/strict';
import {supportLoginEnabled,supportAccountPrefix,supportOtpHash} from '../src/services/supportLoginOtpPolicy.js';
const user={id:42,role:'CUSTOMER',active:true,tokenVersion:2};
const rec={codeHash:'support-login:42:2:hash',attempts:0,expiresAt:new Date(10000),usedAt:null};
test('only explicit registration mode enables support',()=>{assert.equal(supportLoginEnabled({CUSTOMER_OTP_DELIVERY:'registration_toast',OTP_DEV_MODE:'false',CUSTOMER_SUPPORT_OTP_ENABLED:'true'}),true);assert.equal(supportLoginEnabled({CUSTOMER_OTP_DELIVERY:'sms',OTP_DEV_MODE:'false',CUSTOMER_SUPPORT_OTP_ENABLED:'true'}),false)});
test('active customer and account/version binding',()=>{assert.equal(supportAccountPrefix(user),'support-login:42:2:');assert.equal(supportOtpHash(rec,user,0),'hash');for(const changed of [{id:43},{tokenVersion:3},{active:false},{role:'ADMIN'}]) assert.equal(supportOtpHash(rec,{...user,...changed},0),null)});
test('expired used exhausted and registration codes rejected',()=>{for(const changed of [{expiresAt:new Date(0)},{usedAt:new Date()},{attempts:5},{codeHash:'signup-toast:hash'},{codeHash:'hash'}]) assert.equal(supportOtpHash({...rec,...changed},user,0),null)});

test('support issuance is disabled by default',()=>assert.equal(supportLoginEnabled({CUSTOMER_OTP_DELIVERY:'registration_toast',OTP_DEV_MODE:'false'}),false));
