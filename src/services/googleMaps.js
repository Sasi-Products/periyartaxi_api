import { fail } from "../utils/http.js";
import { validPoint } from "../utils/geo.js";

function decodePolyline(encoded){
 if(typeof encoded!=='string'||!encoded.length)return [];
 let index=0,lat=0,lng=0;const points=[];
 function delta(){
  let value=0,shift=0;
  while(index<encoded.length&&shift<=30){const c=encoded.charCodeAt(index++)-63;
   if(c<0||c>63)throw Error('Malformed route');
   value+=(c&31)*2**shift;
   if(c<32)return value%2?-(Math.floor(value/2)+1):Math.floor(value/2);
   shift+=5;
  }
  throw Error('Truncated route');
 }
 try{while(index<encoded.length){lat+=delta();lng+=delta();const point={lat:lat/1e5,lng:lng/1e5};if(!validPoint(point))return [];points.push(point);}}catch{return [];}
 return points;
}
const waypoint=point=>({location:{latLng:{latitude:Number(point.lat),longitude:Number(point.lng)}}});
async function getRoute(pickup,dropoff,stops=[]){
 if(!validPoint(pickup)||!validPoint(dropoff))fail(400,'Valid pickup and dropoff coordinates required');
 if(!process.env.GOOGLE_MAPS_SERVER_KEY)fail(503,'Routing is not available.','ROUTING_UNAVAILABLE');
 const ac=new AbortController(),timeout=setTimeout(()=>ac.abort(),12000);
 let data;try{
 const response=await fetch('https://routes.googleapis.com/directions/v2:computeRoutes',{
  method:'POST',signal:ac.signal,
  headers:{'Content-Type':'application/json','X-Goog-Api-Key':process.env.GOOGLE_MAPS_SERVER_KEY,'X-Goog-FieldMask':'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline'},
  body:JSON.stringify({origin:waypoint(pickup),destination:waypoint(dropoff),
   ...(stops.length?{intermediates:stops.map(waypoint),optimizeWaypointOrder:false}:{}),travelMode:'DRIVE',routingPreference:'TRAFFIC_UNAWARE',polylineQuality:'HIGH_QUALITY',computeAlternativeRoutes:false,regionCode:'IN',units:'METRIC'})});
 data=await response.json();if(!response.ok)fail(503,'Routing is not available.','ROUTING_UNAVAILABLE');
 }catch(e){if(e.status)throw e;fail(503,'Routing is not available.','ROUTING_UNAVAILABLE')}finally{clearTimeout(timeout)}
 const route=data.routes?.[0];if(!route?.distanceMeters||!route?.duration)fail(422,'Driving route unavailable');
 const polyline=route.polyline?.encodedPolyline||'';
 const routePoints=decodePolyline(polyline);
 if(routePoints.length<2)fail(503,'Road route unavailable. Retry.','ROUTE_GEOMETRY_UNAVAILABLE');
 return{distanceKm:route.distanceMeters/1000,durationMinutes:parseFloat(route.duration)/60,routePoints,overviewPolyline:polyline};
}
export { getRoute,decodePolyline };
