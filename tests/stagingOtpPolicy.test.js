import test from 'node:test';
import assert from 'node:assert/strict';
import { stagingConfigValid, stagingOtpEnabled, stagingOtpRequested, activateStagingOtp } from '../src/services/stagingOtpPolicy.js';
const good = { NODE_ENV:'development', CUSTOMER_OTP_DELIVERY:'staging', OTP_DEV_MODE:'true',
 DB_NAME:'periyar_taxi_otp_test', DB_USER:'periyar_taxi_otp_test', DB_HOST:'127.0.0.1', DB_PASSWORD:'test-only', JWT_SECRET:'test-'+'a'.repeat(64), PORT:'8082' };
test('valid private configuration does not itself enable OTP disclosure',()=>{
 assert.equal(stagingConfigValid(good),true); assert.equal(stagingOtpEnabled(good),false); assert.equal(stagingOtpRequested(good),true);
});
for (const [name, change] of Object.entries({ production:{NODE_ENV:'production'}, productionDb:{DB_NAME:'periyar_taxi'}, productionUser:{DB_USER:'periyar_taxi_admin'}, remoteDb:{DB_HOST:'example.com'}, defaultJwt:{JWT_SECRET:'a'.repeat(64)}, noPassword:{DB_PASSWORD:''}, wrongPort:{PORT:'8081'}, manual:{CUSTOMER_OTP_DELIVERY:'manual'}, sms:{MSG91_AUTH_KEY:'configured'}, payment:{RAZORPAY_KEY_SECRET:'configured'}, push:{FIREBASE_SERVICE_ACCOUNT_PATH:'/private/key.json'}, disabled:{OTP_DEV_MODE:'false'} })) {
 test(`refuses ${name}`,()=>assert.equal(stagingConfigValid({...good,...change}),false));
}
test('activation requires valid process configuration and remains fail closed',()=>{
 const original={...process.env};
 try {
  Object.assign(process.env,good,{NODE_ENV:'production'});
  assert.throws(()=>activateStagingOtp());
  Object.assign(process.env,good);
  for(const key of ['MSG91_AUTH_KEY','MSG91_FLOW_ID','MSG91_SENDER_ID','RAZORPAY_KEY_ID','RAZORPAY_KEY_SECRET','RAZORPAY_WEBHOOK_SECRET','FIREBASE_SERVICE_ACCOUNT_PATH']) delete process.env[key];
  activateStagingOtp();
  assert.equal(stagingOtpEnabled(),true);
  process.env.DB_NAME='periyar_taxi';
  assert.equal(stagingOtpEnabled(),false);
 } finally { for(const key of Object.keys(process.env)) if(!(key in original)) delete process.env[key]; Object.assign(process.env,original); }
});
