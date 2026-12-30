import {boundaryPickup,contains} from '../phase1/boundaryPickup.js';
import {applicableVersion} from '../business/service.js';
import {sequelize} from '../models/index.js';
import {minor,decimal,fareProduct} from '../finance/engine.js';
import { validateDriverRentVehicle } from './driverRentCatalog.js';
import { Branch, PricingRule, LocalPackage, OutstationPlan } from "../models/index.js";
import { fail, positive } from "../utils/http.js";
import { bookingSchedule, openFare, openTariff, orderedStops } from "./bookingTerms.js";
import { getRoute } from "./googleMaps.js";
import { quoteFare, SERVICES } from "./fare.js";
import { VEHICLE_CATEGORIES } from '../utils/vehicleCategories.js';
import { validPoint, insidePolygon } from "../utils/geo.js";
import { quoteDepotJourney, DEPOT_MODE } from "./depotDistance.js";
import { planSnapshot, selectOutstationPlan } from "../utils/outstationPlans.js";


async function getConfig(branchId,service,vehicleType='ALL'){
 const rows=await PricingRule.findAll({where:{branchId,service,active:true},order:[['version','DESC'],['id','DESC']]});
 const selected=rows.find(x=>x.vehicleType===vehicleType)||rows.find(x=>x.vehicleType==='ALL')||rows.find(x=>!x.vehicleType);
 let config=selected?.config;
 if(typeof config==='string'){try{config=JSON.parse(config)}catch{config=null}}
 return config;

}
async function buildQuote(req,body){
 const {branchId,service,pickup,dropoff,packageId,tripMode,requiredDrivers,hours,forceManualRoute=false,manualDistanceKm,manualDurationMinutes,vehicleType,customerVehicle}=body;
 const open=body.openDestination===true;
 const stops=orderedStops(body.stops,service,open);
 const schedule=bookingSchedule(body);
 const chargeHours=(schedule.hours!==undefined && body.scheduledAt) ? schedule.hours : (schedule.hours!==undefined ? undefined : hours);
 if(!SERVICES.includes(service)) fail(400,"Unknown booking service");
 if(tripMode && !["ONE_WAY","ROUND_TRIP"].includes(tripMode)) fail(400,"Invalid trip mode");
 if(vehicleType && ['LOCAL','LOCAL_PACKAGE','OUTSTATION'].includes(service) && !VEHICLE_CATEGORIES.includes(vehicleType)) fail(400,'Unknown vehicle category');
 const branch=await Branch.findByPk(positive(branchId,'branch ID'));if(!branch||!branch.active)fail(404,'Branch not found');
 if(req.user&&req.user.role!=='SUPER_ADMIN'&&['ADMIN','DRIVER'].includes(req.user.role)&&Number(req.user.branchId)!==branch.id)fail(403,'Branch restricted');
 if(open && (service!=='LOCAL' || process.env.OPEN_DESTINATION_ENABLED!=='true' || dropoff!=null || packageId!=null || tripMode==='ROUND_TRIP'))
    fail(422,'Open destination requires an enabled Local Ride with no destination, stops or package','OPEN_DESTINATION_DISABLED');
 if (['DRIVER_RENT','VALET'].includes(service) && (!Number.isFinite(hours) || hours<=0 || hours>168))
    fail(400,'Choose a service duration greater than zero and up to 168 hours');
 if(!validPoint(pickup)||typeof pickup.lat!=='number'||typeof pickup.lng!=='number')fail(400,'Pickup coordinates required');
 if(process.env.PHASE1_BOUNDARY_PICKUP_ENABLED!=='true'&&branch.polygon?.length>=3&&!insidePolygon(pickup,branch.polygon)&&!['OUTSTATION','DRIVER_RENT','VALET'].includes(service))fail(422,'Pickup is outside this branch local boundary');
 let route={distanceKm:0,durationMinutes:0,routePoints:[],overviewPolyline:null};
 if(!open && ['LOCAL','LOCAL_PACKAGE','OUTSTATION'].includes(service)){
  if(!validPoint(dropoff))fail(400,'Drop location required');
  if(forceManualRoute){if(stops.length)fail(422,'Stops require a mapped road route');if(!['SUPER_ADMIN','ADMIN'].includes(req.user.role))fail(403,'Manual route only for operators');
   route={distanceKm:Number(manualDistanceKm),durationMinutes:Number(manualDurationMinutes),routePoints:[pickup,dropoff]};
  }else {
   route=await getRoute(pickup,dropoff,stops);
   if (['LOCAL','LOCAL_PACKAGE'].includes(service) && branch.polygon?.length>=3 && route.routePoints.length<2)
     fail(503,'The road route could not be checked against the service boundary. Retry the estimate.','ROUTE_GEOMETRY_UNAVAILABLE');
  }
  route.routePoints=route.routePoints.length ? [pickup,...route.routePoints,dropoff] : [pickup,...stops,dropoff];

 }
 let packageData=null;
 if(service==='LOCAL_PACKAGE'){
  const pkg=await LocalPackage.findOne({where:{id:positive(packageId,'package ID'),branchId,active:true}});
  if(!pkg)fail(404,'Active package not found');
  if(pkg.vehicleType && pkg.vehicleType!=='ALL' && pkg.vehicleType!==vehicleType)fail(422,'Package is not for the selected vehicle category');
  packageData=pkg.toJSON();
 }
 if(service==='DRIVER_RENT'){
  validateDriverRentVehicle(customerVehicle);
 }
 const category=service==='DRIVER_RENT'?customerVehicle.category:(vehicleType||'ALL');
 const config=await getConfig(branch.id,service,category);
 if (!config) fail(422,'A fare has not been configured for this service and vehicle.','PRICING_UNAVAILABLE');
 if(open){
  const tariff=openTariff(config.openDestination,true);
  if(!tariff || branch.polygon?.length<3 || !insidePolygon(pickup,branch.polygon))
    fail(422,'Open destination is unavailable for this vehicle or branch','OPEN_DESTINATION_DISABLED');
  const {total,...components}=openFare(tariff);
  return {branchId:branch.id,route,stops,estimate:{service,total,billedKm:0,hours:0,components,
   formula:'Open destination minimum. Verified passenger kilometres and time determine the final fare.',
   openDestination:tariff,pricingSnapshot:config,branchBoundarySnapshot:branch.polygon}};
 }
 const boundary=process.env.PHASE1_BOUNDARY_PICKUP_ENABLED==='true'&&['LOCAL','LOCAL_PACKAGE','OUTSTATION'].includes(service)?await boundaryPickup({branch,pickup}):null;
 const outstationConfig=service==='OUTSTATION'?config:null;
 const outsideEndpoint = branch.polygon?.length >= 3 && dropoff &&
   [dropoff,...stops].some(point => !insidePolygon(point,branch.polygon));
 let depotDistance = null;
 let estimate=quoteFare({service,...route,packageData,tripMode,requiredDrivers,hours:chargeHours,config,polygon:branch.polygon||[],outstationConfig,outsideEndpoint});
 // An outstation ride, including one converted from a local boundary crossing,
 // must be priced from the real branch depot, not from a raw multiplier.
 if (service==='OUTSTATION' || estimate.service==='OUTSTATION') {
  const mode = service==='OUTSTATION'?tripMode:'ONE_WAY';
  depotDistance=await quoteDepotJourney({branch,pickup,dropoff,tripMode:mode,outboundRoute:route});
  if(boundary){depotDistance.emptyPickupKm=boundary.chargeableKm;depotDistance.billableKm=Number((boundary.chargeableKm+Number(depotDistance.passengerKm)+Number(depotDistance.emptyReturnKm)).toFixed(2));depotDistance.boundaryPickup=boundary;}
  const outCfg = outstationConfig || await getConfig(branch.id,'OUTSTATION',vehicleType||'ALL');
  if (!outCfg) fail(422,'Outstation pricing has not been configured.','PRICING_UNAVAILABLE');
  // Capture active tariffs at booking time. Final settlement can select another
  // distance bracket from THIS snapshot if actual detours change the billable KM.
  const outstationPlanSchedule=(await OutstationPlan.findAll({where:{branchId:branch.id,active:true}}))
    .map(planSnapshot).filter(p=>p.vehicleType==='ALL'||p.vehicleType===(vehicleType||'ALL'));
  const chosenPlan=selectOutstationPlan(outstationPlanSchedule,depotDistance.billableKm,
    Number(outCfg.shortThresholdKm||100),vehicleType||'ALL',
    chargeHours === undefined ? depotDistance.passengerDurationMinutes/60 : Number(chargeHours));
  const replacement=quoteFare({service:'OUTSTATION',distanceKm:depotDistance.billableKm,
    durationMinutes:depotDistance.passengerDurationMinutes,hours:chargeHours,tripMode:mode,config:outCfg,
    depotDistance,distancePricingMode:DEPOT_MODE,outstationPlan:chosenPlan});
  replacement.outstationPlanScheduleSnapshot=outstationPlanSchedule;
  replacement.outstationPlanSelection=chosenPlan?'PLAN':'DEFAULT_BAND_RATE';
  if (service!=='OUTSTATION') replacement.convertedFrom=service;
  estimate=replacement;
 }
 if(boundary){estimate.boundaryPickup=boundary;estimate.branchBoundarySnapshot=branch.polygon;
  if(!estimate.depotDistance&&boundary.chargeableKm>0){const v=await applicableVersion(sequelize);if(v?.config?.emptyPickupRate==null)fail(409,'Configure boundary empty pickup rate');const charge=fareProduct(v.config.emptyPickupRate,boundary.chargeableKm);estimate.components.emptyPickup=charge;estimate.total=Number(decimal(minor(estimate.total)+minor(charge)));}}
 return{branchId:branch.id,route,estimate,stops};
}
export { getConfig,buildQuote };
