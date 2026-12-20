import {creditTrip,enabled as driverWalletEnabled} from '../services/driverWallet.js';
import { registrationOnlyUser } from '../services/registrationToastPolicy.js';
import { driverRentCatalog } from '../services/driverRentCatalog.js';
import {paise} from "../services/paise.js";
import {priceRewards,commitRewards,cancelRewards,lockCustomer,enabled as rewardsEnabled} from '../services/rewards.js';
import { atomic as walletTransaction, reserveRide, releaseRide, resizeRideHold } from '../services/walletLedger.js';
import _pkg_sequelize from "sequelize";
import { RideWaitInterval } from "../models/index.js";
import { verifyAndConsumeOtp, passengerMobile, validateAttestation } from "../services/rideVerification.js";
import { Ride, RideEvent, RideCharge, RideOffer, RideDriver, User, DriverShift, Payment, CustomerProfile, sequelize } from "../models/index.js";
import { wrap, fail, positive, num, money } from "../utils/http.js";
import { bookingKey, bookingPayload, bookingSchedule, digest, issueQuote, assertQuote, editableStatuses, openTariff } from "../services/bookingTerms.js";
import { buildQuote, getConfig } from "../services/quote.js";
import { quoteFare } from "../services/fare.js";
import { dispatch, respond } from "../services/dispatch.js";
import { recalculate } from "../services/rideFinance.js";
import { emitRide } from "../services/socket.js";
import { notify, notifyRide } from "../services/fcm.js";
import { audit } from "../services/audit.js";
import { branchGuard, hasPermission } from "../middleware/auth.js";
import { mobile as checkMobile } from "../utils/validate.js";
import { scopedCustomer, findCustomerByPhone, sameMobile } from "../services/customerAccess.js";
import { Branch, Vehicle, DriverProfile, DriverLocation, RideGpsSample, Review } from '../models/index.js';
import { eligibleDrivers } from '../services/dispatch.js';
import { validPoint, insidePolygon } from '../utils/geo.js';
import { pickupEstimate } from "../services/pickupEstimate.js";
import { customerCanTrack, freshDriverFix } from '../services/customerRideView.js';
import { sendDriverDocument } from '../services/driverFiles.js';
const {Op} = _pkg_sequelize;




const statuses={arrive:['ASSIGNED'],start:['ASSIGNED','ARRIVING'],finish:['IN_PROGRESS'],cancel:['REQUESTED','SEARCHING','OFFERED','NO_DRIVER','ASSIGNED','ARRIVING']};
async function assertRead(req,ride){if(!ride)fail(404,'Trip not found');if(req.user.role==='CUSTOMER'&&ride.customerId!==req.user.id)fail(403,'Not your trip');if(req.user.role==='DRIVER'&&!await RideDriver.count({where:{rideId:ride.id,driverId:req.user.id}})&&ride.assignedDriverId!==req.user.id)fail(403,'Not assigned to your trip');if(req.user.role==='ADMIN')branchGuard(req,ride.branchId)}
async function isAssigned(ride,user){return user.role==='DRIVER'&&(ride.assignedDriverId===user.id||await RideDriver.count({where:{rideId:ride.id,driverId:user.id,status:'ASSIGNED'}})>0)}
async function changeEvent(req,ride,event,message=''){await RideEvent.create({rideId:ride.id,actorId:req.user.id,event,message});emitRide(ride);await notifyRide(ride)}
const serializeRide=ride=>{
  const {startOtpHash,bookingRequestHash,bookingRequestKey,...data}=ride.toJSON();
  return data;
};
const scopedRequest = async(req,key,hash,transaction) => {
  const found=await Ride.findOne({where:{createdBy:req.user.id,bookingRequestKey:key},transaction});
  if (found && hash && found.bookingRequestHash!==hash) fail(409,'This request key already belongs to a different booking','BOOKING_KEY_CONFLICT');
  return found;
};
export const bookingRequest = wrap(async(req,res)=>{
  const key=bookingKey(req);
  if (!key) fail(400,'Booking request key required');
  const ride=await scopedRequest(req,key);
  if (!ride) fail(404,'No confirmed booking for this request key');
  res.json({ride:serializeRide(ride)});
});
export const bookingOptions = wrap(async(req,res)=>{
  const branchId=positive(req.query.branchId,'branch ID');
  branchGuard(req,branchId);
  const branch=await Branch.findByPk(branchId);
  if (!branch?.active) fail(404,'Branch unavailable');
  const vehicles=await Vehicle.findAll({where:{branchId,active:true,verification:'APPROVED',vehicleStatus:'AVAILABLE'},attributes:['type']});
  const categories=[...new Set(vehicles.map(v=>v.type))];
  const openDestinationCategories=[];
  if (process.env.OPEN_DESTINATION_ENABLED==='true' && branch.polygon?.length>=3){
    for (const category of categories) if (openTariff((await getConfig(branchId,'LOCAL',category))?.openDestination))
      openDestinationCategories.push(category);
  }
  res.json({categories,openDestinationCategories,driverRentCatalog});
});

