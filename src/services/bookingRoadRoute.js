import {decodePolyline,getRoute} from './googleMaps.js';
import {validPoint,kmBetween} from '../utils/geo.js';
import {fail} from '../utils/http.js';

// A road may be snapped away from the exact requested pin; reject unrelated geometry.
export function normalizedPoint(value) {
 for(let i=0;i<2&&typeof value==='string';i++){try{value=JSON.parse(value)}catch{return null}}
 return validPoint(value)?{lat:Number(value.lat),lng:Number(value.lng)}:null;
}
export function routeMatches(points,pickup,dropoff){
 return points.length>=2&&!!pickup&&!!dropoff&&kmBetween(points[0],pickup)<=0.3&&kmBetween(points.at(-1),dropoff)<=0.3;
}
export async function bookingRoadRoute(ride,fetchRoute=getRoute){
 const pickup=normalizedPoint(ride.pickup),dropoff=normalizedPoint(ride.dropoff);
 if(!pickup||!dropoff)fail(422,'No fixed pickup and destination are recorded for this ride');
 const stops=(Array.isArray(ride.stops)?ride.stops:[]).map(normalizedPoint);
 if(stops.some(p=>!p))fail(422,'A booked stop has an invalid location');
 const encoded=ride.quote?.overviewPolyline;
 const saved=decodePolyline(encoded);
 const hasStops=points=>stops.every(stop=>points.some(p=>kmBetween(p,stop)<=0.3));
 if(routeMatches(saved,pickup,dropoff)&&hasStops(saved))return {overviewPolyline:encoded,routePoints:saved,distanceKm:ride.distanceKm,durationMinutes:ride.durationMinutes,source:'BOOKED'};
 const fresh=await fetchRoute(pickup,dropoff,stops);
 const points=decodePolyline(fresh.overviewPolyline);
 if(!routeMatches(points,pickup,dropoff)||!hasStops(points))fail(503,'Road route does not match the recorded booking locations','ROUTE_GEOMETRY_UNAVAILABLE');
 return {...fresh,routePoints:points,source:'RECALCULATED'};
}
