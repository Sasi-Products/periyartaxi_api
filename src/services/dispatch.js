import {blockedOfferDrivers} from './dispatchOfferPolicy.js';
import {compatible} from '../business/policy.js';
import _pkg_sequelize from "sequelize";
import { Ride, RideOffer, RideDriver, User, DriverProfile, DriverLocation, Assignment, Vehicle, RideEvent, sequelize } from "../models/index.js";
import { currentGps, confirmedPosition } from "./manualDriverPosition.js";
import { ManualDriverPosition } from "../models/ManualDriverPosition.js";
import { kmBetween } from "../utils/geo.js";
import { taxiArea } from "./nearbyTaxiAreas.js";
import { notifyLocalized, notifyRide, notify } from "./fcm.js";
import { emitRide } from "./socket.js";
import { fail } from "../utils/http.js";
const {Op} = _pkg_sequelize;

const ACTIVE=['ASSIGNED','ARRIVING','IN_PROGRESS'];
// Shared eligibility for CRM, automatic dispatch and the driver readiness screen.
// Location confirmation is not a car assignment or permission to change fare categories.
export async function inspectDrivers(ride,transaction,{previewPositions=false,driverId=null}={}){
 const now=new Date(),at=ride.scheduledAt&&new Date(ride.scheduledAt)>now?new Date(ride.scheduledAt):now;
 const day=new Date(now.getTime()+19800000).toISOString().slice(0,10);
 const users=await User.findAll({transaction,where:{role:'DRIVER',branchId:ride.branchId,...(driverId?{id:driverId}:{})}});
 const eligible=[],excluded=[];
 for(const u of users){
  if(/^ptdemo_/i.test(u.username||""))continue;
  const p=await DriverProfile.findOne({transaction,where:{userId:u.id}});
  const reasons=[];const add=(message)=>reasons.push(message);
  if(!u.active)add('Driver account is inactive');
  if(!p){excluded.push({id:u.id,name:u.name,online:false,reasons:['Driver profile is missing']});continue;}
  if(p.verification!=='APPROVED')add('Driver approval required');
  if(!p.adminEnabled)add('Driver disabled by admin');
  if(!p.available)add('Driver is offline');
  if(!p.licenseNumber||!p.licenseExpiry||p.licenseExpiry<day)add('Valid driving licence required');
  if(p.backgroundCheckStatus==='FLAGGED')add('Resolve flagged background check');
  if(['WALLET','RAZORPAY'].includes(ride.paymentPreference)&&p.businessModel!=='COMPANY')add('Payment method requires a company driver');
  if(ride.service==='DRIVER_RENT'&&p.kind!=='ACTING')add('Acting driver required');
  if(ride.service==='DRIVER_RENT'&&ride.customerVehicle?.category&&!(p.rentCapabilities||[]).includes(ride.customerVehicle.category))add('Customer vehicle class not supported');
  const loc=await DriverLocation.findOne({transaction,where:{driverId:u.id}});
  const selected=await ManualDriverPosition.findByPk(u.id,{transaction});
  const manualSelected=selected&&Number(selected.confirmedBy)===Number(u.id);
  let fix=manualSelected?null:currentGps(loc,ride.branchId,now.getTime(),process.env.NODE_ENV==='development'?Math.max(1,Math.min(Number(process.env.LOCATION_STALE_SECONDS)||120,86400)):Math.min(Number(process.env.LOCATION_STALE_SECONDS)||120,120));
  if(!fix)fix=confirmedPosition(selected,null,ride.branchId,now.getTime());
  if(fix&&['DRIVER_CONFIRMED','ADMIN_CONFIRMED'].includes(fix.source)&&selected&&new Date(selected.expiresAt)<=at)fix=null;
  if(!fix)add(manualSelected?'Manual map location expired; confirm again':'Current GPS or confirmed map location required');
  const km=fix&&ride.pickup?kmBetween(fix,ride.pickup):null;
  if(km!==null&&(!Number.isFinite(km)||km>Number(process.env.DISPATCH_RADIUS_KM||20)))add('Outside pickup dispatch radius');
  const busy=await Ride.count({transaction,where:{assignedDriverId:u.id,status:{[Op.in]:ACTIVE}}});
  const engaged=await RideDriver.count({transaction,where:{driverId:u.id,status:'ASSIGNED',...(ride.id?{rideId:{[Op.ne]:ride.id}}:{})}});
  if(busy||engaged)add('Driver has an unfinished ride');
  let vehicle=null,vehicleId=null;
  const service=ride.service||(p.businessModel==='ACTING'?'DRIVER_RENT':'LOCAL');
  if(!['DRIVER_RENT','VALET'].includes(service)){
   const a=await Assignment.findOne({transaction,where:{driverId:u.id,branchId:ride.branchId,active:true,startsAt:{[Op.lte]:at},[Op.or]:[{endsAt:null},{endsAt:{[Op.gt]:at}}]},order:[['endsAt','DESC']]});
   const previous=a||await Assignment.findOne({transaction,where:{driverId:u.id,branchId:ride.branchId},order:[['endsAt','DESC']]});
   if(previous)vehicle=await Vehicle.findByPk(previous.vehicleId,{transaction});
   if(!a)add(previous&&new Date(previous.endsAt)<=at?'Car assignment expired; renew in Car Assignments':'No active car assignment for pickup time');
   if(!vehicle){if(a)add('Assigned vehicle record missing');}
   else{
    if(!vehicle.active||vehicle.verification!=='APPROVED'||(vehicle.vehicleStatus&&vehicle.vehicleStatus!=='AVAILABLE')||Number(vehicle.branchId)!==Number(ride.branchId)||/^DEMO-/i.test(vehicle.registration||''))add('Assigned car is not approved and available');
    if(ride.vehicleType&&ride.vehicleType!=='ALL'&&vehicle.type!==ride.vehicleType)add('Assigned car is '+vehicle.type+'; booking requires '+ride.vehicleType);
    if(['insuranceExpiry','pollutionExpiry','permitExpiry','fitnessExpiry'].some(field=>vehicle[field]&&vehicle[field]<day)||(vehicle.ownershipType==='ATTACHED'&&vehicle.attachmentTerms?.endDate&&vehicle.attachmentTerms.endDate<day))add('Vehicle document or attachment term expired');
    if(a){vehicleId=vehicle.id;if(await Ride.count({transaction,where:{vehicleId,status:{[Op.in]:ACTIVE}}}))add('Assigned car has an unfinished ride');}
   }
  }
  try{compatible(p,vehicle,service,ride.businessModel)}catch(error){if(error.status===422)add(error.message);else throw error;}
  const row={id:u.id,name:u.name,online:!!p.available,vehicle:vehicle?{id:vehicle.id,registration:vehicle.registration,type:vehicle.type}:null,manualSelected:!!manualSelected,locationSource:fix?(manualSelected?'MANUAL':fix.source==='ADMIN_CONFIRMED'?'MANUAL':'GPS'):null,distanceKm:km===null?null:Math.round(km*10)/10,reasons};
  if(reasons.length)excluded.push(row);
  else eligible.push({...row,driverId:u.id,vehicleId,km:km??0,businessModel:p.businessModel,attachedOwnerId:p.attachedOwnerId,...(previewPositions&&fix?{previewCell:taxiArea(fix)}:{})});
 }
 return {eligible:eligible.sort((a,b)=>a.km-b.km),excluded:excluded.sort((a,b)=>Number(b.online)-Number(a.online)||a.name.localeCompare(b.name))};
}
async function eligibleDrivers(ride,transaction,options){return (await inspectDrivers(ride,transaction,options)).eligible;}
export const automaticDispatchCutoff=()=>new Date(Date.now()-24*60*60*1000);
const DISPATCHABLE = ['REQUESTED', 'SEARCHING', 'OFFERED', 'NO_DRIVER', 'ASSIGNED'];
async function dispatch(rideId,{retry=false}={}) {
 const snapshot = await Ride.findByPk(rideId);
 const ready = ride => ride && DISPATCHABLE.includes(ride.status) &&
   (!ride.scheduledAt || (new Date(ride.scheduledAt) <= new Date(Date.now() + 15 * 60_000) && (retry || new Date(ride.scheduledAt)>=automaticDispatchCutoff())));
 if (!ready(snapshot)) return;
 if (await RideDriver.count({where: {rideId, status: 'ASSIGNED'}}) >= snapshot.requiredDrivers) return;
 const candidates = await eligibleDrivers(snapshot);
 const result = await sequelize.transaction(async transaction => {
  const ride = await Ride.findByPk(rideId, {transaction, lock: transaction.LOCK.UPDATE});
  if (!ready(ride)) return null;
  const assigned = await RideDriver.count({where: {rideId, status: 'ASSIGNED'}, transaction});
  if (assigned >= ride.requiredDrivers) return null;
  const offers = await RideOffer.findAll({where: {rideId}, transaction});
  const now=Date.now();
  const pending=offers.some(o=>o.status==='PENDING'&&+new Date(o.expiresAt)>now);
  const used=blockedOfferDrivers(offers,now,retry);
  const targets = candidates.filter(candidate => !used.has(candidate.driverId));
  if (!targets.length) {
   if(pending)return null;
   const status = assigned ? 'ASSIGNED' : 'NO_DRIVER';
   if (ride.status === status) return null;
   await ride.update({status}, {transaction});
   return {ride};
  }
  const created=[];
  for(const target of targets){
   const offer=await RideOffer.create({rideId,driverId:target.driverId,vehicleId:target.vehicleId,expiresAt:new Date(Date.now()+Number(process.env.DISPATCH_OFFER_SECONDS||45)*1000)},{transaction});
   created.push(offer);
   await RideEvent.create({rideId,event:'OFFER_SENT',payload:{driverId:target.driverId,distanceKm:target.km}},{transaction});
  }
  await ride.update({status:assigned?'ASSIGNED':'OFFERED'},{transaction});
  return {ride,offers:created};
 });
 if (!result) return;
 await Promise.allSettled((result.offers||[]).map(offer=>notifyLocalized(offer.driverId,'NEW_TRIP',{rideId,type:'offer'})));
 // Emit the persisted state in case a cancellation happened while sending the notice.
 const latest = await Ride.findByPk(rideId);
 if (latest) emitRide(latest);
 return result.offers;
}
async function respond(rideId,userId,accept){
 const result=await sequelize.transaction(async t=>{
  const ride=await Ride.findByPk(rideId,{transaction:t,lock:t.LOCK.UPDATE});if(!ride||!['OFFERED','SEARCHING','ASSIGNED'].includes(ride.status))fail(409,'Ride is no longer available — another driver may have accepted it');
  const offer=await RideOffer.findOne({where:{rideId,driverId:userId,status:'PENDING',expiresAt:{[Op.gt]:new Date()}},order:[['id','DESC']],transaction:t,lock:t.LOCK.UPDATE});
  if(!offer||offer.expiresAt<new Date())fail(409,'Ride request is no longer available');
  if(!accept){await offer.update({status:'REJECTED'},{transaction:t});return {ride,accepted:false}}
  await User.findByPk(userId,{transaction:t,lock:t.LOCK.UPDATE});
  const eligible=(await eligibleDrivers(ride,t,{driverId:userId})).find(driver=>Number(driver.driverId)===Number(userId) && Number(driver.vehicleId||0)===Number(offer.vehicleId||0));
  if (!eligible) fail(409,'You are no longer eligible for this trip');
  const count=await RideDriver.count({where:{rideId,status:'ASSIGNED'},transaction:t});if(count>=ride.requiredDrivers)fail(409,'All requested drivers are already assigned');
  await offer.update({status:'ACCEPTED'},{transaction:t});await RideDriver.create({rideId,driverId:userId,vehicleId:offer.vehicleId},{transaction:t});
  await ride.update({assignedDriverId:ride.assignedDriverId||userId,vehicleId:ride.vehicleId||offer.vehicleId,status:'ASSIGNED',businessModel:ride.assignedDriverId?ride.businessModel:eligible.businessModel,attachedOwnerId:ride.assignedDriverId?ride.attachedOwnerId:eligible.attachedOwnerId},{transaction:t});
  const losers=count+1>=ride.requiredDrivers?await RideOffer.findAll({where:{rideId,status:'PENDING'},transaction:t,lock:t.LOCK.UPDATE}):[];
  for(const other of losers)await other.update({status:'EXPIRED'},{transaction:t});
  await RideEvent.create({rideId,actorId:userId,event:'DRIVER_ACCEPTED'},{transaction:t});return {ride,accepted:true,losers:losers.map(o=>o.driverId)};
 });
 await Promise.allSettled((result.losers||[]).map(id=>notify(id,"Ride assigned","Another driver accepted this ride.",{rideId,type:"offer.assigned"},"offer-assigned:"+rideId)));
 emitRide(result.ride);if(result.accepted)await notifyRide(result.ride);if(result.accepted&&result.ride.requiredDrivers>1)await dispatch(rideId);if(!result.accepted)await dispatch(rideId);
 return result;
}
export { dispatch,respond,eligibleDrivers };