export const quote = wrap(async (req, res) => {
  const result = await buildQuote(req, req.body);
  await priceRewards(req.user.role==='CUSTOMER'?req.user.id:null,req.body,result);
  let fleetSeats = null;
  if (['LOCAL', 'LOCAL_PACKAGE', 'OUTSTATION'].includes(result.estimate.service) && req.body.vehicleType) {
    const seatsWhere = {
      branchId: result.branchId, type: req.body.vehicleType, active: true,
      verification: 'APPROVED', seats: {[Op.between]: [2, 80]},
    };
    const [minimum, maximum] = await Promise.all([
      Vehicle.min('seats', {where: seatsWhere}),
      Vehicle.max('seats', {where: seatsWhere}),
    ]);
    if (Number(minimum) >= 2 && Number(maximum) >= Number(minimum)) {
      fleetSeats = {minimum: Number(minimum), maximum: Number(maximum)};
    }
  }
  res.json({
    quoteToken:issueQuote(req.user.id,req.body,result),
    expiresAt:new Date(Date.now()+5*60000),
    availability:await quoteAvailability(req.body,result),
    branchId: result.branchId, distanceKm: result.route.distanceKm, billableKm: result.estimate.billedKm,
    depotDistance: result.estimate.depotDistance || null,
    durationMinutes: result.estimate.depotDistance?.passengerDurationMinutes ?? result.route.durationMinutes,
    estimate: result.estimate, overviewPolyline: result.route.overviewPolyline, fleetSeats,
  });
});
async function quoteAvailability(body,result){
  const schedule=bookingSchedule(body);
  if (body.scheduledAt && schedule.scheduledAt.getTime()>Date.now()+15*60000)
    return {status:'SCHEDULED',eligibleDrivers:null};
  const candidates=await eligibleDrivers({
    id:0,branchId:result.branchId,service:result.estimate.service,pickup:body.pickup,
    vehicleType:body.vehicleType,customerVehicle:body.customerVehicle,scheduledAt:schedule.scheduledAt
  });
  const requested=result.estimate.service==='VALET' ? Number(body.requiredDrivers ?? 1) : 1;
  return {status:candidates.length>=requested?'DRIVERS_AVAILABLE':'NO_DRIVERS_NOW',eligibleDrivers:candidates.length};
}

