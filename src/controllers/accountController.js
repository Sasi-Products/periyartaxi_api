import {paymentPresentation} from '../phase1/paymentPresentation.js';
import {inputLanguage,requireLanguage,legacyLanguage} from '../utils/i18n.js';
import {audit} from '../services/audit.js';
import crypto from 'node:crypto';
import { Op, QueryTypes } from 'sequelize';
import { AuditLog, Branch, CustomerProfile, CustomerSession, Ride, User, sequelize } from '../models/index.js';
import { findCustomerByPhone, sameMobile } from '../services/customerAccess.js';
import { sessionEvents } from '../services/customerSessions.js';
import { cachedPickupEta } from '../services/pickupEstimate.js';
import { sendSms } from '../services/sms.js';
import { wrap, fail, positive } from '../utils/http.js';
import { mobile } from '../utils/validate.js';

const rows=(sql,replacements,transaction)=>sequelize.query(sql,{type:QueryTypes.SELECT,replacements,transaction});
const query=(sql,replacements,transaction)=>sequelize.query(sql,{replacements,transaction});
const one=async(...args)=>(await rows(...args))[0];
const tx=fn=>sequelize.transaction({isolationLevel:'READ COMMITTED'},fn);
const text=(value,length)=>typeof value==='string'?value.trim().slice(0,length):'';
const categories=['BOOKING','PAYMENT','LOST_ITEM','CANCELLATION','OTHER','DELETE_ACCOUNT'];
const shareable=['ASSIGNED','ARRIVING','IN_PROGRESS'];

const https=value=>{
  try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href:null}
  catch{return null}
};
export const settings=wrap(async(_req,res)=>res.json({
  phone:/^\+?[1-9][0-9]{9,14}$/.test(process.env.SUPPORT_PHONE??'')?process.env.SUPPORT_PHONE:null,
  email:/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(process.env.SUPPORT_EMAIL??'')?process.env.SUPPORT_EMAIL:null,
  termsUrl:https(process.env.TERMS_URL),privacyUrl:https(process.env.PRIVACY_URL),
  rateUrl:https(process.env.RATE_APP_URL),sharingEnabled:Boolean(https(process.env.TRACKING_PUBLIC_ORIGIN))
}));

async function profile(user,t){
  const [details,prefs]=await Promise.all([
    CustomerProfile.findOne({where:{userId:user.id},transaction:t}),
    one('SELECT email,photo,ride_push,offers_push FROM customer_account_preferences WHERE user_id=:id',{id:user.id},t)
  ]);
  return {name:user.name,mobile:user.mobile ?? user.unverifiedMobile ?? null,verified:Boolean(details?.mobileVerifiedAt),
    registrationOnly:Boolean(user.unverifiedMobile && !user.mobile),
    preferredLanguage:user.preferredLanguage,language:legacyLanguage(user.preferredLanguage),email:prefs?.email??null,
    photo:prefs?.photo?.toString('base64')??null,ridePush:prefs?Boolean(prefs.ride_push):true,
    offersPush:prefs?Boolean(prefs.offers_push):false};
}
export const getProfile=wrap(async(req,res)=>res.json(await profile(req.user)));
export const updateProfile=wrap(async(req,res)=>{
  const body=req.body, name=text(body.name,140), email=text(body.email,254)||null;
  if(!name||(body.language===undefined&&body.preferredLanguage===undefined)||typeof body.ridePush!=='boolean'||typeof body.offersPush!=='boolean')
    fail(400,'Enter a name, language and notification preferences');
  if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'Enter a valid email address');
  const photo=body.photo===undefined?undefined:body.photo===null?null:Buffer.from(text(body.photo,360000),'base64');
  if(photo&&(![255,216,255].every((byte,index)=>photo[index]===byte)||photo.length>260000||
    photo[photo.length-2]!==255||photo[photo.length-1]!==217))fail(400,'Choose a JPEG smaller than 260 KB');
  const id=req.user.id;
  res.json(await tx(async t=>{
    const user=await User.findByPk(id,{transaction:t,lock:t.LOCK.UPDATE});
    const lang=inputLanguage(body)??(body.language==='OTHER'&&legacyLanguage(user.preferredLanguage)==='OTHER'?user.preferredLanguage:requireLanguage(body.language));
    await user.update({name,preferredLanguage:lang},{transaction:t});
    const [details]=await CustomerProfile.findOrCreate({where:{userId:id},defaults:{createdVia:'APP'},transaction:t});
    await details.update({preferredLanguage:legacyLanguage(lang)},{transaction:t});
    await query(`INSERT INTO customer_account_preferences (user_id,email,ride_push,offers_push)
      VALUES (:id,:email,:ridePush,:offersPush) ON DUPLICATE KEY UPDATE email=VALUES(email),ride_push=VALUES(ride_push),offers_push=VALUES(offers_push)`,
      {id,email,ridePush:body.ridePush,offersPush:body.offersPush},t);
    if(photo!==undefined)await query('UPDATE customer_account_preferences SET photo=:photo WHERE user_id=:id',{id,photo},t);
    return profile(user,t);
  }));
});

