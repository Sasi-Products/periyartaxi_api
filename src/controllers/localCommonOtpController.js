import { authorized } from '../services/authorizedOtpPolicy.js';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { Op } from 'sequelize';
import { User, CustomerProfile, sequelize } from '../models/index.js';
import { openSession } from '../services/customerSessions.js';
import { wrap, fail } from '../utils/http.js';

const challenges = new Map();
const roles = ['CUSTOMER','DRIVER','ADMIN','SUPER_ADMIN'];
const local = () => process.env.NODE_ENV === 'development' && process.env.OTP_DEV_MODE === 'true' && process.env.CUSTOMER_OTP_DELIVERY === 'local_console' && process.env.DB_HOST === '127.0.0.1' && process.env.DB_NAME === 'periyar_taxi_updated';
export const useLocalOtp = (handler, fallback) => (req,res,next) => {
 const token = req.get('X-OTP-Test-Token');
 if (token !== undefined) {
  const mobile = String(req.body?.mobile || '').replace(/\s/g,'').replace(/^(?:\+91|91)(?=\d{10}$)/,'');
  if (req.body?.username || (req.body?.role && req.body.role !== fallback) || !authorized(process.env,token,fallback,mobile)) return next(Object.assign(new Error('Authorized OTP testing access denied'),{status:403}));
  req.authorizedOtpTest = true;
  return handler(req,res,next);
 }
 if (!local()) return next();
 if (fallback !== "CUSTOMER" && fallback !== "DRIVER") return next();
 if (![req.socket.remoteAddress,req.socket.localAddress].every(a=>['127.0.0.1','::1','::ffff:127.0.0.1'].includes(a))) return next(Object.assign(new Error('Local OTP requires a loopback connection'),{status:403}));
 return handler(req,res,next);
};
function identity(req, fallback) {
 const role = String(req.body.role || fallback).toUpperCase();
 if (!roles.includes(role) || role !== fallback) fail(400,'Invalid role');
 const username = String(req.body.username || '').trim();
 if (req.authorizedOtpTest && username) fail(400,'Use test mobile number');
 if (username) {
  if (username.length > 80) fail(400,'Invalid username');
  return {role,username,key:role+':username:'+username.toLowerCase()};
 }
 const mobile = String(req.body.mobile || '').replace(/\s/g,'').replace(/^(?:\+91|91)(?=\d{10}$)/,'');
 if (!/^[6-9]\d{9}$/.test(mobile)) fail(400,'Enter a valid Indian mobile number');
 return {role,mobile,key:(req.authorizedOtpTest?'authorized:':'local:')+role+':mobile:'+mobile};
}
async function account(i,transaction) {
 const where = i.username ? {username:i.username} : {mobile:{[Op.in]:[i.mobile,'+91'+i.mobile,'91'+i.mobile]}};
 const rows=await User.findAll({where,limit:2,transaction});
 if(rows.length>1) fail(409,'Duplicate account identity');
 let u=rows[0];
 if (!u && i.role==='CUSTOMER' && i.mobile) {
  u=await User.findOne({where:{unverifiedMobile:i.mobile},transaction});
  if(u && u.mobile) fail(409,'Registration identity conflict');
 }
 if(u && (!u.active || u.role!==i.role)) fail(403,'Account cannot use this login');
 if(!u && (i.role!=='CUSTOMER'||!i.mobile)) fail(404,'Account not found');
 return u;
}
const digest = (code,salt) => crypto.createHmac('sha256',salt).update(code).digest();
export const requestLocalOtp = fallback => wrap(async(req,res)=>{
 const i=identity(req,fallback), u=await account(i);
 const now=Date.now();
 for(const [k,v] of challenges) if(v.expires<=now) challenges.delete(k);
 if(challenges.size>=10000) fail(429,'Too many pending codes');
 if(challenges.get(i.key)?.issued>now-60000) fail(429,'Wait 60 seconds');
 const minutes=Number(process.env.OTP_TTL_MINUTES||5);
 const ttl=Number.isFinite(minutes)&&minutes>=1&&minutes<=15?Math.floor(minutes*60):300;
 const code=String(crypto.randomInt(100000,1000000)), salt=crypto.randomBytes(32);
 if (!req.authorizedOtpTest) console.log("[LOCAL OTP]", i.role, i.mobile, code);
 challenges.set(i.key,{hash:digest(code,salt),salt,issued:now,expires:now+ttl*1000,attempts:0,userId:u?.id??null});
 res.set('Cache-Control','no-store');
 res.json({message:'Test OTP generated',otp:code,devOtp:code,developmentOtp:code,expiresInSeconds:ttl});
});
export const verifyLocalOtp = fallback => wrap(async(req,res)=>{
 const i=identity(req,fallback), code=String(req.body.otp||'');
 if(!/^\d{6}$/.test(code)) fail(400,'Enter six-digit OTP');
 const row=challenges.get(i.key);
 if(!row||row.expires<=Date.now()||row.attempts>=5) fail(401,'Invalid or expired OTP','OTP_INVALID');
 row.attempts++;
 if(!crypto.timingSafeEqual(row.hash,digest(code,row.salt))) fail(401,'Invalid or expired OTP','OTP_INVALID');
 challenges.delete(i.key);
 const result=await sequelize.transaction(async transaction=>{
  let u=await account(i,transaction);
  if((u?.id??null)!==row.userId) fail(409,'Account changed; request a new OTP');
  if(!u) u=await User.create({name:String(req.body.name||'Customer').trim().slice(0,140)||'Customer',mobile:i.mobile,role:'CUSTOMER'},{transaction});
  if(u.mustChangePassword) fail(403,'Complete temporary password setup using password login');
  if(u.role==='CUSTOMER') await CustomerProfile.findOrCreate({where:{userId:u.id},defaults:{createdVia:'APP'},transaction});
  const tokens=['CUSTOMER','DRIVER'].includes(u.role)?await openSession(u,transaction):{token:jwt.sign({sub:u.id,ver:u.tokenVersion,role:u.role},process.env.JWT_SECRET,{expiresIn:process.env.JWT_EXPIRES_IN||'12h',algorithm:'HS256'})};
  const user=u.toJSON(); delete user.passwordHash;
  return {...tokens,user};
 });
 res.set('Cache-Control','no-store');res.json(result);
});
