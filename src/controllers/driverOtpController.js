import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { openSession } from '../services/customerSessions.js';
import { Op } from 'sequelize';
import { User, Otp, AuditLog, DriverProfile, Branch, sequelize } from '../models/index.js';
import { wrap, fail } from '../utils/http.js';
import { sendSms } from '../services/sms.js';
import { isLocalDriverDebugRequest, issueLocalDriverOtp, consumeLocalDriverOtp } from '../services/localDriverDebugOtp.js';
import { localDriverRegistration } from '../services/localDriverRegistration.js';
const registration = localDriverRegistration({ User, DriverProfile, Branch, sequelize, Op });
const prefix='driver-otp:';
function phone(v){const s=String(v||'').trim().replace(/^\+91/,'');if(!/^[6-9]\d{9}$/.test(s))fail(400,'Enter a valid Indian mobile number');return s;}
const find=(m,transaction)=>User.findOne({where:{mobile:{[Op.in]:[m,'+91'+m,'91'+m]},role:'DRIVER',active:true},transaction});
const scope=m=>({mobile:m,usedAt:null,codeHash:{[Op.like]:prefix+'%'}});
async function respondWithDriverToken(res,user) {
 res.set('Cache-Control','no-store');
 const tokens=await openSession(user);
 res.json({...tokens,user:{id:user.id,name:user.name,mobile:user.mobile,role:user.role,preferredLanguage:user.preferredLanguage}});
}
const supportMode = () => process.env.DRIVER_OTP_DELIVERY === 'support';
async function issue(u,m,transaction){
 const recent=await Otp.findOne({where:scope(m),order:[['id','DESC']],transaction});
 if(recent && Date.now()-new Date(recent.createdAt).getTime()<60000)fail(429,'Wait 60 seconds');
 await Otp.update({usedAt:new Date()},{where:scope(m),transaction});
 const code=String(crypto.randomInt(100000,1000000));
 const row=await Otp.create({mobile:m,codeHash:prefix+await bcrypt.hash(code,12),expiresAt:new Date(Date.now()+300000)},{transaction});
 return {code,row};
}
const grantPrefix = 'driver-demo-grant:';
const demoEnabled = () => supportMode() && process.env.DRIVER_DEMO_OTP_ENABLED === 'true';
const grantHash = (id, secret) => grantPrefix + id + ':' + crypto.createHash('sha256').update(secret).digest('hex');
export const issueDriverDemoGrant = wrap(async(req,res)=>{
 if(!demoEnabled())fail(403,'Demo login disabled');
 if(req.user?.role !== 'SUPER_ADMIN')fail(403,'Super administrator required');
 const reference=String(req.body.verificationReference||'').trim();
 if(req.body.identityConfirmed!==true || reference.length<8 || reference.length>200)fail(400,'Confirm identity and provide a verification reference');
 const secret=crypto.randomBytes(32).toString('hex');
 await sequelize.transaction(async transaction=>{
  const u=await User.findByPk(req.params.id,{transaction,lock:transaction.LOCK.UPDATE});
  if(!u||u.role!=='DRIVER'||!u.active||u.mustChangePassword)fail(404,'Eligible driver not found');
  const m=phone(String(u.mobile||'').replace(/^91(?=\d{10}$)/,''));
  const matched=await find(m,transaction);if(String(matched?.id)!==String(u.id))fail(409,'Contact conflict');
  await Otp.update({usedAt:new Date()},{where:{mobile:m,usedAt:null,codeHash:{[Op.like]:grantPrefix+'%'}},transaction});
  await Otp.create({mobile:m,codeHash:grantHash(u.id,secret),expiresAt:new Date(Date.now()+300000)},{transaction});
  await AuditLog.create({actorId:req.user.id,action:'DRIVER_DEMO_GRANT_ISSUED',entity:'User',entityId:String(u.id),after:{verificationReference:reference},ip:req.ip},{transaction});
 });
 res.set('Cache-Control','no-store');res.json({demoGrant:secret,expiresInSeconds:300});
});
export const requestDriverOtp=wrap(async(req,res)=>{
 if (req.get('X-OTP-Test-Token') !== undefined) fail(403,'Authorized OTP request was not routed');
 const m=phone(req.body.mobile);res.set('Cache-Control','no-store');
 if(isLocalDriverDebugRequest(req)) {
  const target = await registration.target(m);
  const code = issueLocalDriverOtp(m,target);
  return res.json({message:'Local test code generated',expiresInSeconds:300,developmentOtp:code});
 }
 if(req.body.demoGrant !== undefined){
  if(!demoEnabled())fail(403,'Demo login disabled');
  const secret=String(req.body.demoGrant||'');
  if(!/^[a-f0-9]{64}$/.test(secret))fail(401,'Invalid or expired demo authorization');
  const code=await sequelize.transaction(async transaction=>{
   const u=await find(m,transaction);if(!u)fail(401,'Invalid or expired demo authorization');
   await u.reload({transaction,lock:transaction.LOCK.UPDATE});
   if(!u.active||u.role!=='DRIVER'||u.mustChangePassword||phone(String(u.mobile||'').replace(/^91(?=\d{10}$)/,''))!==m)fail(401,'Invalid or expired demo authorization');
   const row=await Otp.findOne({where:{mobile:m,codeHash:grantHash(u.id,secret),usedAt:null},transaction,lock:transaction.LOCK.UPDATE});
   if(!row||row.expiresAt<=new Date())fail(401,'Invalid or expired demo authorization');
   const result=await issue(u,m,transaction);
   await row.update({usedAt:new Date()},{transaction});
   return result.code;
  });
  return res.json({message:'Sign-in code generated',expiresInSeconds:300,developmentOtp:code});
 }
 if(supportMode())return res.json({message:'Contact your administrator for a sign-in code',expiresInSeconds:300});
 const result=await sequelize.transaction(async transaction=>{
  return issue(null,m,transaction);
 });
 if(result){
  try{await sendSms('+91'+m,result.code)}catch(error){console.error('[DRIVER OTP] SMS failed',error.message);await result.row.destroy();fail(503,'Driver SMS delivery unavailable');}
 }
 res.json({message:'OTP sent',expiresInSeconds:300});
});
export const issueDriverSupportOtp=wrap(async(req,res)=>{
 if(!supportMode())fail(503,'Driver support login disabled');
 if(req.user?.role!=='SUPER_ADMIN')fail(403,'Super administrator required');
 const reference=String(req.body.verificationReference||'').trim();
 if(req.body.identityConfirmed!==true||reference.length<8||reference.length>200)fail(400,'Confirm identity and supply a support reference (8–200 characters)');
 const code=await sequelize.transaction(async transaction=>{
  const u=await User.findByPk(req.params.id,{transaction,lock:transaction.LOCK.UPDATE});
  if(!u||u.role!=='DRIVER'||!u.active||u.mustChangePassword)fail(404,'Eligible driver not found');
  const m=phone(String(u.mobile||'').replace(/^91(?=\d{10}$)/,''));
  const matched=await find(m,transaction);if(String(matched?.id)!==String(u.id))fail(409,'Contact conflict');
  const result=await issue(u,m,transaction);
  await AuditLog.create({actorId:req.user.id,action:'DRIVER_SUPPORT_LOGIN_OTP_ISSUED',entity:'User',entityId:String(u.id),after:{verificationReference:reference},ip:req.ip},{transaction});
  return result.code;
 });
 res.set('Cache-Control','no-store');res.json({code,expiresInSeconds:300});
});
export const verifyDriverOtp=wrap(async(req,res)=>{
 if (req.get('X-OTP-Test-Token') !== undefined) fail(403,'Authorized OTP request was not routed');
 const m=phone(req.body.mobile),code=String(req.body.otp||'');
 if(!/^\d{6}$/.test(code))fail(400,'Enter six digits');
 if(isLocalDriverDebugRequest(req)) {
  const driverId=consumeLocalDriverOtp(m,code);
  if(!driverId)fail(401,'Invalid or expired code');
  const user=await registration.complete(m,driverId);
  return respondWithDriverToken(res,user);
 }
 const user=await sequelize.transaction(async transaction=>{
  const row=await Otp.findOne({where:scope(m),order:[['id','DESC']],transaction,lock:transaction.LOCK.UPDATE});
  if(!row||row.expiresAt<=new Date()||row.attempts>=5)return null;
  await row.increment('attempts',{transaction});
  if(!await bcrypt.compare(code,row.codeHash.slice(prefix.length)))return null;
  const matches=await User.findAll({where:{mobile:{[Op.in]:[m,'+91'+m,'91'+m]}},limit:2,transaction,lock:transaction.LOCK.UPDATE});
  if(matches.length>1)fail(409,'Duplicate mobile identity');let u=matches[0];
  if(u&&(!u.active||u.role!=='DRIVER'))fail(403,'Mobile belongs to another or disabled account');
  if(!u){const branch=await Branch.findOne({where:{name:process.env.DEFAULT_BRANCH_NAME||'Erode',active:true},transaction});if(!branch)fail(503,'Default branch unavailable');u=await User.create({name:'New Driver',mobile:m,role:'DRIVER',branchId:branch.id,active:true,permissions:[],verifiedAt:new Date()},{transaction});await DriverProfile.create({userId:u.id,employeeCode:'PTD-'+String(u.id).padStart(5,'0'),verification:'NOT_SUBMITTED',businessModel:'REVIEW_REQUIRED',available:false,adminEnabled:false,backgroundCheckStatus:'NOT_STARTED'},{transaction});}
  await Otp.update({usedAt:new Date()},{where:scope(m),transaction});return u;
 });
 if(!user)fail(401,'Invalid or expired code');
 if(user.mustChangePassword)fail(403,'Existing account requires security review');
 return respondWithDriverToken(res,user);
});
