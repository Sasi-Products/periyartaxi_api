import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalManualMobile, manualOtpAllowed, manualOtpEnabled, manualCustomerMatches, manualCodePrefix,
  manualHashForUser, generateManualOtp, manualOtpUsable } from '../src/services/manualCustomerOtpPolicy.js';
const env = { CUSTOMER_OTP_DELIVERY: 'manual', CUSTOMER_MANUAL_OTP_MOBILES: '9876543210, +919876543211' };
test('manual mode must be explicitly enabled', () => {
  assert.equal(manualOtpEnabled({}), false);
  assert.equal(manualOtpAllowed('9876543210', { ...env, CUSTOMER_OTP_DELIVERY: 'sms' }), false);
});
test('Indian mobile normalization and explicit allowlist', () => {
  for (const phone of ['9876543210','919876543210','+919876543210']) {
    assert.equal(canonicalManualMobile(phone), '+919876543210');
    assert.equal(manualOtpAllowed(phone, env), true);
  }
  for (const phone of ['9876543212','1234567890','+441234567890','', null]) assert.equal(manualOtpAllowed(phone, env), false);
  assert.equal(manualOtpAllowed('9876543210', {CUSTOMER_OTP_DELIVERY:'manual'}), false);
});
test('only active customers matching the phone are accepted', () => {
  const user = {id:1,active:true,role:'CUSTOMER',mobile:'9876543210'};
  assert.equal(manualCustomerMatches(user,'+919876543210'),true);
  for (const role of ['ADMIN','SUPER_ADMIN','DRIVER']) assert.equal(manualCustomerMatches({...user,role},'+919876543210'),false);
  assert.equal(manualCustomerMatches({...user,active:false},'+919876543210'),false);
  assert.equal(manualCustomerMatches(user,'+919876543211'),false);
  assert.equal(manualCustomerMatches(null,'+919876543210'),false);
});
test('manual hash is bound to a customer and distinct from SMS', () => {
  const stored = manualCodePrefix(1)+'bcrypt-hash';
  assert.equal(manualHashForUser(stored,1),'bcrypt-hash');
  assert.equal(manualHashForUser(stored,2),null);
  assert.equal(manualHashForUser('bcrypt-hash',1),null);
});
test('random six digit code generation', () => {
  for(let i=0;i<100;i++) assert.match(generateManualOtp(),/^\d{6}$/);
});
test('used, expired or exhausted codes fail', () => {
  const now = Date.now();
  const valid = { attempts:0, usedAt:null, expiresAt:new Date(now+1000) };
  assert.equal(manualOtpUsable(valid,now),true);
  assert.equal(manualOtpUsable({...valid,attempts:4},now),true);
  assert.equal(manualOtpUsable({...valid,attempts:5},now),false);
  assert.equal(manualOtpUsable({...valid,usedAt:new Date(now)},now),false);
  assert.equal(manualOtpUsable({...valid,expiresAt:new Date(now)},now),false);
  assert.equal(manualOtpUsable(null,now),false);
});
