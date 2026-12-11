import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assertNewRazorpayOrdersEnabled} from '../src/controllers/paymentsController.js';

test('new Razorpay charges require an approved production key or a non-production test key', () => {
  assert.throws(() => assertNewRazorpayOrdersEnabled({}));
  assert.throws(() => assertNewRazorpayOrdersEnabled({NODE_ENV:'test',RAZORPAY_KEY_ID:'rzp_live_fixture',RAZORPAY_LIVE_APPROVED:'true'}));
  assert.throws(() => assertNewRazorpayOrdersEnabled({NODE_ENV:'production',RAZORPAY_KEY_ID:'rzp_live_fixture'}));
  assert.throws(() => assertNewRazorpayOrdersEnabled({NODE_ENV:'production',RAZORPAY_KEY_ID:'rzp_test_fixture',RAZORPAY_LIVE_APPROVED:'true'}));
  assert.doesNotThrow(() => assertNewRazorpayOrdersEnabled({NODE_ENV:'test',RAZORPAY_KEY_ID:'rzp_test_fixture'}));
  assert.doesNotThrow(() => assertNewRazorpayOrdersEnabled({NODE_ENV:'production',RAZORPAY_KEY_ID:'rzp_live_fixture',RAZORPAY_LIVE_APPROVED:'true'}));
});
