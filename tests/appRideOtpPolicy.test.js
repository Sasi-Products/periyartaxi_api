import test from 'node:test';
import assert from 'node:assert/strict';
import {appCode,usesAppCode} from '../src/services/appRideOtpPolicy.js';
test('customer app OTP is stable across requests and stages independently',()=>{
 const t=new Date('2026-12-30T00:00:00Z'),secret='unit-test-secret';
 const code=appCode(100,'START',t,secret);
 assert.match(code,/^[0-9]{6}$/);
 assert.equal(code,appCode(100,'START',t.toISOString(),secret));
 assert.notEqual(code,appCode(100,'END',t,secret));
 assert.notEqual(code,appCode(101,'START',t,secret));
});
test('guest and no-phone rides retain their verification policy',()=>{
 const ride={customerId:1,bookingSource:'CUSTOMER_MOBILE_APP',metadata:{}};
 assert.equal(usesAppCode(ride),true);
 assert.equal(usesAppCode({...ride,metadata:{bookedForOthers:true}}),false);
 assert.equal(usesAppCode({...ride,metadata:{passengerNoPhone:true}}),false);
 assert.equal(usesAppCode({...ride,bookingSource:'ADMIN_CRM'}),false);
 const crm={...ride,bookingSource:'ADMIN_CRM',guestMobile:'9876543210'};
 assert.equal(usesAppCode(crm,{id:1,mobile:'+919876543210'}),true);
 assert.equal(usesAppCode(crm,{id:1,mobile:'9876500000'}),false);
 assert.equal(usesAppCode(crm,{id:2,mobile:'9876543210'}),false);
 assert.equal(usesAppCode({...crm,metadata:{bookedForOthers:true}},{id:1,mobile:'9876543210'}),false);
});
