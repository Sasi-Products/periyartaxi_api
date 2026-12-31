import test from 'node:test';
import assert from 'node:assert/strict';
import { authorized, validateConfig } from '../src/services/authorizedOtpPolicy.js';
const token='a'.repeat(64);
const env={OTP_AUTHORIZED_TEST_MODE:'true',OTP_DEV_MODE:'false',OTP_TEST_ACCESS_TOKEN:token,OTP_TEST_CUSTOMER_MOBILES:'9000000001',OTP_TEST_DRIVER_MOBILES:'9000000002'};
test('authorized designated customer and driver',()=>{assert.equal(authorized(env,token,'CUSTOMER','9000000001'),true);assert.equal(authorized(env,token,'DRIVER','9000000002'),true);});
test('reject missing/wrong token, other accounts, admin and disabled mode',()=>{for(const [t,r,m] of [[undefined,'CUSTOMER','9000000001'],['b'.repeat(64),'CUSTOMER','9000000001'],[token,'CUSTOMER','9000000002'],[token,'ADMIN','9000000001']])assert.equal(authorized(env,t,r,m),false);assert.equal(authorized({},token,'CUSTOMER','9000000001'),false);});
test('configuration fails closed',()=>{assert.doesNotThrow(()=>validateConfig(env));assert.throws(()=>validateConfig({...env,OTP_DEV_MODE:'true'}));assert.throws(()=>validateConfig({...env,OTP_TEST_ACCESS_TOKEN:''}));});
