import {finalFinance,frozenSettlement} from '../finance/service.js';
import { syncRideRewards } from "./rewards.js";
import { RideCharge, Payment } from '../models/index.js';
import { openFare } from './bookingTerms.js';
import { quoteFare } from './fare.js';
import { paise, rupees } from './paise.js';
import { money } from '../utils/http.js';
import { tripTiming, resolveDistance } from './rideTiming.js';
import { localWaitingFare } from './tripTimingMath.js';
import { DEPOT_MODE, finalizedDepotJourney } from './depotDistance.js';
import { selectOutstationPlan } from '../utils/outstationPlans.js';

const object = v => { if (typeof v === 'string') { try { v=JSON.parse(v); } catch { return {}; } } return v && typeof v==='object' && !Array.isArray(v) ? v : {}; };
export async function recalculate(ride, transaction,actorId=null) {
  if(ride.phase2SnapshotId)return frozenSettlement(ride,transaction);
  const tariffEstimate=structuredClone(ride.quote?.estimate||{});
  if(tariffEstimate.invoice)tariffEstimate.total=tariffEstimate.tariffTotal;
  let finalTariff=tariffEstimate;
  const snapshot = object(ride.quote), estimate = {...object(snapshot.estimate)};
  if(estimate.invoice)estimate.total=estimate.tariffTotal;
  const metadata = object(ride.metadata);
  let baseFare = estimate.promotion ? estimate.promotion.basePaise/100 : Number(estimate.total ?? ride.estimatedFare ?? 0);
  let timing=null, distance=null, depotDistance=null, waitingFare=0;
  if (ride.startedAt && ride.endedAt) {
    timing = await tripTiming(ride);
    distance = resolveDistance(ride,timing,metadata);
    const cfg = object(estimate.pricingSnapshot);
    let fareDistance=distance.distanceKm;
    let mode=null;
    if (ride.service==='OUTSTATION' && estimate.depotDistance?.mode===DEPOT_MODE) {
      // Old ride.distanceKm is the planned outbound passenger leg; never add it
      // to another multiplier or confuse it with a full depot journey.
      depotDistance=await finalizedDepotJourney(ride,estimate.depotDistance,distance.distanceKm,distance.distanceSource);
      fareDistance=depotDistance.billableKm;
      mode=DEPOT_MODE;
    } else if (ride.service==='OUTSTATION') {
      // Historical snapshots retain their original multiplier behaviour.
      // Do not silently reprice trips created before this migration.
      mode='LEGACY_MULTIPLIER';
      const factor=ride.tripMode==='ROUND_TRIP'?Number(cfg.roundTripDistanceMultiplier??2):Number(cfg.oneWayDistanceMultiplier??1);
      if (factor>0 && distance.distanceSource!=='ROUTE_ESTIMATE') fareDistance=distance.distanceKm/factor;
    }
    const hours=metadata.settlementMode==='CUSTOMER_ROUTE' && ['OUTSTATION','LOCAL_PACKAGE'].includes(ride.service) && !metadata.distanceApprovedBy
      ? Number(estimate.hours||0) : timing.elapsedSeconds/3600;
    const f = quoteFare({
      service:ride.service,distanceKm:fareDistance,
      hours,
      tripMode:ride.tripMode,requiredDrivers:ride.requiredDrivers,
      packageData:estimate.packageSnapshot,config:cfg,
      depotDistance,distancePricingMode:mode,
      // Re-match against the BOOKING-TIME price-list when actual kilometres
      // cross a tier boundary; never use current newly-edited admin tariffs.
      outstationPlan: ride.service==='OUTSTATION' && mode===DEPOT_MODE
        ? selectOutstationPlan(estimate.outstationPlanScheduleSnapshot,
            fareDistance, Number(cfg.shortThresholdKm||100), ride.vehicleType || 'ALL', hours)
        : null,
    });
    finalTariff={...estimate,...f,components:{...f.components,boundaryCharge:estimate.components?.boundaryCharge||0,...(estimate.boundaryPickup&&!estimate.depotDistance?{emptyPickup:estimate.components?.emptyPickup||0}:{})}};
    baseFare=ride.openDestination && estimate.openDestination
      ? openFare(estimate.openDestination,distance.distanceKm,timing.elapsedSeconds/3600).total
      : money(f.total+Number(estimate.components?.boundaryCharge||0)+Number(estimate.boundaryPickup&&!estimate.depotDistance?estimate.components?.emptyPickup||0:0));
    if(ride.openDestination&&estimate.openDestination){const opened=openFare(estimate.openDestination,distance.distanceKm,timing.elapsedSeconds/3600);finalTariff={...estimate,components:{baseFare:opened.baseFare,extraKmFare:opened.extraKmFare,extraHourFare:opened.extraHourFare}};}
    if (ride.service==='OUTSTATION' && mode===DEPOT_MODE) {
      metadata.finalOutstationPlan=f.outstationPlanSnapshot||null;
      metadata.finalOutstationRateSource=f.outstationPlanSnapshot?'PLAN':'DEFAULT_BAND_RATE';
    }
    if (!ride.openDestination && ride.service==='LOCAL' && Number(cfg.waitingPerMinute)>0) {
      waitingFare=localWaitingFare(timing.approvedWaitingSeconds,cfg.waitingGraceMinutes,cfg.waitingPerMinute);
    }
  }
  const extras = await RideCharge.findAll({where:{rideId:ride.id,status:'APPROVED'},transaction});
  const extrasPaise=extras.reduce((sum,charge)=>sum+paise(charge.amount),0);
  const basePaise=paise(money(baseFare));
  const discount=Math.min(basePaise,estimate.promotion?.totalDiscountPaise||0);
  const financial=ride.status==='COMPLETED'?await finalFinance(ride,{tariffEstimate:{...finalTariff,depotDistance:depotDistance||finalTariff.depotDistance},waiting:money(waitingFare),extras,elapsedSeconds:timing?.elapsedSeconds??null},transaction,actorId):null;
  const totalPaise=financial?paise(financial.calculation.finalCustomerPayable):basePaise-discount+paise(money(waitingFare))+extrasPaise;
  const total=Number(rupees(totalPaise));
  const payments=await Payment.findAll({where:{rideId:ride.id,status:'SUCCESS'},transaction});
  const paidPaise=payments.reduce((sum,p)=>sum+Math.max(0,paise(p.amount)-Number(p.refundedPaise||0)),0);
  const paid=Number(rupees(paidPaise));
  const timingDetails=timing?{
    ...timing,...distance,
    ...(depotDistance?{depotDistance, distanceKm:depotDistance.billableKm,
      distanceSource:depotDistance.passengerDistanceSource,
      provisional:depotDistance.status==='PROVISIONAL'||depotDistance.status==='REQUIRES_RETURN_ROUTE_REVIEW'}:{}),
    baseFare,waitingFare,approvedExtras:Number(rupees(extrasPaise)),calculatedAt:new Date().toISOString(),
  }:metadata.timing;
  const update={
    ...(financial?{phase2SnapshotId:financial.id}:{}),
    finalFare:rupees(totalPaise),
    metadata:{...metadata,timing:timingDetails,
      ...(depotDistance?.status==='PASSENGER_VERIFIED_EMPTY_LEGS_ESTIMATED'||depotDistance?.status==='PROVISIONAL'||depotDistance?.status==='UPDATED_DROP_ROUTE' ? {
        depotReturnRoute:depotDistance.returnDropoff?{dropoff:depotDistance.returnDropoff,km:depotDistance.emptyReturnKm}:null,
      }:{}),
    },
    paymentStatus:paidPaise>=totalPaise&&(totalPaise>0||discount>0)?'PAID':paidPaise>0?'PARTIAL':'UNPAID',
  };
  if (depotDistance) Object.assign(update,{
    depotEmptyPickupKm:depotDistance.emptyPickupKm,
    depotPassengerKm:depotDistance.passengerKm,
    depotEmptyReturnKm:depotDistance.emptyReturnKm,
    depotBillableKm:depotDistance.billableKm,
    depotDistanceStatus:depotDistance.status,
  });
  await ride.update(update,{transaction});
  await syncRideRewards(ride,total,transaction);
  return {invoice:financial?.calculation||null,total,paid,outstanding:Number(rupees(Math.max(0,totalPaise-paidPaise))),timing:timingDetails,depotDistance};
}
