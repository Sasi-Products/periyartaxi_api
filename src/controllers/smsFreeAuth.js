import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { OAuth2Client } from 'google-auth-library';
import { Op, QueryTypes } from 'sequelize';
import { User, Branch, DriverProfile, CustomerProfile, CustomerSession, AuditLog, sequelize } from '../models/index.js';
import { openSession } from '../services/customerSessions.js';
import { wrap, fail } from '../utils/http.js';
const google = new OAuth2Client();
const digest = s => crypto.createHash('sha256').update(s).digest('hex');
const safe = u => { const x=u.toJSON(); delete x.passwordHash; return x; };
const phone = s => String(s||'').trim().replace(/^(?:\+91|91)(?=\d{10}$)/,'');
const passwordOk = p => typeof p==='string' && p.length>=12 && Buffer.byteLength(p)<=72;
const select = (sql,replacements,transaction) => sequelize.query(sql,{replacements,transaction,type:QueryTypes.SELECT});
const exec = (sql,replacements,transaction) => sequelize.query(sql,{replacements,transaction});
export const googleLogin=wrap(async(req,res)=>{
 const audience=process.env.GOOGLE_SIGN_IN_WEB_CLIENT_ID;
 if(!audience) fail(503,'Google sign-in is not configured');
 const token=req.body.idToken;
 if(typeof token!=='string'||token.length>12000) fail(400,'Invalid Google credential');
 let p; try { p=(await google.verifyIdToken({idToken:token,audience})).getPayload(); } catch { fail(401,'Invalid Google credential'); }
 if(!p?.sub||!p.email_verified||!p.email) fail(401,'Verified Google identity required');
 const code=String(req.body.linkCode||'').trim();
 if(code&&!/^[a-f0-9]{32}$/.test(code)) fail(400,'Invalid account link code');
 const result=await sequelize.transaction(async t=>{
  const [identity]=await select('SELECT user_id FROM customer_google_identities WHERE google_sub = :sub FOR UPDATE',{sub:p.sub},t);
  let u;
  if(identity){ if(code) fail(409,'Google account already linked'); u=await User.findByPk(identity.user_id,{transaction:t,lock:t.LOCK.UPDATE}); }
  else {
   if(code){ const [link]=await select('SELECT user_id FROM customer_google_links WHERE code_hash = :hash AND expires_at > CURRENT_TIMESTAMP FOR UPDATE',{hash:digest(code)},t); if(!link) fail(401,'Invalid or expired account link code'); u=await User.findByPk(link.user_id,{transaction:t,lock:t.LOCK.UPDATE}); if(!u?.active||u.role!=='CUSTOMER') fail(403,'Customer unavailable'); await exec('DELETE FROM customer_google_links WHERE user_id = :id',{id:u.id},t); }
   else { u=await User.create({name:String(p.name||'Customer').slice(0,140),role:'CUSTOMER',mobile:null},{transaction:t}); }
   await exec('INSERT INTO customer_google_identities (user_id,google_sub,email) VALUES (:id,:sub,:email)',{id:u.id,sub:p.sub,email:p.email},t);
  }
  if(!u?.active||u.role!=='CUSTOMER'||u.mustChangePassword) fail(403,'Customer unavailable');
  await CustomerProfile.findOrCreate({where:{userId:u.id},defaults:{createdVia:'APP'},transaction:t});
  return {...await openSession(u,t),user:safe(u)};
 }); res.set('Cache-Control','no-store').json(result);
});
export const issueGoogleLink=wrap(async(req,res)=>{
 const reference=String(req.body.reference||'').trim(); if(req.body.identityConfirmed!==true||reference.length<8||reference.length>200) fail(400,'Identity confirmation and reference required');
 const code=crypto.randomBytes(16).toString('hex');
 await sequelize.transaction(async t=>{const u=await User.findByPk(req.params.id,{transaction:t,lock:t.LOCK.UPDATE}); if(!u?.active||u.role!=='CUSTOMER') fail(404,'Customer unavailable'); if((await select('SELECT user_id FROM customer_google_identities WHERE user_id = :id',{id:u.id},t)).length) fail(409,'Customer already linked'); await exec('DELETE FROM customer_google_links WHERE user_id = :id',{id:u.id},t); await exec('INSERT INTO customer_google_links (user_id,code_hash,expires_at) VALUES (:id,:hash,DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 15 MINUTE))',{id:u.id,hash:digest(code)},t); await AuditLog.create({actorId:req.user.id,action:'CUSTOMER_GOOGLE_LINK_ISSUED',entity:'User',entityId:String(u.id),after:{reference},ip:req.ip},{transaction:t});});
 res.set('Cache-Control','no-store').json({code,expiresInSeconds:900});
});
export const resetDriverPassword=wrap(async(req,res)=>{
 const reference=String(req.body.reference||'').trim(); if(req.body.identityConfirmed!==true||reference.length<8||reference.length>200) fail(400,'Identity confirmation and reference required');
 const password=crypto.randomBytes(18).toString('base64url'); const hash=await bcrypt.hash(password,12);
 await sequelize.transaction(async t=>{const u=await User.findByPk(req.params.id,{transaction:t,lock:t.LOCK.UPDATE}); if(!u?.active||u.role!=='DRIVER'||!/^[6-9]\d{9}$/.test(phone(u.mobile))) fail(404,'Eligible driver unavailable'); await u.update({passwordHash:hash,mustChangePassword:true,tokenVersion:u.tokenVersion+1},{transaction:t}); await CustomerSession.update({revokedAt:new Date()},{where:{userId:u.id,revokedAt:null},transaction:t}); await AuditLog.create({actorId:req.user.id,action:'DRIVER_PASSWORD_RESET',entity:'User',entityId:String(u.id),after:{reference},ip:req.ip},{transaction:t});}); res.set('Cache-Control','no-store').json({password});
});
export const driverPassword=wrap(async(req,res)=>{
 const m=phone(req.body.mobile), password=req.body.password, next=req.body.newPassword;
 if(!/^[6-9]\d{9}$/.test(m)||typeof password!=='string'||Buffer.byteLength(password)>72||!password) fail(400,'Enter mobile and password');
 const result=await sequelize.transaction(async t=>{const rows=await User.findAll({where:{mobile:{[Op.in]:[m,'+91'+m,'91'+m]},role:'DRIVER',active:true},limit:2,transaction:t,lock:t.LOCK.UPDATE}); const u=rows.length===1?rows[0]:null; if(!u?.passwordHash||!await bcrypt.compare(password,u.passwordHash)) fail(401,'Incorrect mobile or password'); if(u.mustChangePassword){if(!passwordOk(next)||next===password) fail(422,'Enter a different new password of 12–72 bytes'); await u.update({passwordHash:await bcrypt.hash(next,12),mustChangePassword:false,tokenVersion:u.tokenVersion+1},{transaction:t});} return {...await openSession(u,t),user:safe(u)};}); res.set('Cache-Control','no-store').json(result);
});