const otp=()=>String(crypto.randomInt(100000,1000000));
const codeHash=(id,purpose,code)=>crypto.createHmac('sha256',process.env.JWT_SECRET).update('change-mobile:'+id+':'+purpose+':'+code).digest('hex');
const compare=(a,b)=>crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const canonical=value=>{
  const raw=mobile(value);
  return /^\d{10}$/.test(raw)?'+91'+raw:raw.startsWith('+')?raw:'+'+raw;
};
function requireSession(req){
  if(!req.sessionId)fail(409,'Sign in again to verify a phone number change');
}
export const requestMobile=wrap(async(req,res)=>{
  requireSession(req);
  const oldMobile=req.user.mobile, newMobile=canonical(req.body.mobile), userId=req.user.id;
  if(!oldMobile||sameMobile(oldMobile,newMobile))fail(400,'Enter a different mobile number');
  const id=crypto.randomUUID(),old=otp(),next=otp();
  await tx(async t=>{
    const user=await User.findByPk(userId,{transaction:t,lock:t.LOCK.UPDATE});
    if(user.tokenVersion!==req.user.tokenVersion||user.mobile!==oldMobile)fail(409,'Sign in and try again');
    await query('DELETE FROM customer_mobile_changes WHERE user_id=:userId AND created_at<CURRENT_TIMESTAMP-INTERVAL 15 MINUTE',{userId},t);
    if(await findCustomerByPhone(newMobile,t))fail(409,'This number cannot be used');
    const recent=await one(`SELECT COUNT(*) AS n FROM customer_mobile_changes WHERE
      (user_id=:userId OR new_mobile=:newMobile) AND created_at > CURRENT_TIMESTAMP-INTERVAL 15 MINUTE`,{userId,newMobile},t);
    if(Number(recent.n)>=3)fail(429,'Wait before requesting more verification codes');
    await query('UPDATE customer_mobile_changes SET used_at=CURRENT_TIMESTAMP WHERE user_id=:userId AND used_at IS NULL',{userId},t);
    await query(`INSERT INTO customer_mobile_changes (id,user_id,session_id,old_mobile,new_mobile,old_code,new_code,expires_at)
      VALUES (:id,:userId,:session,:oldMobile,:newMobile,:oldCode,:newCode,CURRENT_TIMESTAMP+INTERVAL 5 MINUTE)`,
      {id,userId,session:req.sessionId,oldMobile,newMobile,oldCode:codeHash(id,'old',old),newCode:codeHash(id,'new',next)},t);
  });
  try{await sendSms(oldMobile,old);await sendSms(newMobile,next)}
  catch{await query('UPDATE customer_mobile_changes SET used_at=CURRENT_TIMESTAMP WHERE id=:id',{id});fail(503,'Verification messages could not be sent')}
  res.status(201).json({id});
});
export const changeMobile=wrap(async(req,res)=>{
  requireSession(req);
  const {id,oldCode,newCode}=req.body;
  if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id)||typeof oldCode!=='string'||typeof newCode!=='string'||
    !/^\d{6}$/.test(oldCode)||!/^\d{6}$/.test(newCode))fail(400,'Enter both six-digit codes');
  const userId=req.user.id;
  const changed=await tx(async t=>{
    const user=await User.findByPk(userId,{transaction:t,lock:t.LOCK.UPDATE});
    const row=await one(`SELECT * FROM customer_mobile_changes WHERE id=:id AND user_id=:userId AND session_id=:session
      AND used_at IS NULL AND expires_at>CURRENT_TIMESTAMP AND attempts<5 FOR UPDATE`,{id,userId,session:req.sessionId},t);
    if(!row||row.old_mobile!==user.mobile||user.tokenVersion!==req.user.tokenVersion)return false;
    await query('UPDATE customer_mobile_changes SET attempts=attempts+1 WHERE id=:id',{id},t);
    const oldOk=compare(row.old_code,codeHash(id,'old',oldCode));
    const newOk=compare(row.new_code,codeHash(id,'new',newCode));
    if(!oldOk||!newOk)return false;
    if(await findCustomerByPhone(row.new_mobile,t))fail(409,'This number cannot be used');
    await user.update({mobile:row.new_mobile,tokenVersion:user.tokenVersion+1},{transaction:t});
    const [details]=await CustomerProfile.findOrCreate({where:{userId},defaults:{createdVia:'APP'},transaction:t});
    await details.update({mobileVerifiedAt:new Date()},{transaction:t});
    await CustomerSession.update({revokedAt:new Date()},{where:{userId,revokedAt:null},transaction:t});
    await query('UPDATE customer_mobile_changes SET used_at=CURRENT_TIMESTAMP WHERE user_id=:userId AND used_at IS NULL',{userId},t);
    return true;
  });
  if(!changed)fail(422,'Codes are invalid or expired');
  sessionEvents.emit('user',userId);
  res.sendStatus(204);
});
export const bookings=wrap(async(req,res)=>{
  const filters={ALL:null,UPCOMING:['REQUESTED','SEARCHING','OFFERED','NO_DRIVER'],
    ACTIVE:shareable,COMPLETED:['COMPLETED'],CANCELLED:['CANCELLED']};
  const filter=req.query.filter??'ALL';
  if(!Object.hasOwn(filters,filter))fail(400,'Unknown booking filter');
  const where={customerId:req.user.id};
  if(filters[filter])where.status={[Op.in]:filters[filter]};
  if(req.query.before)where.id={[Op.lt]:positive(req.query.before)};
  const rides=await Ride.findAll({where,order:[['id','DESC']],limit:21,attributes:[
    'id','service','status','vehicleType','pickupAddress','dropoffAddress','scheduledAt','createdAt','estimatedFare','finalFare','paymentStatus'
  ]});
  res.json({rides:await paymentPresentation(rides.slice(0,20).map(r=>r.toJSON())), nextBefore:rides.length>20?rides[19].id:null});
});

