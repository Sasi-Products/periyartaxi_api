// Manual positions are dispatch hints, never live GPS or trip-distance evidence.
import { freshDriverFix } from './customerRideView.js';
import { validPoint } from '../utils/geo.js';
export const MANUAL_POSITION_MINUTES = 15;
export function confirmedPosition(position, shift, branchId, now = Date.now()) {
  if (!position || !shift?.active || !validPoint(position) || Number(position.branchId) !== Number(branchId) || Number(shift.branchId) !== Number(branchId)) return null;
  const confirmed = new Date(position.confirmedAt).getTime();
  const expires = new Date(position.expiresAt).getTime();
  const starts = new Date(shift.startsAt).getTime();
  const ends = shift.endsAt == null ? Infinity : new Date(shift.endsAt).getTime();
  if (![confirmed,expires,starts].every(Number.isFinite) || !(starts <= confirmed && confirmed <= now && now < expires && now < ends) || now-confirmed >= MANUAL_POSITION_MINUTES*60000) return null;
  return {lat:Number(position.lat),lng:Number(position.lng),reportedAt:new Date(confirmed),source:'ADMIN_CONFIRMED'};
}
export function currentGps(location, branchId, now=Date.now(), maxAgeSeconds=120) {
  return location && Number(location.branchId)===Number(branchId) ? freshDriverFix(location,now,maxAgeSeconds) : null;
}
