// Fixed ~2 km cells and minimum two eligible taxis per displayed area.
// No identifiers, timestamps, exact coordinates, headings or per-car counts are returned.
export function taxiArea(point) {
  if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng) || Math.abs(point.lat)>=90 || Math.abs(point.lng)>=180) return null;
  return `${Math.floor(point.lat*50)}:${Math.floor(point.lng*50)}`;
}
export function aggregateTaxiAreas(candidates) {
  const areas=new Map(), seenVehicles=new Set(), seenDrivers=new Set();
  for (const {driverId,vehicleId,previewCell} of candidates) {
    if (!vehicleId || !driverId || !previewCell || seenVehicles.has(vehicleId) || seenDrivers.has(driverId) || !/^-?\d+:-?\d+$/.test(previewCell)) continue;
    const [lat,lng]=previewCell.split(':').map(Number);
    if(lat< -4500||lat>=4500||lng< -9000||lng>=9000)continue;
    seenVehicles.add(vehicleId); seenDrivers.add(driverId);
    areas.set(previewCell,(areas.get(previewCell)||0)+1);
  }
  return [...areas.entries()].filter(([,n])=>n>=2).sort(([a],[b])=>a.localeCompare(b)).slice(0,20).map(([cell])=>{
    const [lat,lng]=cell.split(':').map(Number);
    return {lat:(lat+.5)/50,lng:(lng+.5)/50};
  });
}
