import crypto from 'node:crypto';
import { verifySupportLoginOtp } from './supportLoginOtp.js';
import { supportLoginEnabled } from './supportLoginOtpPolicy.js';
import bcrypt from 'bcryptjs';
import Sequelize from 'sequelize';
import { User, Otp, CustomerProfile, sequelize } from '../models/index.js';
import { findCustomerByPhone } from './customerAccess.js';
import { canonicalManualMobile } from './manualCustomerOtpPolicy.js';
import { openSession } from './customerSessions.js';
import { fail } from '../utils/http.js';
import { REGISTRATION_HASH_PREFIX, REGISTRATION_TTL_SECONDS, registrationToastEnabled,
  registrationAvailable, registrationOtpUsable, registrationCodeHash, newRegistrationUser } from './registrationToastPolicy.js';
const { Op } = Sequelize;

function ensureEnabled() {
  if (!registrationToastEnabled()) fail(503, 'Registration code mode is not configured.', 'REGISTRATION_UNAVAILABLE');
}
function number(value) {
  const phone = canonicalManualMobile(String(value ?? '').replace(/\s/g,''));
  if (!phone) fail(400, 'Enter a valid Indian mobile number');
  return phone;
}
function unavailable() {
  fail(409, 'This number already has an account or registration. Use your existing signed-in device or contact Periyar Taxi support.', 'REGISTRATION_EXISTS');
}
async function available(phone, transaction) {
  // Includes staff, drivers, inactive and legacy customers. Never look up a user to issue a session here.
  const existing = await findCustomerByPhone(phone, transaction);
  if (existing) return false;
  const provisional = await User.findOne({ where:{unverifiedMobile:phone}, attributes:['id'], transaction });
  return registrationAvailable(existing, provisional);
}
function scope(phone) {
  return { mobile:phone, usedAt:null, codeHash:{[Op.like]:`${REGISTRATION_HASH_PREFIX}%`} };
}
export async function requestRegistrationToast(value) {
  ensureEnabled();
  const phone = number(value);
  if (!await available(phone)) { if (!supportLoginEnabled()) unavailable(); return {message:'Contact Periyar Taxi support for your one-time sign-in code.',expiresInSeconds:300,registrationOnly:false}; }
  const recent = await Otp.findOne({where:scope(phone),order:[['createdAt','DESC'],['id','DESC']]});
  if (recent && Date.now()-new Date(recent.createdAt).getTime()<60_000) fail(429,'Wait 60 seconds before requesting another code');
  const code = String(crypto.randomInt(100000,1000000));
  await Otp.create({mobile:phone,codeHash:REGISTRATION_HASH_PREFIX+await bcrypt.hash(code,10),
    expiresAt:new Date(Date.now()+REGISTRATION_TTL_SECONDS*1000)});
  return {message:'New customer registration code generated',expiresInSeconds:REGISTRATION_TTL_SECONDS,
    registrationOnly:true,registrationOtp:code};
}
export async function verifyRegistrationToast(value, code, name) {
  ensureEnabled();
  const phone = number(value);
  if (!/^\d{6}$/.test(String(code ?? ''))) fail(400,'Enter six-digit code');
  if (!await available(phone)) {
    if (!supportLoginEnabled()) unavailable();
    const result = await verifySupportLoginOtp(phone,code);
    if (!result) fail(401,'Invalid or expired sign-in code. Contact support for a new code.','OTP_INVALID');
    return result;
  }
  try {
    const result = await sequelize.transaction(async transaction => {
      const record = await Otp.findOne({where:scope(phone),order:[['createdAt','DESC'],['id','DESC']],transaction,lock:transaction.LOCK.UPDATE});
      if (!registrationOtpUsable(record)) return null;
      await record.increment('attempts',{transaction});
      if (!await bcrypt.compare(String(code),registrationCodeHash(record.codeHash))) return null;
      // Recheck after the challenge is locked. A unique unverified_mobile index also prevents concurrent duplicate signups.
      if (!await available(phone, transaction)) return {blocked:true};
      const user = await User.create(newRegistrationUser(phone,name),{transaction});
      await CustomerProfile.create({userId:user.id,createdVia:'APP',mobileVerifiedAt:null},{transaction});
      await Otp.update({usedAt:new Date()},{where:scope(phone),transaction});
      const tokens = await openSession(user,transaction);
      const json = user.toJSON(); delete json.passwordHash;
      return {...tokens,user:json};
    });
    if (result?.blocked) unavailable();
    if (!result) fail(401,'Invalid or expired registration code','OTP_INVALID');
    return result;
  } catch (error) {
    if (error instanceof Sequelize.UniqueConstraintError) unavailable();
    throw error;
  }
}
