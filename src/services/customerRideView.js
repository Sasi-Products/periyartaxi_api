const TRACKING_STATES = new Set(['ASSIGNED', 'ARRIVING', 'IN_PROGRESS']);

export function customerCanTrack(ride, user) {
  return user?.role === 'CUSTOMER' && ride?.customerId != null &&
    Number(ride.customerId) === Number(user.id) &&
    Number(ride.assignedDriverId) > 0 && TRACKING_STATES.has(ride.status);
}

export function freshDriverFix(location, now = Date.now(), maxAgeSeconds = 120) {
  if (!location || location.lat == null || location.lng == null) return null;
  const lat = Number(location.lat);
  const lng = Number(location.lng);
  const reportedAt = new Date(location.reportedAt);
  const age = now - reportedAt.getTime();
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 ||
      !Number.isFinite(age) || age < -30_000 || age > maxAgeSeconds * 1000) return null;
  const accuracy = Number(location.accuracy);
  const heading = Number(location.heading);
  return {
    lat, lng, reportedAt,
    accuracy: location.accuracy != null && Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
    heading: location.heading != null && Number.isFinite(heading) && heading >= 0 && heading < 360 ? heading : null,
  };
}

export function outstationPlan(config, billableKm) {
  const thresholdKm = config.shortThresholdKm;
  const short = billableKm < thresholdKm;
  return {
    name: short ? `Below ${thresholdKm} km` : `${thresholdKm} km and above`,
    thresholdKm,
  };
}
