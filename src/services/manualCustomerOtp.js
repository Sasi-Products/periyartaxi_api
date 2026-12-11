import bcrypt from 'bcryptjs';
import Sequelize from 'sequelize';
import { User, Otp, CustomerProfile, sequelize } from '../models/index.js';
import { findCustomerByPhone } from './customerAccess.js';
import { openSession } from './customerSessions.js';
import { fail } from '../utils/http.js';
import { manualOtpAllowed, canonicalManualMobile, manualCustomerMatches, manualCodePrefix,
  manualHashForUser, generateManualOtp, manualOtpUsable, MANUAL_HASH_PREFIX, MANUAL_OTP_TTL_SECONDS } from './manualCustomerOtpPolicy.js';
const { Op } = Sequelize;

function allowedPhone(value) {
  const phone = canonicalManualMobile(value);
  if (!manualOtpAllowed(phone)) fail(403, 'Temporary sign-in is available only to approved test accounts.', 'MANUAL_LOGIN_RESTRICTED');
  return phone;
}

async function existingCustomer(phone, transaction) {
  const match = await findCustomerByPhone(phone, transaction);
  if (!manualCustomerMatches(match, phone)) return null;
  const user = await User.findByPk(match.id, transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {});
  return manualCustomerMatches(user, phone) ? user : null;
}

// This public request acknowledges the login step. It never creates or returns a code.
export async function requestManualCustomerOtp(value) {
  const phone = allowedPhone(value);
  if (!await existingCustomer(phone)) fail(403, 'Temporary sign-in is available only to approved test accounts.', 'MANUAL_LOGIN_RESTRICTED');
  return { message: 'Ask your Periyar Taxi administrator for your one-time sign-in code.', expiresInSeconds: MANUAL_OTP_TTL_SECONDS };
}

// Called only by the private VPS CLI. Invalidate previous manual codes under a customer lock.
export async function issueManualCustomerOtp(value) {
  const phone = allowedPhone(value);
  return sequelize.transaction(async transaction => {
    const user = await existingCustomer(phone, transaction);
    if (!user) fail(403, 'An active, existing CUSTOMER account is required.');
    const code = generateManualOtp();
    const now = new Date();
    await Otp.update({ usedAt: now }, { where: { mobile: phone, usedAt: null, codeHash: { [Op.like]: `${MANUAL_HASH_PREFIX}%` } }, transaction });
    await Otp.create({ mobile: phone, codeHash: manualCodePrefix(user.id) + await bcrypt.hash(code, 12),
      expiresAt: new Date(now.getTime() + MANUAL_OTP_TTL_SECONDS * 1000), attempts: 0 }, { transaction });
    return { code, phone, expiresInSeconds: MANUAL_OTP_TTL_SECONDS };
  });
}

export async function verifyManualCustomerOtp(value, code) {
  const phone = allowedPhone(value);
  return sequelize.transaction(async transaction => {
    const user = await existingCustomer(phone, transaction);
    if (!user) return null;
    const record = await Otp.findOne({ where: { mobile: phone, usedAt: null, codeHash: { [Op.like]: `${MANUAL_HASH_PREFIX}%` } },
      order: [['createdAt', 'DESC'], ['id', 'DESC']], transaction, lock: transaction.LOCK.UPDATE });
    if (!manualOtpUsable(record)) return null;
    const hash = manualHashForUser(record.codeHash, user.id);
    if (!hash) return null;
    await record.increment('attempts', { transaction });
    if (!await bcrypt.compare(code, hash)) return null;
    await record.update({ usedAt: new Date() }, { transaction });
    // Manual access does not prove SMS/mobile ownership. Do not set mobileVerifiedAt.
    await CustomerProfile.findOrCreate({ where: { userId: user.id }, defaults: { createdVia: 'APP' }, transaction });
    return { ...await openSession(user, transaction), user };
  });
}
