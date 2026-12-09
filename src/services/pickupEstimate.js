import { getRoute } from './googleMaps.js';

const estimates = new Map();
const validityMs = 45_000;

const cacheKey=ride=>[ride.id,ride.assignedDriverId,ride.pickup.lat,ride.pickup.lng].join(':');

export async function cachedPickupEta(ride) {
  if(ride.status!=='ASSIGNED'||!ride.pickup)return null;
  const cached=estimates.get(cacheKey(ride));
  if(!cached||Date.now()-cached.at>=validityMs)return null;
  return (await cached.result)?.pickupEtaMinutes??null;
}

export async function pickupEstimate(ride, fix) {
  if (!fix || !ride.pickup || ride.status !== 'ASSIGNED' || fix.accuracy == null || fix.accuracy > 80) return null;
  const key = cacheKey(ride);
  let cached=estimates.get(key);
  if (cached && Date.now()-cached.at<validityMs) return cached.result;
  if(estimates.size>=500)estimates.delete(estimates.keys().next().value);
  const result=getRoute(fix,ride.pickup)
    .then(route=>({pickupDistanceKm:route.distanceKm,pickupEtaMinutes:route.durationMinutes}))
    .catch(()=>null);
  estimates.set(key,{at:Date.now(),result});
  return result;
}