const supportFields='id,ride_id AS rideId,category,message,status,reply,created_at AS createdAt,updated_at AS updatedAt';
export const listSupport=wrap(async(req,res)=>{
  const before=req.query.before?positive(req.query.before):4294967296;
  const where=req.staff?'(:branch IS NULL OR branch_id=:branch)':'user_id=:userId';
  const records=await rows(`SELECT ${supportFields}${req.staff?',user_id AS customerId,branch_id AS branchId':''}
    FROM customer_support_requests WHERE ${where} AND id < :before ORDER BY id DESC LIMIT 31`,
    {userId:req.user.id,before,branch:req.user.role==='ADMIN'?positive(req.user.branchId):null});
  const requests=records.slice(0,30);
  if(req.staff){
    const ids=key=>[...new Set(requests.map(r=>r[key]).filter(Boolean))];
    const [customers,rides,branches]=await Promise.all([
      User.findAll({where:{id:ids('customerId'),role:'CUSTOMER'},attributes:['id','name','mobile'],raw:true}),
      Ride.findAll({where:{id:ids('rideId'),...(req.user.role==='ADMIN'?{branchId:req.user.branchId}:{})},attributes:['id','customerId','service','pickupAddress','dropoffAddress'],raw:true}),
      Branch.findAll({where:{id:ids('branchId')},attributes:['id','name'],raw:true})
    ]);
    const map=rows=>new Map(rows.map(r=>[String(r.id),r]));
    const people=map(customers),bookings=map(rides),locations=map(branches);
    for(const r of requests){const customer=people.get(String(r.customerId)),ride=bookings.get(String(r.rideId));r.customerName=customer?.name||null;r.customerMobile=customer?.mobile||null;r.branchName=locations.get(String(r.branchId))?.name||null;if(ride&&Number(ride.customerId)===Number(r.customerId)){r.bookingService=ride.service;r.bookingRoute=[ride.pickupAddress,ride.dropoffAddress].filter(Boolean).join(' → ');}}
  }
  res.json({requests,nextBefore:records.length>30?records[29].id:null});
});
export const staffSupport=(req,_res,next)=>{req.staff=true;next()};
export const createSupport=wrap(async(req,res)=>{
  const category=req.body.category, userId=req.user.id, message=text(req.body.message,2000);
  const requestKey=req.get('Idempotency-Key');
  if(!categories.includes(category)||message.length<5||!requestKey||!/^[A-Za-z0-9_-]{16,64}$/.test(requestKey))
    fail(400,'Select a category and enter at least five characters');
  const rideId=req.body.rideId==null?null:positive(req.body.rideId);
  if(category==='DELETE_ACCOUNT'&&rideId)fail(400,'Use account settings to request deletion');
  const ride=rideId?await Ride.findOne({where:{id:rideId,customerId:userId},attributes:['id','branchId']}):null;
  if(rideId&&!ride)fail(404,'Booking unavailable');
  const request=await tx(async t=>{
    await User.findByPk(userId,{transaction:t,lock:t.LOCK.UPDATE});
    const prior=await one(`SELECT ${supportFields} FROM customer_support_requests WHERE user_id=:userId AND request_key=:requestKey`,{userId,requestKey},t);
    if(prior){
      if(prior.rideId!==rideId||prior.category!==category||prior.message!==message)fail(409,'This request reference has already been used');
      return prior;
    }
    const exists=category==='DELETE_ACCOUNT'&&await one(`SELECT ${supportFields} FROM customer_support_requests
      WHERE user_id=:userId AND category='DELETE_ACCOUNT' AND status IN ('OPEN','IN_REVIEW')`,{userId},t);
    if(exists)return exists;
    const [id]=await query(`INSERT INTO customer_support_requests (user_id,ride_id,branch_id,category,message,request_key)
      VALUES (:userId,:rideId,:branch,:category,:message,:requestKey)`,
      {userId,rideId,branch:ride?.branchId??null,category,message,requestKey},t);
    return one(`SELECT ${supportFields} FROM customer_support_requests WHERE id=:id`,{id},t);
  });
  res.status(201).json(request);
});
export const handleSupport=wrap(async(req,res)=>{
  const id=positive(req.params.id),status=req.body.status,reply=text(req.body.reply,2000)||null;
  if(!['OPEN','IN_REVIEW','CLOSED'].includes(status))fail(400,'Select a valid request status');
  const branch=req.user.role==='ADMIN'?positive(req.user.branchId):null;
  await tx(async t=>{
    const request=await one(`SELECT ${supportFields} FROM customer_support_requests
      WHERE id=:id AND (:branch IS NULL OR branch_id=:branch) FOR UPDATE`,{id,branch},t);
    if(!request)fail(404,'Request unavailable');
    await query('UPDATE customer_support_requests SET status=:status,reply=:reply,handled_by=:actor WHERE id=:id',
      {id,status,reply,actor:req.user.id},t);
    await AuditLog.create({actorId:req.user.id,action:'SUPPORT_UPDATED',entity:'SupportRequest',entityId:String(id),
      before:{status:request.status},after:{status,replyUpdated:reply!==request.reply},ip:req.ip},{transaction:t});
  });
  res.sendStatus(204);
});