export const create = wrap(async (req, res) => {
  const operator = ['SUPER_ADMIN', 'ADMIN'].includes(req.user.role);
  const service = req.body.service;
  const branchId = positive(req.body.branchId, 'branch ID');
  if (req.user.role === 'DRIVER') fail(403, 'Drivers cannot book rides');
  if (req.user.role === 'CUSTOMER' && req.body.forceManualRoute) fail(403, 'Distance cannot be overridden');
  if (operator) branchGuard(req, branchId);

  const key=bookingKey(req);
  const hash=key ? digest(bookingPayload(req.body)) : null;
  const replay=key && await scopedRequest(req,key,hash);
  if (replay) return res.status(200).json({ride:serializeRide(replay),replayed:true});
  const paymentPreference=req.body.paymentPreference ?? 'CASH';
  if (!['CASH','RAZORPAY','WALLET'].includes(paymentPreference)) fail(400,'Choose Cash, Razorpay or Wallet');
  if (registrationOnlyUser(req.user) && paymentPreference !== 'CASH') {
    fail(403, 'Use cash until your customer account can be recovered securely.');
  }
  if(paymentPreference==='WALLET'&&req.user.role!=='CUSTOMER')fail(403,'Only the customer can reserve wallet funds');
  if (req.body.bookingFor!=null && !['MYSELF','OTHERS'].includes(req.body.bookingFor)) fail(400,'Choose who is travelling');
  const {scheduledAt,returnAt}=bookingSchedule(req.body);
  if (key && service==='OUTSTATION' && req.body.tripMode==='ROUND_TRIP' && (!req.body.scheduledAt || !returnAt))
    fail(400,'Choose departure and return times for a round trip');
  const result=await buildQuote(req,req.body);
  if (result.estimate.convertedFrom) fail(409,'This route requires Outstation pricing. Confirm the service change and review a new fare.','CONVERSION_REQUIRED');
  const checkQuote=key || req.body.quoteToken || req.body.openDestination || result.stops.length || req.body.couponCodes?.length || req.body.rewardPoints;
  if(!rewardsEnabled() && checkQuote && !req.body.couponCodes?.length && !req.body.rewardPoints)
    assertQuote(req.body.quoteToken,req.user.id,req.body,result);
  const requiredDrivers = service === 'VALET' ? num(req.body.requiredDrivers ?? 1, 'required drivers', 1) : 1;
  const guestName = String(req.body.guestName || '').trim().slice(0, 140);
  const guestMobile = String(req.body.guestMobile || '').trim() ? checkMobile(req.body.guestMobile) : null;
  if (req.body.passengerNoPhone === true && guestMobile) fail(400,'Remove passenger mobile number when selecting passenger has no phone');
  if (req.body.bookingFor === 'OTHERS' && guestName.length<2) fail(400,'Enter the passenger name');
  if (req.body.bookingFor === 'OTHERS' && !guestMobile && req.body.passengerNoPhone !== true) fail(400,'For another passenger, enter their phone or explicitly select passenger has no phone');
  let linkedCustomer = null;
  if (operator && req.body.customerId) {
    try {
      const info = await scopedCustomer(req, req.body.customerId);
      linkedCustomer = info.user;
    } catch (error) {
      // A branch can accept an app user from another branch only when the
      // passenger presents the exact registered mobile number.
      if (error.status !== 404 || !guestMobile || req.user.role !== 'ADMIN' || !hasPermission(req.user,'customers.view')) throw error;
      const external = await User.findByPk(positive(req.body.customerId, 'customer ID'));
      if (!external || external.role !== 'CUSTOMER' || !sameMobile(external.mobile, guestMobile)) throw error;
      linkedCustomer = external;
    }
    if (!linkedCustomer.active) fail(409, 'Customer account is inactive');
  }
  if (operator && !linkedCustomer && guestName.length < 2) fail(400, 'Enter the walk-in customer name or select an existing customer');
  if (operator && !linkedCustomer && guestMobile && await findCustomerByPhone(guestMobile)) {
    const concurrent=key && await scopedRequest(req,key,hash);
    if (concurrent) return res.status(200).json({ride:serializeRide(concurrent),replayed:true});
    fail(409, 'This mobile belongs to an existing account. Select the existing customer before booking to prevent duplicates.');
  }
  const hasDestination=['LOCAL','LOCAL_PACKAGE','OUTSTATION'].includes(service) && !req.body.openDestination;

  const data = {
    branchId,
    customerId: operator ? linkedCustomer?.id || null : req.user.id,
    guestName: guestName || linkedCustomer?.name || null,
    guestMobile: guestMobile || linkedCustomer?.mobile || null,
    service: result.estimate.service,
    tripMode: req.body.tripMode || 'ONE_WAY',
    packageId: service==='LOCAL_PACKAGE' ? req.body.packageId : null,
    vehicleType: service==='DRIVER_RENT'?req.body.customerVehicle?.category:(req.body.vehicleType || null),
    customerVehicle: service==='DRIVER_RENT'?{
      category:String(req.body.customerVehicle?.category||''),
      brand:String(req.body.customerVehicle?.brand||'').trim().slice(0,90),
      model:String(req.body.customerVehicle?.model||'').trim().slice(0,90),
      registration:String(req.body.customerVehicle?.registration||'').trim().slice(0,30),
      notes:String(req.body.customerVehicle?.notes||'').trim().slice(0,500),
    }:null,
    requiredDrivers,
    pickup: req.body.pickup,
    dropoff: hasDestination ? req.body.dropoff : null,
    pickupAddress: String(req.body.pickupAddress || '').slice(0, 1000),
    dropoffAddress: hasDestination ? String(req.body.dropoffAddress || '').slice(0, 1000) : null,
    distanceKm: result.route.distanceKm,
    depotEmptyPickupKm: result.estimate.depotDistance?.emptyPickupKm ?? null,
    depotPassengerKm: result.estimate.depotDistance?.passengerKm ?? null,
    depotEmptyReturnKm: result.estimate.depotDistance?.emptyReturnKm ?? null,
    depotBillableKm: result.estimate.depotDistance?.billableKm ?? null,
    depotDistanceStatus: result.estimate.depotDistance?.status ?? null,
    durationMinutes: result.route.durationMinutes,
    scheduledAt,
    returnAt,
    stops: result.stops,
    paymentPreference,
    bookingRequestKey:key,
    bookingRequestHash:hash,
    openDestination:req.body.openDestination===true,
    status: 'REQUESTED',
    quote: {
      estimate: result.estimate,
      overviewPolyline: result.route.overviewPolyline,
      originalService: service,
      scheduledBooking: Boolean(req.body.scheduledAt),
      pricingVersionDate: new Date().toISOString()
    },
    estimatedFare: result.estimate.total,
    startOtpHash: null,
    createdBy: req.user.id,
    notes: req.body.notes || null,
    metadata: { scheduleUtc:{scheduledAt:scheduledAt.toISOString(),returnAt:returnAt?.toISOString()??null},
      settlementMode:'CUSTOMER_ROUTE', bookingChannel: operator ? req.user.role : 'APP', passengerNoPhone: (operator || req.body.bookingFor === 'OTHERS') && req.body.passengerNoPhone === true, bookedForOthers: req.body.bookingFor === 'OTHERS' }
  };
  if (['LOCAL', 'LOCAL_PACKAGE', 'OUTSTATION'].includes(service) && !data.vehicleType) fail(400, 'Vehicle category required');
  let ride, replayed=false;
  try {
    ride = await walletTransaction(async transaction => {
    if (operator && !linkedCustomer) {
      // Walk-in booking without a phone is supported. It gets a reusable customer ID
      // and can be chosen by an operator for the customer's next visit.
      const newCustomer = await User.create({ name: guestName, mobile: guestMobile, role: 'CUSTOMER', branchId: null, active: true }, { transaction });
      await CustomerProfile.create({ userId: newCustomer.id, branchId, createdVia: req.user.role, createdBy: req.user.id }, { transaction });
      data.customerId = newCustomer.id;
    }
    const priced=structuredClone(result);
    const customer=req.user.role==='CUSTOMER'?req.user.id:null;
    if(customer && rewardsEnabled()){
      await lockCustomer(customer,transaction);
      const previous=key && await scopedRequest(req,key,hash,transaction);
      if(previous){replayed=true;return previous}
    }
    await priceRewards(customer,req.body,priced,transaction);
    if(rewardsEnabled() && checkQuote)assertQuote(req.body.quoteToken,req.user.id,req.body,priced);
    const record = await Ride.create({...data,estimatedFare:priced.estimate.total,
      quote:{...data.quote,estimate:priced.estimate}}, { transaction });
    await commitRewards(record,priced.estimate.promotion,transaction);
    if(paymentPreference==='WALLET'&&priced.estimate.total>0)await reserveRide(record,priced.estimate.total,transaction);
    await RideEvent.create({rideId:record.id,actorId:req.user.id,event:'BOOKING_CREATED',message:''},{transaction});
    return record;
    });
  } catch (error) {
    if (key && error instanceof _pkg_sequelize.UniqueConstraintError) {
      const concurrent=await scopedRequest(req,key,hash);
      if (concurrent) return res.status(200).json({ride:serializeRide(concurrent),replayed:true});
    }
    throw error;
  }
  if(replayed)return res.status(200).json({ride:serializeRide(ride),replayed:true});
  emitRide(ride);
  if (operator) await audit(req, req.body.forceManualRoute ? 'TRIP_CREATED_MANUAL_ROUTE' : 'TRIP_CREATED', 'Ride', ride.id, null, { customerId: ride.customerId, estimatedFare: ride.estimatedFare });
  if (scheduledAt.getTime() <= Date.now() + 15 * 60000) dispatch(ride.id).catch(error => console.error('Dispatch failed:', error));
  res.status(201).json({ride:serializeRide(ride)});
});
function routeUpdateBody(ride,body){
  if(ride.quote?.estimate?.promotion?.totalDiscountPaise)fail(409,'Cancel and rebook to change a discounted ride');
  return {branchId:ride.branchId,service:ride.service,pickup:ride.pickup,dropoff:body.dropoff,stops:body.stops,
    dropoffAddress:String(body.dropoffAddress||'').slice(0,1000), vehicleType:ride.vehicleType,packageId:ride.packageId,
    tripMode:ride.tripMode,scheduledAt:ride.scheduledAt && ride.scheduledAt>new Date()?ride.scheduledAt.toISOString():null,
    returnAt:ride.returnAt?.toISOString()??null, revision:ride.routeRevision, rideId:ride.id};
}
async function routeChange(req,ride){
  await assertRead(req,ride);
  if (req.user.role!=='CUSTOMER'||!editableStatuses.includes(ride.status)||ride.openDestination||
      !['LOCAL','LOCAL_PACKAGE','OUTSTATION'].includes(ride.service)) fail(409,'This ride cannot change its route');
  const reason=String(req.body.reason||'').trim().slice(0,500);
  if (reason.length<6) fail(400,'Enter a reason for the new route');
  const draft={...routeUpdateBody(ride,req.body),reason};
  const result=await buildQuote(req,draft);
  if (result.estimate.convertedFrom) fail(409,'Cancel and rebook as Outstation to accept the service change');
  return {draft,result};
}
export const quoteRouteChange=wrap(async(req,res)=>{
  const ride=await Ride.findByPk(positive(req.params.id));
  const {draft,result}=await routeChange(req,ride);
  res.json({previousFare:Number(ride.estimatedFare),total:result.estimate.total,distanceKm:result.route.distanceKm,
    routeRevision:ride.routeRevision,quoteToken:issueQuote(req.user.id,draft,result)});
});
export const confirmRouteChange=wrap(async(req,res)=>{
  const id=positive(req.params.id);
  const initial=await Ride.findByPk(id);
  const {draft,result}=await routeChange(req,initial);
  assertQuote(req.body.quoteToken,req.user.id,draft,result);
  const ride=await walletTransaction(async transaction=>{
    const row=await Ride.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE});
    await assertRead(req,row);
    if (!editableStatuses.includes(row.status)||row.routeRevision!==draft.revision) fail(409,'The booking changed. Request another route quote');
    const previous={dropoff:row.dropoff,stops:row.stops,quote:row.quote,estimatedFare:Number(row.estimatedFare),revision:row.routeRevision};
    const dep=result.estimate.depotDistance;
    if(row.paymentPreference==='WALLET')await resizeRideHold(row,result.estimate.total,transaction);
    await row.update({dropoff:draft.dropoff,dropoffAddress:draft.dropoffAddress,stops:result.stops,routeRevision:row.routeRevision+1,
      quote:{...row.quote,estimate:{...result.estimate,promotion:row.quote?.estimate?.promotion ? {...row.quote.estimate.promotion,basePaise:paise(result.estimate.total)} : undefined},overviewPolyline:result.route.overviewPolyline,
        previousEstimatedFare:previous.estimatedFare,routeChangeReason:draft.reason},
      estimatedFare:result.estimate.total,distanceKm:result.route.distanceKm,durationMinutes:result.route.durationMinutes,
      depotEmptyPickupKm:dep?.emptyPickupKm??null,depotPassengerKm:dep?.passengerKm??null,depotEmptyReturnKm:dep?.emptyReturnKm??null,
      depotBillableKm:dep?.billableKm??null,depotDistanceStatus:dep?.status??null},{transaction});
    await RideEvent.create({rideId:id,actorId:req.user.id,event:'CUSTOMER_ROUTE_APPROVED',message:draft.reason,
      payload:{previous,newFare:result.estimate.total,revision:row.routeRevision}},{transaction});
    return row;
  });
  emitRide(ride);
  res.json(serializeRide(ride));
});
export const list =wrap(async(req,res)=>{let where={};const u=req.user;if(u.role==='CUSTOMER')where.customerId=u.id;
 if(u.role==='ADMIN')where.branchId=u.branchId;
 if(u.role==='DRIVER'){const ids=(await RideDriver.findAll({where:{driverId:u.id},attributes:['rideId']})).map(x=>x.rideId);where.id={[Op.in]:ids}}
 if(req.query.status)where.status=req.query.status;if(req.query.service)where.service=req.query.service;
 if(u.role==='CUSTOMER' && req.query.active==='true') {
  where.status = {[Op.in]: ['REQUESTED', 'SEARCHING', 'OFFERED', 'NO_DRIVER', 'ASSIGNED', 'ARRIVING', 'IN_PROGRESS']};
  where[Op.or] = [{scheduledAt: null}, {scheduledAt: {[Op.lte]: new Date(Date.now() + 15 * 60_000)}}];
 }
 if(req.query.branchId&&u.role==='SUPER_ADMIN')where.branchId=positive(req.query.branchId);
 let rows=await Ride.findAll({where,order:[['id','DESC']],limit:300});res.json(rows.map(serializeRide))});
