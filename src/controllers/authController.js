import bcrypt from "bcryptjs";
import Sequelize from 'sequelize';
import { stagingOtpEnabled, stagingOtpRequested, STAGING_HASH_PREFIX } from '../services/stagingOtpPolicy.js';
import { manualOtpEnabled, MANUAL_HASH_PREFIX, canonicalManualMobile } from '../services/manualCustomerOtpPolicy.js';
import { requestManualCustomerOtp, verifyManualCustomerOtp } from '../services/manualCustomerOtp.js';
import { registrationToastRequested, REGISTRATION_HASH_PREFIX } from '../services/registrationToastPolicy.js';
import { SUPPORT_LOGIN_PREFIX } from '../services/supportLoginOtpPolicy.js';
import { requestRegistrationToast, verifyRegistrationToast } from '../services/registrationToast.js';
const { Op } = Sequelize;
import crypto from "crypto";
import jwt from "jsonwebtoken";
import { User, Otp, CustomerSession, sequelize, DriverProfile, CustomerProfile } from "../models/index.js";
import { fail, wrap } from "../utils/http.js";
import { mobile, requireFields, only } from "../utils/validate.js";
import { sendSms } from "../services/sms.js";
import { findCustomerByPhone } from "../services/customerAccess.js";


import { openSession, rotateSession, sessionEvents } from '../services/customerSessions.js';
const sign=u=>jwt.sign({sub:u.id,ver:u.tokenVersion,role:u.role},process.env.JWT_SECRET,{expiresIn:process.env.JWT_EXPIRES_IN||'12h'});
const safe=u=>{const x=u.toJSON();delete x.passwordHash;return x};
export const login =wrap(async(req,res)=>{requireFields(req.body,['username','password']);const u=await User.findOne({where:{username:req.body.username,active:true}});if(!u?.passwordHash||!await bcrypt.compare(req.body.password,u.passwordHash))fail(401,'Incorrect credentials');res.json({token:sign(u),user:safe(u)})});
// Staging, manual and new-registration hashes must not be accepted by the normal SMS flow.
const otpHashScope = staging => staging
  ? { [Op.like]: `${STAGING_HASH_PREFIX}%` }
  : { [Op.and]: [{ [Op.notLike]: `${MANUAL_HASH_PREFIX}%` }, { [Op.notLike]: `${STAGING_HASH_PREFIX}%` }, { [Op.notLike]: `${REGISTRATION_HASH_PREFIX}%` }, { [Op.notLike]: `${SUPPORT_LOGIN_PREFIX}%` }, { [Op.notLike]: 'driver-otp:%' }, { [Op.notLike]: 'driver-demo-grant:%' }] };
