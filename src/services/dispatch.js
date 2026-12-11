import _pkg_sequelize from "sequelize";
import { Ride, RideOffer, RideDriver, User, DriverProfile, DriverLocation, DriverShift, Assignment, Vehicle, RideEvent, sequelize } from "../models/index.js";
import { currentGps, confirmedPosition } from "./manualDriverPosition.js";
import { ManualDriverPosition } from "../models/ManualDriverPosition.js";
import { kmBetween } from "../utils/geo.js";
import { taxiArea } from "./nearbyTaxiAreas.js";
import { notify, notifyRide } from "./fcm.js";
import { emitRide } from "./socket.js";
import { fail } from "../utils/http.js";
const {Op} = _pkg_sequelize;

const ACTIVE=['ASSIGNED','ARRIVING','IN_PROGRESS'];
async function eligibleDrivers(ride,transaction,{previewPositions=false}={}){
 const now=new Date(),at=ride.scheduledAt&&ride.scheduledAt>now?ride.scheduledAt:now;
 const users=await User.findAll({transaction,where:{role:'DRIVER',branchId:ride.branchId,active:true}});
 const output=[];
 for(const u of users){
  if (/^ptdemo_/i.test(u.username||"")) continue;
  const p=await DriverProfile.findOne({transaction,where:{userId:u.id,verification:'APPROVED',available:true,adminEnabled:true}});if(!p)continue;
  if(ride.service==='DRIVER_RENT' && p.kind!=='ACTING')continue;
  if(ride.service==='DRIVER_RENT' && ride.customerVehicle?.category &&
    !(p.rentCapabilities || []).includes(ride.customerVehicle.category))continue;
  const shift=await DriverShift.findOne({transaction,where:{driverId:u.id,branchId:ride.branchId,active:true,startsAt:{[Op.lte]:at},[Op.or]:[{endsAt:null},{endsAt:{[Op.gt]:at}}]}});if(!shift)continue;
  const loc=await DriverLocation.findOne({transaction,where:{driverId:u.id}});
  // Use a recent real device fix first. An operator-confirmed position is a
  // separate, expiring dispatch hint, not a simulated GPS update.
  let fix=currentGps(loc,ride.branchId,now.getTime(),Math.min(Number(process.env.LOCATION_STALE_SECONDS)||120,120));
  if(!fix){
   if(!p.licenseNumber||!p.licenseExpiry||p.licenseExpiry<now.toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'})||p.backgroundCheckStatus==='FLAGGED')continue;
   const manual=await ManualDriverPosition.findByPk(u.id,{transaction});
   fix=confirmedPosition(manual,shift,ride.branchId,now.getTime());
   if(fix && new Date(manual.expiresAt)<=at)fix=null;
  }
  if(!fix)continue;
  const km=kmBetween(fix,ride.pickup);if(km>Number(process.env.DISPATCH_RADIUS_KM||20))continue;
  const busy=await Ride.count({transaction,where:{assignedDriverId:u.id,status:{[Op.in]:ACTIVE}}});
  const engaged=await RideDriver.count({transaction,where:{driverId:u.id,status:'ASSIGNED',rideId:{[Op.ne]:ride.id}}});
  if(busy||engaged)continue;
  let vehicleId=null;
  if(!['DRIVER_RENT','VALET'].includes(ride.service)){
   const a=await Assignment.findOne({transaction,where:{driverId:u.id,branchId:ride.branchId,active:true,startsAt:{[Op.lte]:at},endsAt:{[Op.gt]:at}}});if(!a)continue;
   const vehicle=await Vehicle.findByPk(a.vehicleId,{transaction});if(!vehicle||!vehicle.active||vehicle.verification!=='APPROVED'||(vehicle.vehicleStatus&&vehicle.vehicleStatus!=='AVAILABLE')||((!previewPositions||ride.vehicleType!=="ALL")&&vehicle.type!==ride.vehicleType)||vehicle.branchId!==ride.branchId||/^DEMO-/i.test(vehicle.registration||''))continue;
   const day=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
   if(['insuranceExpiry','pollutionExpiry','permitExpiry','fitnessExpiry'].some(field=>vehicle[field]&&vehicle[field]<day))continue;
   if(vehicle.ownershipType==='ATTACHED'&&vehicle.attachmentTerms?.endDate&&vehicle.attachmentTerms.endDate<day)continue;
   vehicleId=vehicle.id;
  }
  output.push({driverId:u.id,vehicleId,km,...(previewPositions?{previewCell:taxiArea(fix)}:{})});
 }
 return output.sort((a,b)=>a.km-b.km);
}
const DISPATCHABLE = ['REQUESTED', 'SEARCHING', 'OFFERED', 'NO_DRIVER', 'ASSIGNED'];
async function dispatch(rideId,{retry=false}={}) {
 const snapshot = await Ride.findByPk(rideId);
 const ready = ride => ride && DISPATCHABLE.includes(ride.status) &&
   (!ride.scheduledAt || new Date(ride.scheduledAt) <= new Date(Date.now() + 15 * 60_000));
 if (!ready(snapshot)) return;
 if (await RideDriver.count({where: {rideId, status: 'ASSIGNED'}}) >= snapshot.requiredDrivers) return;
 const pending = await RideOffer.findOne({where: {rideId, status: 'PENDING', expiresAt: {[Op.gt]: new Date()}}});
 if (pending) return;
 const candidates = await eligibleDrivers(snapshot);
 const result = await sequelize.transaction(async transaction => {
  const ride = await Ride.findByPk(rideId, {transaction, lock: transaction.LOCK.UPDATE});
  if (!ready(ride)) return null;
  const assigned = await RideDriver.count({where: {rideId, status: 'ASSIGNED'}, transaction});
  if (assigned >= ride.requiredDrivers) return null;
  const offers = await RideOffer.findAll({where: {rideId}, transaction});
  if (offers.some(offer => offer.status === 'PENDING' && new Date(offer.expiresAt) > new Date())) return null;
  const used = new Set(offers.filter(offer=>!retry || ride.status!=='NO_DRIVER' || Date.now()-new Date(offer.expiresAt)<60000).map(offer => offer.driverId));
  const target = candidates.find(candidate => !used.has(candidate.driverId));
  if (!target) {
   const status = assigned ? 'ASSIGNED' : 'NO_DRIVER';
   if (ride.status === status) return null;
   await ride.update({status}, {transaction});
   return {ride};
  }
  const offer = await RideOffer.create({
   rideId, driverId: target.driverId, vehicleId: target.vehicleId,
   expiresAt: new Date(Date.now() + Number(process.env.DISPATCH_OFFER_SECONDS || 45) * 1000)
  }, {transaction});
  await ride.update({status: assigned ? 'ASSIGNED' : 'OFFERED'}, {transaction});
  await RideEvent.create({rideId, event: 'OFFER_SENT', payload: {driverId: target.driverId, distanceKm: target.km}}, {transaction});
  return {ride, offer};
 });
 if (!result) return;
 if (result.offer) {
  await notify(result.offer.driverId, 'New Periyar Taxi trip',
    `${result.ride.service} • ${result.ride.pickupAddress || 'Pickup location'}`, {rideId});
 }
 // Emit the persisted state in case a cancellation happened while sending the notice.
 const latest = await Ride.findByPk(rideId);
 if (latest) emitRide(latest);
 return result.offer;
}
async function respond(rideId,userId,accept){
 const result=await sequelize.transaction(async t=>{
  const ride=await Ride.findByPk(rideId,{transaction:t,lock:t.LOCK.UPDATE});if(!ride||!['OFFERED','SEARCHING','ASSIGNED'].includes(ride.status))fail(409,'Trip is not accepting offers');
  const offer=await RideOffer.findOne({where:{rideId,driverId:userId,status:'PENDING',expiresAt:{[Op.gt]:new Date()}},order:[['id','DESC']],transaction:t,lock:t.LOCK.UPDATE});
  if(!offer||offer.expiresAt<new Date())fail(409,'Offer is expired or unavailable');
  if(!accept){await offer.update({status:'REJECTED'},{transaction:t});return {ride,accepted:false}}
  await User.findByPk(userId,{transaction:t,lock:t.LOCK.UPDATE});
  const eligible=(await eligibleDrivers(ride,t)).some(driver=>driver.driverId===userId && driver.vehicleId===offer.vehicleId);
  if (!eligible) fail(409,'You are no longer eligible for this trip');
  const count=await RideDriver.count({where:{rideId,status:'ASSIGNED'},transaction:t});if(count>=ride.requiredDrivers)fail(409,'All requested drivers are already assigned');
  await offer.update({status:'ACCEPTED'},{transaction:t});await RideDriver.create({rideId,driverId:userId,vehicleId:offer.vehicleId},{transaction:t});
  await ride.update({assignedDriverId:ride.assignedDriverId||userId,vehicleId:ride.vehicleId||offer.vehicleId,status:'ASSIGNED'},{transaction:t});
  await RideEvent.create({rideId,actorId:userId,event:'DRIVER_ACCEPTED'},{transaction:t});return {ride,accepted:true};
 });
 emitRide(result.ride);if(result.accepted)await notifyRide(result.ride);if(result.accepted&&result.ride.requiredDrivers>1)await dispatch(rideId);if(!result.accepted)await dispatch(rideId);
 return result;
}
export { dispatch,respond,eligibleDrivers };
