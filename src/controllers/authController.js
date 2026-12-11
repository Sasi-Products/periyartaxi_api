import bcrypt from "bcryptjs";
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
// LOCAL DEV ONLY: reveal a generated OTP for one explicitly configured test number via ADB loopback.
function localOtpToastAllowed(req, mobileNumber) {
  const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
  const configured = process.env.OTP_DEV_TOAST_MOBILE || '';
  return process.env.NODE_ENV === 'development' &&
    process.env.OTP_DEV_MODE === 'true' && process.env.OTP_DEV_TOAST === 'true' &&
    ['127.0.0.1','localhost','::1'].includes(process.env.DB_HOST || '') &&
    /^[6-9]\d{9}$/.test(configured) && mobileNumber === configured &&
    loopback.has(req.socket?.remoteAddress) &&
    req.headers?.host === `127.0.0.1:${process.env.PORT || '8081'}` &&
    !Object.keys(req.headers || {}).some(key => key === 'forwarded' || key.startsWith('x-forwarded-') || key === 'cf-connecting-ip' || key === 'x-real-ip');
}

export const otpRequest =wrap(async(req,res)=>{const m=mobile(req.body.mobile);let recent=await Otp.findOne({where:{mobile:m,usedAt:null},order:[['createdAt','DESC']]});if(recent&&Date.now()-new Date(recent.createdAt).getTime()<60_000)fail(429,'Wait 60 seconds before requesting another OTP');
 const code=String(crypto.randomInt(100000,1000000));const record=await Otp.create({mobile:m,codeHash:await bcrypt.hash(code,10),expiresAt:new Date(Date.now()+Number(process.env.OTP_TTL_MINUTES||5)*60_000)});
 const localTestToast = localOtpToastAllowed(req,m);
 if (!localTestToast) { try{await sendSms(m,code)}catch(e){await record.destroy();fail(503,'SMS delivery unavailable; configure provider')} };res.set("Cache-Control", "no-store"); res.json({...(localTestToast ? {devOtp:code} : {}), message:'If the mobile is reachable, an OTP has been sent',expiresInSeconds:Number(process.env.OTP_TTL_MINUTES||5)*60})});
export const otpVerify = wrap(async (req,res) => {
  const m=mobile(req.body.mobile), code=String(req.body.otp || '');
  if (!/^\d{6}$/.test(code)) fail(400,'Enter six-digit OTP');
  const result=await sequelize.transaction(async transaction => {
    const record=await Otp.findOne({where:{mobile:m,usedAt:null},order:[['createdAt','DESC'],['id','DESC']],transaction,lock:transaction.LOCK.UPDATE});
    if (!record || record.expiresAt <= new Date() || record.attempts >= 5) return null;
    await record.increment('attempts',{transaction});
    if (!await bcrypt.compare(code,record.codeHash)) return null;
    await record.update({usedAt:new Date()},{transaction});
    let u=await findCustomerByPhone(m,transaction);
    if (!u) u=await User.create({name:String(req.body.name || 'Customer').trim().slice(0,140) || 'Customer',mobile:m,role:'CUSTOMER'},{transaction});
    if (!u.active || u.role !== 'CUSTOMER') fail(403,'Account cannot use customer OTP login');
    const [profile]=await CustomerProfile.findOrCreate({where:{userId:u.id},defaults:{createdVia:'APP'},transaction});
    if (!profile.mobileVerifiedAt) await profile.update({mobileVerifiedAt:new Date()},{transaction});
    return {...await openSession(u,transaction),user:safe(u)};
  });
  if (!result) fail(401,'Invalid or expired OTP','OTP_INVALID');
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
