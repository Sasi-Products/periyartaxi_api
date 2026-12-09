import { fail, money } from '../utils/http.js';
import { validPoint, kmBetween } from '../utils/geo.js';
import { getRoute } from './googleMaps.js';

export const DEPOT_MODE = 'DEPOT_TO_DEPOT_V1';
const point = p => ({ lat: Number(p.lat), lng: Number(p.lng) });
export const sameLocation = (a,b) => validPoint(a) && validPoint(b) && kmBetween(a,b) < 0.05;
export function depotForBranch(branch) {
  const depot = { lat: Number(branch?.depotLat), lng: Number(branch?.depotLng) };
  if (!validPoint(depot) || branch?.depotLat == null || branch?.depotLng == null) {
    fail(422, 'Set the branch depot on Branches & Boundaries before quoting Outstation trips');
  }
  return { ...depot, address: String(branch.depotAddress || branch.name || 'Branch depot') };
}
export function distanceBreakdown({ emptyPickupKm, passengerKm, emptyReturnKm, depot, source = 'GOOGLE_ROUTES_ESTIMATE', returnDropoff = null, passengerDistanceSource = source, status = 'ESTIMATED', passengerOutboundKm = null, passengerReturnKm = null, passengerDurationMinutes = null }) {
  const values = [emptyPickupKm,passengerKm,emptyReturnKm].map(Number);
  if (!values.every(n => Number.isFinite(n) && n >= 0 && n <= 20000)) fail(400,'Invalid depot distance components');
  const [pickup, passenger, back] = values;
  return {
    mode: DEPOT_MODE,
    emptyPickupKm: money(pickup), passengerKm: money(passenger), emptyReturnKm: money(back),
    billableKm: money(money(pickup) + money(passenger) + money(back)),
    depot: depot || null, returnDropoff, source, passengerDistanceSource, status,
    ...(passengerOutboundKm == null ? {} : { passengerOutboundKm: money(passengerOutboundKm) }),
    ...(passengerReturnKm == null ? {} : { passengerReturnKm: money(passengerReturnKm) }),
    ...(passengerDurationMinutes == null ? {} : { passengerDurationMinutes: money(passengerDurationMinutes) }),
  };
}
async function leg(a,b,routeFn=getRoute) {
  if (sameLocation(a,b)) return { distanceKm:0, durationMinutes:0 };
  return routeFn(point(a),point(b));
}
// Quote only: passenger journey includes both directions for ROUND_TRIP,
// while empty pickup and empty return are calculated as separate road legs.
export async function quoteDepotJourney({ branch, pickup, dropoff, tripMode='ONE_WAY', outboundRoute, routeFn=getRoute }) {
  if (!validPoint(pickup) || !validPoint(dropoff)) fail(400,'Pickup and dropoff required');
  const depot = depotForBranch(branch);
  const round = tripMode === 'ROUND_TRIP';
  const passengerFinal = round ? pickup : dropoff;
  const [emptyPickup, emptyReturn, returnPassenger] = await Promise.all([
    leg(depot,pickup,routeFn), leg(passengerFinal,depot,routeFn), round ? leg(dropoff,pickup,routeFn) : Promise.resolve({distanceKm:0,durationMinutes:0}),
  ]);
  const outward = Number(outboundRoute.distanceKm);
  return distanceBreakdown({
    depot, returnDropoff:point(passengerFinal), source:'GOOGLE_ROUTES_ESTIMATE', status:'ESTIMATED',
    passengerOutboundKm:outward, passengerReturnKm:returnPassenger.distanceKm,
    passengerDurationMinutes:Number(outboundRoute.durationMinutes||0)+Number(returnPassenger.durationMinutes||0),
    emptyPickupKm:emptyPickup.distanceKm, passengerKm:outward+returnPassenger.distanceKm,
    emptyReturnKm:emptyReturn.distanceKm,
  });
}
// At settlement, GPS/verified odometer measures *passenger journey only*.
// Empty legs remain Google road distances; the vehicle's actual depot return
// is tracked separately by fleet telemetry, not duplicated in the fare.
export async function finalizedDepotJourney(ride, planned, actualPassengerDistance, source, routeFn=getRoute) {
  if (planned?.mode !== DEPOT_MODE) fail(409,'This ride was not quoted using depot distance');
  const metadata = typeof ride.metadata === 'string' ? JSON.parse(ride.metadata||'{}') : (ride.metadata||{});
  let storedDrop=ride.actualDropoff;
  if(typeof storedDrop==='string'){try{storedDrop=JSON.parse(storedDrop)}catch{storedDrop=null}}
  const actualDrop = storedDrop && validPoint(storedDrop) ? point(storedDrop) : planned.returnDropoff;
  let emptyReturnKm = Number(planned.emptyReturnKm);
  let returnEstimateStatus = 'MATCHES_PLANNED_DROP';
  if (actualDrop && planned.returnDropoff && !sameLocation(actualDrop,planned.returnDropoff)) {
    const cached = metadata.depotReturnRoute;
    if (cached && sameLocation(cached.dropoff,actualDrop) && Number.isFinite(Number(cached.km))) {
      emptyReturnKm=Number(cached.km);returnEstimateStatus='UPDATED_DROP_ROUTE';
    } else {
      try {
        const route=await leg(actualDrop,planned.depot,routeFn);
        emptyReturnKm=route.distanceKm;
        returnEstimateStatus='UPDATED_DROP_ROUTE';
      } catch {
        // Do not quietly apply the old estimate for a different destination.
        emptyReturnKm=0;
        returnEstimateStatus='RETURN_ROUTE_UNAVAILABLE';
      }
    }
  }
  const verified=source==='GPS_MEASURED'||source==='OPERATOR_ODOMETER';
  const passengerKm=verified?actualPassengerDistance:Number(planned.passengerKm);
  const status=returnEstimateStatus==='RETURN_ROUTE_UNAVAILABLE'?'REQUIRES_RETURN_ROUTE_REVIEW':verified?'PASSENGER_VERIFIED_EMPTY_LEGS_ESTIMATED':'PROVISIONAL';
  return distanceBreakdown({
    depot:planned.depot,returnDropoff:actualDrop, emptyPickupKm:planned.emptyPickupKm,
    passengerKm, emptyReturnKm, source:'DEPOT_PLUS_PASSENGER',
    passengerDistanceSource:verified?source:'ROUTE_ESTIMATE',status,
  });
}
