import {fareProduct,minor as financialMinor,decimal as financialDecimal} from '../finance/engine.js';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { fail, money } from '../utils/http.js';
import { validPoint } from '../utils/geo.js';

const cab = ['LOCAL','LOCAL_PACKAGE','OUTSTATION'];
export const editableStatuses=['REQUESTED','SEARCHING','OFFERED','NO_DRIVER','ASSIGNED','ARRIVING'];

export function orderedStops(stops,service,open=false) {
  if (stops == null) return [];
  if (!Array.isArray(stops) || stops.length>5) fail(400,'Choose up to five stops');
  if (stops.length && (open || !cab.includes(service))) fail(422,'Stops require a taxi ride with a destination');
  return stops.map(stop=>{
    if (!validPoint(stop) || typeof stop.lat!=='number' || typeof stop.lng!=='number') fail(400,'Each stop needs valid map coordinates');
    return {lat:stop.lat,lng:stop.lng,address:String(stop.address||'').trim().slice(0,500)};
  });
}

export function openTariff(config,strict=false) {
  if (!config?.enabled) return null;
  const keys=['minimumFare','includedKm','includedHours','extraKm','extraHour'];
  const data=Object.fromEntries(keys.map(key=>[key,config[key]]));
  if (!keys.every(key=>typeof data[key]==='number' && Number.isFinite(data[key]) && data[key]>=0 && data[key]<=100000)
    || data.minimumFare<=0 || config.boundaryPolicy!=='LOCAL_ONLY') {
    if (strict) fail(422,'Set the full open-destination tariff and local-only policy');
    return null;
  }
  return {...data,boundaryPolicy:'LOCAL_ONLY'};
}

export function openFare(tariff,distanceKm=0,hours=0) {
  const components={baseFare:tariff.minimumFare,extraKmFare:fareProduct(tariff.extraKm,Math.max(0,distanceKm-tariff.includedKm)),
    extraHourFare:fareProduct(tariff.extraHour,Math.max(0,hours-tariff.includedHours)),boundaryCharge:0};
  return {...components,total:Number(financialDecimal(financialMinor(components.baseFare)+financialMinor(components.extraKmFare)+financialMinor(components.extraHourFare)))};
}

export function bookingSchedule(body) {
  for (const field of ['scheduledAt','returnAt']) if (body[field]!=null && body[field]!=='' &&
    (typeof body[field]!=='string' || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(body[field]))) fail(400,'Use an ISO timestamp with a timezone');
  const now=Date.now(), latest=now+180*86400000;
  const start=body.scheduledAt ? Date.parse(body.scheduledAt) : now;
  const end=body.returnAt ? Date.parse(body.returnAt) : null;
  if (!Number.isFinite(start) || start<now-60000 || start>latest) fail(400,'Choose a future pickup within 180 days');
  if (end!==null && (!Number.isFinite(end) || end<=start || end>latest || body.service!=='OUTSTATION' || body.tripMode!=='ROUND_TRIP'))
    fail(400,'Choose a round-trip return after pickup and within 180 days');
  return {scheduledAt:new Date(start),returnAt:end===null?null:new Date(end),hours:end===null?undefined:(end-start)/3600000};
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value==='object') return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
  return value;
}
export function digest(value) { return crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex'); }
export function bookingPayload(body) {
  const {quoteToken,...payload}=body;
  return payload;
}
export function bookingKey(req) {
  const key=req.get('Idempotency-Key');
  if (key==null) return null;
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) fail(400,'Invalid booking request key');
  return key;
}

function priced(result) {
  const {service,total,billedKm,pricingSnapshot,packageSnapshot,depotDistance,openDestination}=result.estimate;
  return digest({service,total,billedKm,pricingSnapshot,packageSnapshot,depotDistance,openDestination,
    financialConfigVersion:result.estimate.financialContext?.configVersionId,invoice:result.estimate.invoice,promotion:result.estimate.promotion,plan:result.estimate.outstationPlanScheduleSnapshot, boundary:result.estimate.branchBoundarySnapshot});
}
export function issueQuote(userId,payload,result) {
  return jwt.sign({kind:'booking-quote',userId,body:digest(bookingPayload(payload)),price:priced(result)},
    process.env.JWT_SECRET,{algorithm:'HS256',expiresIn:'5m'});
}
export function assertQuote(token,userId,payload,result) {
  let claims;
  try { claims=jwt.verify(token,process.env.JWT_SECRET,{algorithms:['HS256']}); }
  catch { fail(409,'Fare expired. Review a fresh quote before confirming.','QUOTE_EXPIRED'); }
  if (claims.kind!=='booking-quote' || claims.userId!==userId || claims.body!==digest(bookingPayload(payload)) || claims.price!==priced(result))
    fail(409,'The trip or fare changed. Review the updated estimate.','QUOTE_CHANGED');
}
