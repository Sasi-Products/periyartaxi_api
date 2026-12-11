// This mode confirms only a NEW registration. It never proves phone ownership.
export const REGISTRATION_HASH_PREFIX = 'signup-toast:';
export const REGISTRATION_TTL_SECONDS = 300;
export const REGISTRATION_MAX_ATTEMPTS = 5;
export const registrationToastRequested = (env = process.env) => env.CUSTOMER_OTP_DELIVERY === 'registration_toast';
export const registrationToastEnabled = (env = process.env) => registrationToastRequested(env) && env.OTP_DEV_MODE === 'false';
export const registrationOnlyUser = user => user?.role === 'CUSTOMER' && !!user.unverifiedMobile && !user.mobile;
export const registrationAvailable = (existingAccount, existingRegistration) => !existingAccount && !existingRegistration;
export function registrationCodeHash(stored) {
  return typeof stored === 'string' && stored.startsWith(REGISTRATION_HASH_PREFIX) ? stored.slice(REGISTRATION_HASH_PREFIX.length) : null;
}
export function registrationOtpUsable(record, now = Date.now()) {
  return !!record && !record.usedAt && Number.isInteger(record.attempts) && record.attempts >= 0 &&
    record.attempts < REGISTRATION_MAX_ATTEMPTS && new Date(record.expiresAt).getTime() > now && !!registrationCodeHash(record.codeHash);
}
export function newRegistrationUser(phone, name) {
  return { name: String(name || 'Customer').trim().slice(0,140) || 'Customer', mobile: null,
    unverifiedMobile: phone, role: 'CUSTOMER', active: true };
}
