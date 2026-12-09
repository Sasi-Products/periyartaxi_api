// Pure, deterministic selection. Upper bounds are exclusive: [minKm, maxKm).
// The last ABOVE plan may have no upper bound. Vehicle-specific plans override ALL.
export function planSnapshot(record) {
  const row = typeof record?.toJSON === 'function' ? record.toJSON() : record;
  if (!row || typeof row !== 'object') return null;
  return {
    id: Number(row.id),
    name: String(row.name || ''),
    vehicleType: String(row.vehicleType || 'ALL').toUpperCase(),
    band: String(row.band || ''),
    minKm: Number(row.minKm),
    maxKm: row.maxKm === null || row.maxKm === undefined || row.maxKm === '' ? null : Number(row.maxKm),
    minHours: Number(row.minHours ?? 0),
    maxHours: row.maxHours === null || row.maxHours === undefined || row.maxHours === '' ? null : Number(row.maxHours),
    includedKm: Number(row.includedKm),
    includedHours: Number(row.includedHours),
    baseFare: Number(row.baseFare),
    extraKm: Number(row.extraKm),
    extraHour: Number(row.extraHour),
    active: row.active !== false && row.active !== 0,
  };
}

export function isOverlap(first, second) {
  const a = planSnapshot(first);
  const b = planSnapshot(second);
  const kmOverlap = a.minKm < (b.maxKm ?? Infinity) && b.minKm < (a.maxKm ?? Infinity);
  const hourOverlap = a.minHours < (b.maxHours ?? Infinity) && b.minHours < (a.maxHours ?? Infinity);
  return kmOverlap && hourOverlap;
}

export function selectOutstationPlan(plans, billableKm, thresholdKm = 100, vehicleType = 'ALL', hours = 0) {
  const km = Number(billableKm);
  const threshold = Number(thresholdKm);
  const durationHours = Number(hours);
  if (!Number.isFinite(km) || km < 0 || !Number.isFinite(threshold) || threshold <= 0 || !Number.isFinite(durationHours) || durationHours < 0) return null;
  const band = km < threshold ? 'BELOW' : 'ABOVE';
  const category = String(vehicleType || 'ALL').toUpperCase();
  const candidates = (Array.isArray(plans) ? plans : [])
    .map(planSnapshot)
    .filter(p => p && p.active && p.band === band &&
      Number.isFinite(p.minKm) && Number.isFinite(p.includedKm) &&
      km >= p.minKm && km < (p.maxKm ?? Infinity) &&
      durationHours >= p.minHours && durationHours < (p.maxHours ?? Infinity) &&
      (p.vehicleType === category || p.vehicleType === 'ALL'));
  // Exact category wins. For valid nonoverlapping ranges, a single tier matches.
  candidates.sort((a, b) => (a.vehicleType === category ? 0 : 1) - (b.vehicleType === category ? 0 : 1) || b.minKm - a.minKm || b.minHours - a.minHours || a.id - b.id);
  return candidates[0] ?? null;
}