function otpTestMode() {
  const local = process.env.CUSTOMER_OTP_DELIVERY === 'local_console';
  if (local && !(process.env.NODE_ENV === 'development' && process.env.OTP_DEV_MODE === 'true' && process.env.DB_HOST === '127.0.0.1' && process.env.DB_NAME === 'periyar_taxi_updated')) fail(503, 'Local console OTP unavailable');
  const staging = local || stagingOtpEnabled();
  if (stagingOtpRequested() && !staging) fail(503, 'Test OTP is unavailable on this server.', 'STAGING_OTP_DISABLED');
  return staging;
}
function otpMobile(value, staging) {
  const phone = mobile(value);
  if (!staging) return phone;
  const canonical = canonicalManualMobile(phone);
  if (!canonical) fail(400, 'Enter a valid Indian mobile number');
  return canonical;
}
export const otpRequest = wrap(async (req,res) => {
 if (req.get('X-OTP-Test-Token') !== undefined) fail(403,'Authorized OTP request was not routed');
  if (registrationToastRequested()) {
    res.set('Cache-Control','no-store');
    return res.json(await requestRegistrationToast(req.body.mobile));
  }
  const staging = otpTestMode(), m = otpMobile(req.body.mobile, staging);
  if(manualOtpEnabled()) { res.json(await requestManualCustomerOtp(m)); return; }
  const scope = { mobile:m, usedAt:null, codeHash:otpHashScope(staging) };
  const recent = await Otp.findOne({where:scope,order:[['createdAt','DESC'],['id','DESC']]});
  if(recent && Date.now()-new Date(recent.createdAt).getTime()<60_000) fail(429,'Wait 60 seconds before requesting another OTP');
  const ttl = staging ? 300 : Number(process.env.OTP_TTL_MINUTES||5)*60;
  const code = String(crypto.randomInt(100000,1000000));
  const hash = await bcrypt.hash(code,10);
  const record = await Otp.create({mobile:m,codeHash:staging ? STAGING_HASH_PREFIX+hash : hash,expiresAt:new Date(Date.now()+ttl*1000)});
  res.set('Cache-Control','no-store');
  if (staging) {
    if (process.env.CUSTOMER_OTP_DELIVERY === 'local_console') {
      console.log('[LOCAL CUSTOMER OTP]', m, code);
      res.json({message:'Local test OTP generated',expiresInSeconds:ttl});
    } else res.json({message:'Private test OTP generated',expiresInSeconds:ttl,devOtp:code});
    return;
  }
  try { await sendSms(m,code); } catch(e) { console.error('[CUSTOMER OTP] SMS failed',e.message); await record.destroy(); fail(503,'SMS delivery unavailable; configure provider'); }
  res.json({message:'If the mobile is reachable, an OTP has been sent',expiresInSeconds:ttl});
});
export const otpVerify = wrap(async (req,res) => {
 if (req.get('X-OTP-Test-Token') !== undefined) fail(403,'Authorized OTP request was not routed');
  if (registrationToastRequested()) {
    res.set('Cache-Control','no-store');
    return res.json(await verifyRegistrationToast(req.body.mobile,req.body.otp,req.body.name));
  }
  const staging = otpTestMode(), m = otpMobile(req.body.mobile, staging), code = String(req.body.otp || '');
  if (!/^\d{6}$/.test(code)) fail(400,'Enter six-digit OTP');
  if (manualOtpEnabled()) {
    const manual = await verifyManualCustomerOtp(m, code);
    if (!manual) fail(401,'Invalid or expired OTP','OTP_INVALID');
    const u = manual.user;
    res.json({ token: manual.token, refreshToken: manual.refreshToken,
      user: { id: u.id, name: u.name, mobile: u.mobile, role: u.role, active: u.active, tokenVersion: u.tokenVersion, preferredLanguage:u.preferredLanguage } });
    return;
  }
  const result=await sequelize.transaction(async transaction => {
    const record=await Otp.findOne({where:{mobile:m,usedAt:null,codeHash:otpHashScope(staging)},order:[['createdAt','DESC'],['id','DESC']],transaction,lock:transaction.LOCK.UPDATE});
    if (!record || record.expiresAt <= new Date() || record.attempts >= 5) return null;
    await record.increment('attempts',{transaction});
    const hash = staging ? record.codeHash.slice(STAGING_HASH_PREFIX.length) : record.codeHash;
    if (!await bcrypt.compare(code,hash)) return null;
    let u=await findCustomerByPhone(m,transaction);
    if (!u) u=await User.create({name:String(req.body.name || 'Customer').trim().slice(0,140) || 'Customer',mobile:m,role:'CUSTOMER'},{transaction});
    if (!u.active || u.role !== 'CUSTOMER') fail(403,'Account cannot use customer OTP login');
    await record.update({usedAt:new Date()},{transaction});
    if (staging) await Otp.update({usedAt:new Date()},{where:{mobile:m,usedAt:null,codeHash:otpHashScope(true)},transaction});
    const [profile]=await CustomerProfile.findOrCreate({where:{userId:u.id},defaults:{createdVia:'APP'},transaction});
    // A code shown on the requesting device does not prove ownership of the number.
    if (!staging && !profile.mobileVerifiedAt) await profile.update({mobileVerifiedAt:new Date()},{transaction});
    return {...await openSession(u,transaction),user:safe(u)};
  });
  if (!result) fail(401,'Invalid or expired OTP','OTP_INVALID');
  res.set('Cache-Control','no-store');
  res.json(result);
});
export const refresh=wrap(async(req,res)=>res.json(await rotateSession(req.body.refreshToken,req.body.requestId)));
export const logoutDevice=wrap(async(req,res)=>{
  if(req.sessionId) await CustomerSession.update({revokedAt:new Date()},{where:{id:req.sessionId,userId:req.user.id}});
  else await req.user.update({tokenVersion:sequelize.literal('COALESCE(token_version,0)+1')});
  if(req.sessionId) sessionEvents.emit('device',req.sessionId);
  else sessionEvents.emit('user',req.user.id);
  res.sendStatus(204);
});
export const me =wrap(async(req,res)=>{const user=safe(req.user);if(req.user.role==='DRIVER')user.driverProfile=await DriverProfile.findOne({where:{userId:req.user.id}});res.json({user})});
export const updateMe =wrap(async(req,res)=>{await req.user.update(only(req.body,['name']));res.json({user:safe(req.user)})});
export const password =wrap(async(req,res)=>{requireFields(req.body,['currentPassword','newPassword']);if(String(req.body.newPassword).length<12)fail(400,'Password must be 12+ characters');if(!req.user.passwordHash||!await bcrypt.compare(req.body.currentPassword,req.user.passwordHash))fail(403,'Incorrect current password');await req.user.update({passwordHash:await bcrypt.hash(req.body.newPassword,12),mustChangePassword:false,tokenVersion:req.user.tokenVersion+1});res.json({message:'Password updated; sign in again'})});
export const logoutAll =wrap(async(req,res)=>{await req.user.update({tokenVersion:sequelize.literal('COALESCE(token_version,0)+1')});sessionEvents.emit('user',req.user.id);res.json({message:'All sessions revoked'})});

export const sessions = wrap(async(req,res)=>{
  const rows=await CustomerSession.findAll({where:{userId:req.user.id,version:req.user.tokenVersion,revokedAt:null},attributes:['id','createdAt','updatedAt','expiresAt'],order:[['updatedAt','DESC']]});
  res.json(rows.filter(row=>row.expiresAt>new Date()).map(row=>({...row.toJSON(),current:row.id===req.sessionId})));
});
export const revokeDevice = wrap(async(req,res)=>{
  const [count]=await CustomerSession.update({revokedAt:new Date()},{where:{userId:req.user.id,id:req.params.id,revokedAt:null}});
  if(count) sessionEvents.emit('device',req.params.id);
  res.sendStatus(204);
});

export const upgradeLegacy=wrap(async(req,res)=>{
  if (req.sessionId) fail(409,'This device already uses refresh sessions.');
  res.json({...await openSession(req.user),user:safe(req.user)});
});