export const one = wrap(async (req, res) => {
  const ride = await Ride.findByPk(positive(req.params.id));
  await assertRead(req, ride);
  const data = serializeRide(ride);
  const [charges, events, payments, driver, vehicle, customer, review] = await Promise.all([
    RideCharge.findAll({where: {rideId: ride.id}}),
    RideEvent.findAll({where: {rideId: ride.id}, order: [['id', 'DESC']], limit: 100}),
    Payment.findAll({where: {rideId: ride.id}}),
    ride.assignedDriverId ? User.findByPk(ride.assignedDriverId) : null,
    ride.vehicleId ? Vehicle.findByPk(ride.vehicleId) : null,
    ride.customerId ? User.findByPk(ride.customerId) : null,
    ride.status === 'COMPLETED' && req.user.role === 'CUSTOMER'
      ? Review.findOne({where: {rideId: ride.id, customerId: req.user.id}, attributes: ['rating', 'comment']})
      : null,
  ]);
  res.json({
    ...data, charges, events, payments, review,
    customer: customer ? {id: customer.id, name: customer.name, mobile: customer.mobile} : null,
    driver: driver ? {name: driver.name, mobile: driver.mobile} : null,
    vehicle: vehicle ? {
      registration: vehicle.registration, brand: vehicle.brand, name: vehicle.name,
      variant: vehicle.variant, type: vehicle.type, seats: vehicle.seats
    } : null,
  });
});

