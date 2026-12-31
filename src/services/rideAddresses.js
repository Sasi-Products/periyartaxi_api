import {validPoint} from '../utils/geo.js';
const pending=new Map();
const missing=v=>!String(v??'').trim()||/^(pickup|destination|dropoff|drop|stop) pin$/i.test(String(v).trim());
export async function resolveAddress(value,point,label){
 if(!missing(value))return String(value).trim();
 const fallback=`${label} address unavailable`;
 if(typeof point==='string'){try{point=JSON.parse(point)}catch{return fallback}}
 if(!validPoint(point)||!process.env.GOOGLE_MAPS_SERVER_KEY)return fallback;
 const key=`${Number(point.lat)},${Number(point.lng)}`;
 if(pending.has(key))return (await pending.get(key))||fallback;
 if(pending.size>=32)return fallback;
 const task=(async()=>{try{
 const url=new URL('https://maps.googleapis.com/maps/api/geocode/json');
 url.searchParams.set('latlng',key);url.searchParams.set('language','en');url.searchParams.set('key',process.env.GOOGLE_MAPS_SERVER_KEY);
 const res=await fetch(url,{signal:AbortSignal.timeout(4500)});if(!res.ok)return null;
 const data=await res.json();return data.status==='OK'?data.results?.[0]?.formatted_address||null:null;
 }catch{return null}})();pending.set(key,task);
 try{return (await task)||fallback}finally{pending.delete(key)}
}
export async function displayAddresses(ride){
 const [pickupAddress,dropoffAddress]=await Promise.all([resolveAddress(ride.pickupAddress,ride.pickup,'Pickup'),ride.dropoff?resolveAddress(ride.dropoffAddress,ride.dropoff,'Drop'):Promise.resolve(ride.dropoffAddress)]);
 return {...ride,pickupAddress,dropoffAddress};
}
