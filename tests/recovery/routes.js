// Run against the loopback test worker started by runtime.js.
import app from '../../src/index.js';
import assert from 'node:assert/strict';

export async function verifyRouteAuthentication(port) {
  const providerOrPublic = new Set(['/api/auth/login','/api/auth/otp/request','/api/auth/otp/verify','/api/auth/refresh','/api/telematics/ingest']);
  let count=0;
  for(const layer of app._router.stack.filter(item=>item.handle?.stack)) {
    const mount=layer.regexp.source.match(/api\\\/([a-z-]+)/)?.[1];
    assert.ok(mount,'Unknown API mount');
    for(const {route} of layer.handle.stack.filter(item=>item.route)) {
      const path='/api/'+mount+route.path.replace(/:\w+/g,'1');
      if(providerOrPublic.has(path)) continue;
      for(const method of Object.keys(route.methods)){
        const res=await fetch('http://127.0.0.1:'+port+path,{method:method.toUpperCase()});
        assert.equal(res.status,401,method+' '+path);
        assert.equal(typeof (await res.json()).error,'string');
        count++;
      }
    }
  }
  console.log('PASS anonymous access rejected for '+count+' registered method/path pairs');
}