async function trackingRide(req) {
  const ride = await Ride.findByPk(positive(req.params.id));
  await assertRead(req, ride);
  if (!customerCanTrack(ride, req.user)) fail(404, 'Assigned driver tracking is unavailable');
  return ride;
}

export const tracking = wrap(async (req, res) => {
  const ride = await trackingRide(req);
  const [duty, trip] = await Promise.all([
    DriverLocation.findOne({where: {driverId: ride.assignedDriverId, branchId: ride.branchId}}),
    ride.status === 'IN_PROGRESS' ? RideGpsSample.findOne({
      where: {rideId: ride.id, [Op.or]: [
        {source: 'DRIVER_PHONE', driverId: ride.assignedDriverId},
        ...(ride.vehicleId ? [{source: 'VEHICLE_GPS', vehicleId: ride.vehicleId}] : []),
      ]},
      order: [['observedAt', 'DESC']],
    }) : null,
  ]);
  const configured = Number(process.env.LOCATION_STALE_SECONDS || 120);
  const ttl = Number.isFinite(configured) && configured > 0 ? Math.min(configured, 120) : 120;
  const now = Date.now();
  const fixes = [
    freshDriverFix(duty, now, ttl),
    freshDriverFix(trip ? {lat: trip.lat, lng: trip.lng, accuracy: trip.accuracyM, reportedAt: trip.observedAt} : null, now, ttl),
  ].filter(Boolean).sort((a, b) => b.reportedAt - a.reportedAt);
  res.set('Cache-Control', 'private, no-store');
  const fix = fixes[0];
  const estimate = await pickupEstimate(ride,fix);
  if (fix) {
    const current=await Ride.findByPk(ride.id);
    if (!customerCanTrack(current, req.user) || current.assignedDriverId!==ride.assignedDriverId ||
        !freshDriverFix(fix,Date.now(),ttl)) return res.json({location:null});
  }
  res.json({location: fix ? {...fix,...estimate} : null});
});

export const driverPhoto = wrap(async (req, res) => {
  const ride = await trackingRide(req);
  const profile = await DriverProfile.findOne({
    where: {userId: ride.assignedDriverId, verification: 'APPROVED'},
    attributes: ['documentFiles'],
  });
  const photo = profile?.documentFiles?.photo;
  if (!/^[a-f0-9]{40}\.(jpg|png|webp)$/.test(photo || '')) fail(404, 'Driver photo unavailable');
  await sendDriverDocument(res, ride.assignedDriverId, photo);
});