const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const ownedActiveRide=async(req,t)=>{
  const ride=await Ride.findOne({where:{id:positive(req.params.id),customerId:req.user.id},transaction:t,lock:t?.LOCK.UPDATE});
  if(!ride||!shareable.includes(ride.status))fail(404,'No active booking available for sharing');
  return ride;
};
export const sharedState=wrap(async(req,res)=>{
  const ride=await ownedActiveRide(req);
  const row=await one(`SELECT MAX(expires_at) AS expiresAt FROM ride_share_links WHERE ride_id=:ride AND user_id=:user
    AND revoked_at IS NULL AND expires_at>CURRENT_TIMESTAMP`,{ride:ride.id,user:req.user.id});
  res.json({expiresAt:row.expiresAt,enabled:Boolean(https(process.env.TRACKING_PUBLIC_ORIGIN))});
});
export const startShare=wrap(async(req,res)=>{
  const configured=https(process.env.TRACKING_PUBLIC_ORIGIN);
  if(!configured)fail(503,'Trip sharing is unavailable');
  if(req.body.consent!==true)fail(400,'Confirm that you want to share this trip');
  const token=crypto.randomBytes(32).toString('base64url'), expiresAt=new Date(Date.now()+2*3600000);
  await tx(async t=>{
    const ride=await ownedActiveRide(req,t);
    const parameters={ride:ride.id,user:req.user.id,hash:digest(token),expiresAt};
    await query('UPDATE ride_share_links SET revoked_at=CURRENT_TIMESTAMP WHERE ride_id=:ride AND user_id=:user AND revoked_at IS NULL',parameters,t);
    await query('INSERT INTO ride_share_links (token_hash,ride_id,user_id,expires_at) VALUES (:hash,:ride,:user,:expiresAt)',parameters,t);
  });
  const url=new URL('/track',configured);
  url.hash=token;
  res.status(201).json({url:url.href,expiresAt});
});
export const revokeShare=wrap(async(req,res)=>{
  await query('UPDATE ride_share_links SET revoked_at=CURRENT_TIMESTAMP WHERE ride_id=:ride AND user_id=:user AND revoked_at IS NULL',
    {ride:positive(req.params.id),user:req.user.id});
  res.sendStatus(204);
});
export const publicTrip=wrap(async(req,res)=>{
  const token=req.body?.token;
  if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))fail(404,'Trip link unavailable');
  const ride=await one(`SELECT r.id,r.status,r.pickup,r.assigned_driver_id AS assignedDriverId,l.lat,l.lng,l.reported_at AS reportedAt
    FROM ride_share_links s JOIN rides r ON r.id=s.ride_id AND r.customer_id=s.user_id
    JOIN users u ON u.id=s.user_id AND u.active=TRUE
    LEFT JOIN driver_locations l ON l.driver_id=r.assigned_driver_id AND l.reported_at>=CURRENT_TIMESTAMP-INTERVAL 90 SECOND
      AND l.reported_at<=CURRENT_TIMESTAMP AND l.accuracy BETWEEN 0 AND 150
    WHERE s.token_hash=:hash AND s.revoked_at IS NULL AND s.expires_at>CURRENT_TIMESTAMP
      AND r.status IN ('ASSIGNED','ARRIVING','IN_PROGRESS') AND r.ended_at IS NULL`,{hash:digest(token)});
  if(!ride)fail(404,'Trip link unavailable');
  const pickup=typeof ride.pickup==='string'?JSON.parse(ride.pickup):ride.pickup;
  const estimate=ride.reportedAt?await cachedPickupEta({...ride,pickup}):null;
  res.json({status:ride.status,pickupEtaMinutes:Number.isFinite(estimate)?Math.max(1,Math.round(estimate)):null,vehicle:ride.reportedAt?{lat:Number(Number(ride.lat).toFixed(4)),lng:Number(Number(ride.lng).toFixed(4)),recordedAt:ride.reportedAt}:null});
});

