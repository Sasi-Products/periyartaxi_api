// Fixed-route fare policy: the booked road distance is a tariff basis, not measured GPS.
export function bookedLocalDistance(ride, metadata) {
 const km=Number(ride.distanceKm);
 if(!['LOCAL','LOCAL_PACKAGE'].includes(ride.service)||ride.openDestination!==false||metadata.settlementMode!=='CUSTOMER_ROUTE'||typeof ride.quote?.overviewPolyline!=='string'||!ride.quote.overviewPolyline.trim()||!Number.isFinite(km)||km<=0||km>5000)return null;
 return {distanceKm:km,distanceSource:'BOOKED_ROUTE_POLICY',provisional:false};
}
export function collectibleBookedFare(ride){
 const timing=ride.metadata?.timing;
 const policy=bookedLocalDistance(ride,ride.metadata||{});
 return !!policy && timing?.distanceSource==='ROUTE_ESTIMATE' && Math.abs(Number(timing.distanceKm)-policy.distanceKm)<0.001 && ride.finalFare!=null;
}
