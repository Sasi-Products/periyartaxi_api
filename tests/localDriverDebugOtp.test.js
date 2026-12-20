import test from 'node:test';
import assert from 'node:assert/strict';
import { activateLocalDriverDebug, localDriverDebugActive, isLocalDriverDebugRequest, issueLocalDriverOtp, consumeLocalDriverOtp } from '../src/services/localDriverDebugOtp.js';

test('debug OTP is private, expiring and single-use', () => {
 const secret='a'.repeat(64);
 const request=(key,remote='127.0.0.1',local='127.0.0.1')=>({
  headers:key===undefined?{}:{'x-periyar-driver-debug-key':key},
  socket:{remoteAddress:remote,localAddress:local}
 });
 process.env.NODE_ENV='production'; process.env.DB_HOST='127.0.0.1';
 assert.throws(()=>activateLocalDriverDebug(secret));
 assert.equal(isLocalDriverDebugRequest(request()),false);
 assert.throws(()=>isLocalDriverDebugRequest(request(secret)),{status:403});
 process.env.NODE_ENV='development'; process.env.DB_HOST='example.invalid';
 assert.throws(()=>activateLocalDriverDebug(secret));
 process.env.DB_HOST='127.0.0.1'; process.env.DB_NAME='periyar_taxi_updated';
 activateLocalDriverDebug(secret);
 assert.equal(localDriverDebugActive(),true);
 assert.throws(()=>isLocalDriverDebugRequest(request()),{status:403});
 assert.throws(()=>isLocalDriverDebugRequest(request('b'.repeat(64))),{status:403});
 assert.throws(()=>isLocalDriverDebugRequest(request(secret,'192.0.2.1')),{status:403});
 assert.throws(()=>isLocalDriverDebugRequest(request(secret,'127.0.0.1','192.0.2.1')),{status:403});
 assert.equal(isLocalDriverDebugRequest(request(secret)),true);
 const now=Date.now();
 const m='9000000001';
 const code=issueLocalDriverOtp(m,42,now);
 assert.match(code,/^\d{6}$/);
 assert.throws(()=>issueLocalDriverOtp(m,42,now+1),{status:429});
 assert.equal(consumeLocalDriverOtp(m,code,now+1),'42');
 assert.equal(consumeLocalDriverOtp(m,code,now+2),null);
 const second=issueLocalDriverOtp(m,42,now+60_000);
 assert.equal(consumeLocalDriverOtp(m,second,now+360_000),null);
 const third=issueLocalDriverOtp('9000000002',43,now+360_000);
 for(let i=0;i<5;i++)assert.equal(consumeLocalDriverOtp('9000000002','000000',now+360_001),null);
 assert.equal(consumeLocalDriverOtp('9000000002',third,now+360_002),null);
 process.env.NODE_ENV='production';
 assert.throws(()=>isLocalDriverDebugRequest(request(secret)),{status:403});
 assert.equal(consumeLocalDriverOtp(m,code),null);
});
