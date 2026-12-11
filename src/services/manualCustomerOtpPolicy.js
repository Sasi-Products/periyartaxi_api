import crypto from 'node:crypto';

export const MANUAL_HASH_PREFIX = 'manual:';
export const MANUAL_OTP_TTL_SECONDS = 300;
export const MANUAL_OTP_MAX_ATTEMPTS = 5;

export function manualOtpEnabled(env = process.env) {
  return env.CUSTOMER_OTP_DELIVERY === 'manual';
}

export function canonicalManualMobile(value) {
  const digits = String(value ?? '').trim().replace(/^\+91/, '').replace(/^91(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

export function manualOtpAllowed(value, env = process.env) {
  const phone = canonicalManualMobile(value);
  return manualOtpEnabled(env) && phone !== null && String(env.CUSTOMER_MANUAL_OTP_MOBILES || '')
    .split(',').some(item => canonicalManualMobile(item) === phone);
}

export function manualCustomerMatches(user, phone) {
  return !!user && user.active === true && user.role === 'CUSTOMER' &&
    canonicalManualMobile(user.mobile) === phone;
}

export function manualCodePrefix(userId) {
  if (!/^\d+$/.test(String(userId)) || Number(userId) < 1) throw new Error('Invalid customer ID');
  return `${MANUAL_HASH_PREFIX}${userId}:`;
}

export function manualHashForUser(stored, userId) {
  const prefix = manualCodePrefix(userId);
  return typeof stored === 'string' && stored.startsWith(prefix) ? stored.slice(prefix.length) : null;
}

export function generateManualOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

export function manualOtpUsable(record, now = Date.now()) {
  return !!record && !record.usedAt && Number.isInteger(record.attempts) && record.attempts >= 0 &&
    record.attempts < MANUAL_OTP_MAX_ATTEMPTS && new Date(record.expiresAt).getTime() > now;
}
