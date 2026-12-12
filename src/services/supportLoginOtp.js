import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import Sequelize from 'sequelize';
import { User, Otp, AuditLog, sequelize } from '../models/index.js';
import { findCustomerByPhone } from './customerAccess.js';
import { canonicalManualMobile } from './manualCustomerOtpPolicy.js';
import { openSession } from './customerSessions.js';
import { fail, positive, wrap } from '../utils/http.js';
import { supportLoginEnabled, SUPPORT_LOGIN_PREFIX, SUPPORT_LOGIN_TTL, supportAccountPrefix, supportOtpHash } from './supportLoginOtpPolicy.js';
const { Op } = Sequelize;
const phoneOf = user => canonicalManualMobile(user.mobile || user.unverifiedMobile);
const scope = phone => ({mobile:phone,usedAt:null,codeHash:{[Op.like]:`${SUPPORT_LOGIN_PREFIX}%`}});
function ensureEnabled() {
  if (!supportLoginEnabled()) fail(503,'Support login is unavailable.');
}
// Existing mobile identities take precedence. Never merge or transfer an unverified account.
async function match(phone, transaction) {
  const existing = await findCustomerByPhone(phone, transaction);
  if (existing) return existing;
  return User.findOne({where:{unverifiedMobile:phone},transaction});
}
export const issueSupportLoginOtp = wrap(async (req,res) => {
  ensureEnabled();
  if (req.user?.role !== 'SUPER_ADMIN') fail(403,'Super administrator required');
  const reference = String(req.body.verificationReference ?? '').trim();
  if (req.body.identityConfirmed !== true || reference.length < 8 || reference.length > 200) fail(400,'Confirm identity independently and enter a support case reference (8–200 characters).');
  const id = positive(req.params.id,'customer ID');
  const result = await sequelize.transaction(async transaction => {
    const user = await User.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE});
    const prefix = supportAccountPrefix(user);
    if (!prefix) fail(404,'Active customer not found');
    const phone = phoneOf(user);
    if (!phone) fail(409,'Customer has no eligible contact number');
    const matched = await match(phone,transaction);
    if (String(matched?.id) !== String(user.id)) fail(409,'Contact conflict: resolve identity before issuing a code');
    const recent = await Otp.findOne({where:{mobile:phone,codeHash:{[Op.like]:`${prefix}%`}},order:[['createdAt','DESC'],['id','DESC']],transaction});
    if (recent && Date.now()-new Date(recent.createdAt).getTime()<60_000) fail(429,'Wait 60 seconds before issuing another support code');
    const code = String(crypto.randomInt(100000,1000000));
    await Otp.update({usedAt:new Date()},{where:scope(phone),transaction});
    await Otp.create({mobile:phone,codeHash:prefix+await bcrypt.hash(code,12),expiresAt:new Date(Date.now()+SUPPORT_LOGIN_TTL*1000),attempts:0},{transaction});
    // Fail closed if the audit record cannot be written. Never record the plaintext code.
    await AuditLog.create({actorId:req.user.id,action:'CUSTOMER_SUPPORT_LOGIN_OTP_ISSUED',entity:'User',entityId:String(user.id),after:{verificationReference:reference},ip:req.ip},{transaction});
    return {code,expiresInSeconds:SUPPORT_LOGIN_TTL};
  });
  res.set('Cache-Control','no-store');
  res.json(result);
});
export async function verifySupportLoginOtp(phone,code) {
  ensureEnabled();
  return sequelize.transaction(async transaction => {
    const matched = await match(phone,transaction);
    if (!matched) return null;
    const user = await User.findByPk(matched.id,{transaction,lock:transaction.LOCK.UPDATE});
    if (!supportAccountPrefix(user) || phoneOf(user)!==phone) return null;
    const current = await match(phone,transaction);
    if (String(current?.id)!==String(user.id)) return null;
    const record = await Otp.findOne({where:scope(phone),order:[['createdAt','DESC'],['id','DESC']],transaction,lock:transaction.LOCK.UPDATE});
    const hash = supportOtpHash(record,user);
    if (!hash) return null;
    await record.increment('attempts',{transaction});
    if (!await bcrypt.compare(String(code),hash)) return null;
    await record.update({usedAt:new Date()},{transaction});
    const json = user.toJSON(); delete json.passwordHash;
    return {...await openSession(user,transaction),user:json};
  });
}
