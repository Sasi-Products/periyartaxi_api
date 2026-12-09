import {fakeWalletProvider} from "./walletProvider.js";
import {fakeGooglePlaces} from "./places.js";

// Child process used only by the isolated HTTP integration test.
if (process.env.NODE_ENV !== 'test' || !/^pt_recovery_test(?:_[a-z0-9]+)?$/.test(process.env.DB_NAME||'') || !process.send) throw Error('Test runner required');
globalThis.fetch=async (url,options)=>{
  if(url.startsWith('https://api.razorpay.com/v1/'))return fakeWalletProvider(url,options);
  if (url==='https://control.msg91.com/api/v5/flow/') {
    const sms=JSON.parse(options.body);process.send({otp:sms.OTP,mobile:sms.mobiles});
    return Response.json({type:'success'});
  }
  if (url==='https://routes.googleapis.com/directions/v2:computeRoutes') {
    const {origin,destination,intermediates=[]}=JSON.parse(options.body);
    const points=[origin,...intermediates,destination].map(point=>point.location.latLng);
    const segments=[];let lat=0,lng=0;
    const encode=value=>{
      let n=value<0?~(value<<1):(value<<1),s='';
      while(n>=32){s+=String.fromCharCode(((n&31)|32)+63);n>>=5}
      return s+String.fromCharCode(n+63);
    };
    for(const {latitude,longitude} of points){
      const y=Math.round(latitude*1e5), x=Math.round(longitude*1e5);
      segments.push(encode(y-lat),encode(x-lng));lat=y;lng=x;
    }
    return Response.json({routes:[{distanceMeters:5000+intermediates.length*1000,duration:'900s',polyline:{encodedPolyline:segments.join('')}}]});
  }
  if (url.startsWith('https://places.googleapis.com/')) return fakeGooglePlaces(url,options);
  throw Error('Unexpected external dependency');
};
const {default:app}=await import('../../src/index.js');
const server=app.listen(0,'127.0.0.1',()=>process.send({port:server.address().port}));