import { SupportTicket, Assignment, Vehicle, DriverProfile, DriverShift, RideDriver } from "../models/index.js";
export const driverTickets=wrap(async(req,res)=>res.json({items:await SupportTicket.findAll({where:{userId:req.user.id},order:[['id','DESC']],limit:100})}));
export const createDriverTicket=wrap(async(req,res)=>{
 const subject=text(req.body.subject,140), message=text(req.body.message,2000);
 if(subject.length<3||message.length<5)fail(400,'Enter a subject and message');
 res.status(201).json(await SupportTicket.create({userId:req.user.id,subject,message}));
});
export const driverVehicles=wrap(async(req,res)=>{
 const assignments=await Assignment.findAll({where:{driverId:req.user.id,active:true,startsAt:{[Op.lte]:new Date()},endsAt:{[Op.gt]:new Date()}},attributes:['vehicleId']});
 res.json({items:await Vehicle.findAll({where:{id:{[Op.in]:assignments.map(a=>a.vehicleId)}},attributes:['id','registration','brand','name','type','verification']})});
});
export const deactivateDriver=wrap(async(req,res)=>{
 if(req.body.confirm!==true)fail(400,'Confirm account deactivation');
 await tx(async t=>{
 const user=await User.findByPk(req.user.id,{transaction:t,lock:t.LOCK.UPDATE});
 const p=await DriverProfile.findOne({where:{userId:user.id},transaction:t,lock:t.LOCK.UPDATE});
 if(!user.active||!p)fail(409,'Account unavailable');
 if(p.available)fail(409,'Go offline before deactivating your account');
 const links=await RideDriver.findAll({where:{driverId:user.id,status:'ASSIGNED'},transaction:t});
 if(await Ride.count({where:{status:{[Op.notIn]:['COMPLETED','CANCELLED','NO_DRIVER']},[Op.or]:[{assignedDriverId:user.id},{id:{[Op.in]:links.map(x=>x.rideId)}}]},transaction:t}))fail(409,'Complete your active trip first');
 await user.update({active:false,tokenVersion:user.tokenVersion+1},{transaction:t});
 await p.update({available:false,adminEnabled:false},{transaction:t});
 await DriverShift.update({active:false,endsAt:new Date()},{where:{driverId:user.id,active:true},transaction:t});
 await Assignment.update({active:false},{where:{driverId:user.id,active:true},transaction:t});
 await AuditLog.create({actorId:user.id,action:'DRIVER_SELF_DEACTIVATED',entity:'User',entityId:String(user.id),ip:req.ip},{transaction:t});
 });
 sessionEvents.emit('user',req.user.id);res.json({message:'Account deactivated; trip and financial history retained'});
});

export const updateLanguage=wrap(async(req,res)=>{const lang=inputLanguage(req.body)??requireLanguage(req.body.language);const before=req.user.preferredLanguage;await req.user.update({preferredLanguage:lang});await audit(req,'LANGUAGE_UPDATED','User',req.user.id,{preferredLanguage:before},{preferredLanguage:lang});res.json({preferredLanguage:lang});});