async function eligibleDriver(id,t,requireApproval=true) {
 const u=await User.findByPk(id,{transaction:t,lock:t.LOCK.UPDATE});
 if(!u?.active||u.role!=='DRIVER'||u.mustChangePassword) fail(403,'Driver account unavailable');
 const profile=await DriverProfile.findOne({where:{userId:u.id},transaction:t,lock:t.LOCK.UPDATE});
 if(!profile || (requireApproval && profile.verification!=='APPROVED')) fail(403,'Driver approval required');
 return u;
}
export const driverGoogleLogin=wrap(async(req,res)=>{
 const audience=process.env.GOOGLE_SIGN_IN_WEB_CLIENT_ID;
 if(!audience) fail(503,'Google sign-in is not configured');
 const token=req.body.idToken;
 if(typeof token!=='string'||token.length>12000) fail(400,'Invalid Google credential');
 let p; try {p=(await google.verifyIdToken({idToken:token,audience})).getPayload();} catch {fail(401,'Invalid Google credential');}
 if(!p?.sub||!p.email_verified||!p.email) fail(401,'Verified Google identity required');
 const code=String(req.body.linkCode||'').trim();
 if(code&&!/^[a-f0-9]{32}$/.test(code)) fail(400,'Invalid link code');
 const result=await sequelize.transaction(async t=>{
  const [identity]=await select('SELECT user_id FROM driver_google_identities WHERE google_sub = :sub FOR UPDATE',{sub:p.sub},t);
  let u;
  if(identity){if(code)fail(409,'Google account already linked');u=await eligibleDriver(identity.user_id,t,false);}
  else {
   if(code){
    const [link]=await select('SELECT user_id FROM driver_google_links WHERE code_hash = :hash AND expires_at > CURRENT_TIMESTAMP FOR UPDATE',{hash:digest(code)},t);
    if(!link)fail(401,'Invalid or expired link code');
    u=await eligibleDriver(link.user_id,t);
    await exec('DELETE FROM driver_google_links WHERE user_id = :id',{id:u.id},t);
   } else {
    const branch=await Branch.findOne({where:{name:process.env.DEFAULT_BRANCH_NAME||'Erode',active:true},order:[['id','ASC']],transaction:t});
    if(!branch)fail(503,'Registration branch unavailable');
    u=await User.create({name:String(p.name||'New Driver').trim().slice(0,140)||'New Driver',role:'DRIVER',mobile:null,branchId:branch.id,active:true},{transaction:t});
    await DriverProfile.create({userId:u.id,email:String(p.email).slice(0,160),verification:'NOT_SUBMITTED',businessModel:'REVIEW_REQUIRED',available:false},{transaction:t});
   }
   await exec('INSERT INTO driver_google_identities (user_id,google_sub,email) VALUES (:id,:sub,:email)',{id:u.id,sub:p.sub,email:p.email},t);
  }
  return {...await openSession(u,t),user:safe(u)};
 });res.set('Cache-Control','no-store').json(result);
});
export const issueDriverGoogleLink=wrap(async(req,res)=>{
 const reference=String(req.body.reference||'').trim();
 if(req.body.identityConfirmed!==true||reference.length<8||reference.length>200)fail(400,'Identity confirmation and reference required');
 const code=crypto.randomBytes(16).toString('hex');
 await sequelize.transaction(async t=>{
  const u=await eligibleDriver(req.params.id,t);
  if((await select('SELECT user_id FROM driver_google_identities WHERE user_id = :id',{id:u.id},t)).length)fail(409,'Driver already linked');
  await exec('DELETE FROM driver_google_links WHERE user_id = :id',{id:u.id},t);
  await exec('INSERT INTO driver_google_links (user_id,code_hash,expires_at) VALUES (:id,:hash,DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 15 MINUTE))',{id:u.id,hash:digest(code)},t);
  await AuditLog.create({actorId:req.user.id,action:'DRIVER_GOOGLE_LINK_ISSUED',entity:'User',entityId:String(u.id),after:{reference},ip:req.ip},{transaction:t});
 });res.set('Cache-Control','no-store').json({code,expiresInSeconds:900});
});
