export function bookedLocalDistance(ride, metadata, env=process.env) {
  const km=Number(ride.distanceKm);
  if(env.NODE_ENV!=='development'||env.LOCAL_BOOKED_ROUTE_SETTLEMENT!=='true'||ride.service!=='LOCAL'||ride.openDestination!==false||metadata.settlementMode!=='CUSTOMER_ROUTE'||typeof ride.quote?.overviewPolyline!=='string'||!ride.quote.overviewPolyline.trim()||!Number.isFinite(km)||km<=0||km>5000)return null;
  return {distanceKm:km,distanceSource:'BOOKED_ROUTE_POLICY',provisional:false};
}