export const offers = wrap(async(req,res)=>{
 const offers=await RideOffer.findAll({where:{driverId:req.user.id,status:'PENDING',expiresAt:{[Op.gt]:new Date()}},order:[['id','DESC']],limit:50});
 const rows=await Ride.findAll({where:{id:{[Op.in]:offers.map(o=>o.rideId)}}});
 const lookup=new Map(rows.map(r=>[r.id,r]));
 res.json(offers.flatMap(o=>{const r=lookup.get(o.rideId);if(!r||!['OFFERED','ASSIGNED'].includes(r.status))return [];return [{...o.toJSON(),ride:{id:r.id,pickupAddress:r.pickupAddress,dropoffAddress:r.dropoffAddress,estimatedFare:r.estimatedFare,distanceKm:r.distanceKm,durationMinutes:r.durationMinutes}}]}));
});
export const offerResponse =wrap(async(req,res)=>{const result=await respond(positive(req.params.id),req.user.id,!!req.body.accept);res.json({accepted:result.accepted,ride:result.ride})});
export const eligibleForAssignment = wrap(async(req,res)=>{
 const ride=await Ride.findByPk(positive(req.params.id));if(!ride)fail(404,'Trip not found');branchGuard(req,ride.branchId);
 if(!['REQUESTED','SEARCHING','OFFERED','NO_DRIVER','ASSIGNED'].includes(ride.status))return res.json([]);
 if(await RideDriver.count({where:{rideId:ride.id,status:'ASSIGNED'}})>=ride.requiredDrivers)return res.json([]);
 const candidates=await eligibleDrivers(ride);
 const assigned=await RideDriver.findAll({where:{rideId:ride.id,status:'ASSIGNED'},attributes:['driverId']});
 const existing=new Set(assigned.map(d=>Number(d.driverId)));
 const result=[];
 for(const candidate of candidates){
  if(existing.has(Number(candidate.driverId)))continue;
  const driver=await User.findByPk(candidate.driverId,{attributes:['id','name']});
  const vehicle=candidate.vehicleId?await Vehicle.findByPk(candidate.vehicleId,{attributes:['id','registration','type']}):null;
  if(driver)result.push({id:driver.id,name:driver.name,vehicle:vehicle?{registration:vehicle.registration,type:vehicle.type}:null});
 }
 res.set('Cache-Control','private, no-store');res.json(result);
});
export const manualAssign =wrap(async(req,res)=>{const ride=await Ride.findByPk(positive(req.params.id));if(!ride)fail(404,'Trip not found');branchGuard(req,ride.branchId);if(!['REQUESTED','SEARCHING','OFFERED','NO_DRIVER','ASSIGNED'].includes(ride.status))fail(409,'Cannot assign this trip');const d=await User.findByPk(positive(req.body.driverId));if(!d||d.role!=='DRIVER'||d.branchId!==ride.branchId)fail(422,'Driver not in this branch');
 if(ride.service==='DRIVER_RENT'){const profile=await DriverProfile.findOne({where:{userId:d.id}});if(!profile||profile.kind!=='ACTING'||!profile.adminEnabled)fail(422,'Driver for Rent requires an active acting driver');if(ride.customerVehicle?.category&&Array.isArray(profile.rentCapabilities)&&profile.rentCapabilities.length&&!profile.rentCapabilities.includes(ride.customerVehicle.category))fail(422,'Acting driver cannot handle this customer vehicle class');}
 const assigned = await sequelize.transaction(async transaction => {
  const locked = await Ride.findByPk(ride.id, {transaction, lock: transaction.LOCK.UPDATE});
  if (!locked || !['REQUESTED','SEARCHING','OFFERED','NO_DRIVER','ASSIGNED'].includes(locked.status)) fail(409,'Cannot assign this trip');
  await User.findByPk(d.id,{transaction,lock:transaction.LOCK.UPDATE});
  const available=(await eligibleDrivers(locked,transaction)).find(x=>x.driverId===d.id);
  if(!available)fail(422,'Driver is not eligible, on shift, verified, or available');
  if (await RideDriver.count({where:{rideId:locked.id,driverId:d.id,status:'ASSIGNED'},transaction})) fail(409,'Already assigned');
  if (await RideDriver.count({where:{rideId:locked.id,status:'ASSIGNED'},transaction}) >= locked.requiredDrivers) fail(409,'All required drivers assigned');
  await RideOffer.update({status:'EXPIRED'},{where:{rideId:locked.id,status:'PENDING'},transaction});
  await RideDriver.create({rideId:locked.id,driverId:d.id,vehicleId:available.vehicleId},{transaction});
  await locked.update({assignedDriverId:locked.assignedDriverId||d.id,vehicleId:locked.vehicleId||available.vehicleId,status:'ASSIGNED'},{transaction});
  return locked;
 });
 await changeEvent(req,assigned,'MANUAL_ASSIGNMENT');
 await audit(req,'TRIP_MANUAL_ASSIGN','Ride',assigned.id,null,{driverId:d.id});
 await notifyRide(assigned);
 await notify(d.id,'Trip assigned',`Pickup: ${assigned.pickupAddress||'See trip details'}`,{rideId:assigned.id});
 res.json(assigned);
});
export const arrive = wrap(async (req,res) => {
 const ride = await Ride.findByPk(positive(req.params.id));
 await assertRead(req,ride);
 if (!await isAssigned(ride,req.user) && !['ADMIN','SUPER_ADMIN'].includes(req.user.role)) fail(403,'Only assigned driver can arrive');
 const [changed] = await Ride.update({status:'ARRIVING'},{where:{id:ride.id,status:{[Op.in]:statuses.arrive}}});
 if (!changed) fail(409,'Invalid trip status');
 await ride.reload();
 await changeEvent(req,ride,'DRIVER_ARRIVING');
 await notifyRide(ride);
 res.json(ride);
});
// START and END have distinct random, short-lived, one-use passenger OTPs.
// No-phone fallbacks require in-person attestation and are recorded against the actor.
async function lifecycleVerification(req, ride, stage, transaction) {
  const customer=ride.customerId?await User.findByPk(ride.customerId,{transaction}):null;
  const contact=passengerMobile(ride,customer);
  const admin=['SUPER_ADMIN','ADMIN'].includes(req.user.role);
  const body=req.body||{};
  if(body.adminOverride===true && !admin)fail(403,'Only an authorized operator may bypass a reachable passenger OTP');
  const bypass=validateAttestation({ride,payload:body,customerPhone:contact});
  if(bypass)return { method:bypass.type,reason:bypass.reason };
  const correct=await verifyAndConsumeOtp(ride.id,stage,body.otp,transaction);
  return correct?{method:'PASSENGER_OTP'}:{method:'INVALID_OTP'};
}
export const start=wrap(async(req,res)=>{
  const ride=await Ride.findByPk(positive(req.params.id));await assertRead(req,ride);
  if(!await isAssigned(ride,req.user)&&!['ADMIN','SUPER_ADMIN'].includes(req.user.role))fail(403,'Only assigned driver/operator can start');
  let verification;
  await sequelize.transaction(async transaction=>{
    const locked=await Ride.findByPk(ride.id,{transaction,lock:transaction.LOCK.UPDATE});
    if(!statuses.start.includes(locked.status))fail(409,'Trip is not ready to start');
    if (locked.service==='VALET' &&
      await RideDriver.count({where:{rideId:locked.id,status:'ASSIGNED'},transaction})<locked.requiredDrivers)
      fail(409,'Assign all requested valet drivers before starting the event');
    verification=await lifecycleVerification(req,locked,'START',transaction);
    if(verification.method==='INVALID_OTP')return; // commit failed-attempt count
    await locked.update({status:'IN_PROGRESS',startedAt:new Date()},{transaction});
    await RideEvent.create({rideId:locked.id,actorId:req.user.id,event:'TRIP_STARTED',payload:{verification}},{transaction});
  });
  if(verification.method==='INVALID_OTP')fail(403,'Incorrect OTP');
  await ride.reload();
  await audit(req,'TRIP_START_'+verification.method,'Ride',ride.id,null,{reason:verification.reason||null});
  emitRide(ride);
  await notifyRide(ride);
  res.json(ride);
});
export const finish=wrap(async(req,res)=>{
  const ride=await Ride.findByPk(positive(req.params.id));await assertRead(req,ride);
  if(!await isAssigned(ride,req.user)&&!['ADMIN','SUPER_ADMIN'].includes(req.user.role))fail(403,'Only assigned driver/operator can end');
  let verification, result;
  await sequelize.transaction(async transaction=>{
    const locked=await Ride.findByPk(ride.id,{transaction,lock:transaction.LOCK.UPDATE});
    if(locked.status!=='IN_PROGRESS')fail(409,'Trip not in progress');
    verification=await lifecycleVerification(req,locked,'END',transaction);
    if(verification.method==='INVALID_OTP')return;
    const endedAt=new Date();
    const metadata=typeof locked.metadata==='string'?JSON.parse(locked.metadata||'{}'):{...(locked.metadata||{})};
    if(req.body.actualDropoff!==undefined){
      if(!['ADMIN','SUPER_ADMIN'].includes(req.user.role))fail(403,'Only an operator can confirm changed final drop location');
      if(!validPoint(req.body.actualDropoff))fail(400,'Invalid actual drop location');
      const note=String(req.body.actualDropoffReason||'').trim();
      if(note.length<12)fail(400,'Explain the changed drop location (12+ characters)');
      await locked.update({actualDropoff:{lat:Number(req.body.actualDropoff.lat),lng:Number(req.body.actualDropoff.lng)}},{transaction});
      metadata.actualDropoffApprovedBy=req.user.id;
      metadata.actualDropoffReason=note;
    }
    if(req.body.actualKm!==undefined || req.body.odometerStartKm!==undefined || req.body.odometerEndKm!==undefined){
      if(!['ADMIN','SUPER_ADMIN'].includes(req.user.role))fail(403,'Only an operator can approve manually entered distance');
      const reason=String(req.body.manualReason||'').trim();if(reason.length<12)fail(400,'Enter an audit reason for manual odometer/distance');
      if(req.body.odometerStartKm!==undefined || req.body.odometerEndKm!==undefined){
        const begin=num(req.body.odometerStartKm,'starting odometer'),end=num(req.body.odometerEndKm,'ending odometer');
        if(end<begin||end-begin>5000)fail(400,'Invalid odometer readings');
        metadata.verifiedDistanceKm=end-begin;
        metadata.odometerStartKm=begin;metadata.odometerEndKm=end;
      }else metadata.verifiedDistanceKm=num(req.body.actualKm,'actual distance');
      metadata.distanceApprovedBy=req.user.id;
      metadata.manualDistanceReason=reason;
    }
    if (locked.openDestination) {
      if (!['ADMIN','SUPER_ADMIN'].includes(req.user.role)) fail(403,'An operator must verify the open trip before completion');
      const polygon=locked.quote?.estimate?.branchBoundarySnapshot;
      if (!validPoint(locked.actualDropoff) || !insidePolygon(locked.actualDropoff,polygon || []))
        fail(422,'Open destination requires an actual drop within the booked branch boundary');
      if (req.body.openRouteWithinBoundary!==true || !metadata.distanceApprovedBy ||
          !Number.isFinite(metadata.verifiedDistanceKm) || metadata.verifiedDistanceKm<0 || metadata.verifiedDistanceKm>5000)
        fail(422,'Verify passenger kilometres and confirm the passenger route stayed inside the branch');
      metadata.openRouteWithinBoundary=true;
    }
    await locked.update({status:'COMPLETED',endedAt,metadata},{transaction});
    await RideWaitInterval.update({endedAt},{where:{rideId:locked.id,endedAt:null,status:'PENDING'},transaction});
    await RideEvent.create({rideId:locked.id,actorId:req.user.id,event:'TRIP_COMPLETED',payload:{verification,manualDistance:metadata.verifiedDistanceKm??null}},{transaction});
    result=await recalculate(locked,transaction);
    if(result.depotDistance?.status==='REQUIRES_RETURN_ROUTE_REVIEW') {
      if(driverWalletEnabled())fail(409,'Resolve depot return route before wallet settlement');
    }
    await creditTrip(locked,transaction);
    await RideDriver.update({status:'COMPLETED'},{where:{rideId:locked.id,status:'ASSIGNED'},transaction});
  });
  if(verification.method==='INVALID_OTP')fail(403,'Incorrect OTP');
  await ride.reload();
  await audit(req,'TRIP_FINISHED_'+verification.method,'Ride',ride.id,null,{finalFare:ride.finalFare,distanceSource:result.timing?.distanceSource,reason:verification.reason||null});
  emitRide(ride);
  await notifyRide(ride);
  res.json(ride);
});
export const cancel = wrap(async (req, res) => {
  const rideId = positive(req.params.id);
  const cancellation = await walletTransaction(async transaction => {
    const ride = await Ride.findByPk(rideId, {transaction, lock: transaction.LOCK.UPDATE});
    await assertRead(req, ride);
    if (ride.status === 'CANCELLED') return {ride, changed: false};
    if (!statuses.cancel.includes(ride.status)) fail(409, 'Trip cannot be cancelled now');
    await cancelRewards(ride,transaction);
    if(ride.paymentPreference==='WALLET')await releaseRide(ride,transaction);
    const reason = String(req.body.reason || 'Cancelled').trim().slice(0, 500) || 'Cancelled';
    await ride.update({status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason}, {transaction});
    await RideOffer.update({status: 'EXPIRED'}, {where: {rideId, status: 'PENDING'}, transaction});
    await RideDriver.update({status: 'REMOVED'}, {where: {rideId, status: 'ASSIGNED'}, transaction});
    await RideEvent.create({rideId, actorId: req.user.id, event: 'TRIP_CANCELLED', message: reason}, {transaction});
    return {ride, changed: true};
  });
  if (cancellation.changed) {
    emitRide(cancellation.ride);
    await notifyRide(cancellation.ride);
  }
  const data = cancellation.ride.toJSON();
  delete data.startOtpHash;
  res.json(data);
});
export const charges =wrap(async(req,res)=>{const ride=await Ride.findByPk(positive(req.params.id));await assertRead(req,ride);if(!await isAssigned(ride,req.user)&&!['ADMIN','SUPER_ADMIN'].includes(req.user.role))fail(403,'Not assigned');if(!['IN_PROGRESS','COMPLETED'].includes(ride.status))fail(409,'Charges only during or after trips');
 const type=req.body.type;if(!['DRIVER_BETA','TOLL','PARKING','FOOD','HILL','WAITING','EXTRA_KM','OTHER'].includes(type))fail(400,'Invalid charge type');const amount=num(req.body.amount,'charge amount');if(amount>100000)fail(400,'Charge too large');
 if(type==='WAITING'&&ride.service==='LOCAL'&&Number(ride.quote?.estimate?.pricingSnapshot?.waitingPerMinute)>0)fail(409,'Local waiting is calculated from approved waiting intervals; do not add a second waiting charge');
 const approved=['ADMIN','SUPER_ADMIN'].includes(req.user.role);const charge=await RideCharge.create({rideId:ride.id,type,amount,note:String(req.body.note||'').slice(0,1000),createdBy:req.user.id,status:approved?'APPROVED':'PENDING',approvedBy:approved?req.user.id:null});if(approved&&ride.status==='COMPLETED')await recalculate(ride);await audit(req,'CHARGE_ADDED','RideCharge',charge.id,null,{type,amount,status:charge.status});res.status(201).json(charge)});
export const approveCharge =wrap(async(req,res)=>{const charge=await RideCharge.findByPk(positive(req.params.chargeId));if(!charge)fail(404,'Charge missing');const ride=await Ride.findByPk(charge.rideId);branchGuard(req,ride.branchId);await charge.update({status:req.body.approve?'APPROVED':'REJECTED',approvedBy:req.user.id});if(ride.status==='COMPLETED')await recalculate(ride);await audit(req,'CHARGE_REVIEW','RideCharge',charge.id);res.json(charge)});
export const redispatch =wrap(async(req,res)=>{const ride=await Ride.findByPk(positive(req.params.id));if(!ride)fail(404,'Trip missing');branchGuard(req,ride.branchId);await dispatch(ride.id);res.json(await Ride.findByPk(ride.id))});
