export const SUPPORT_LOGIN_PREFIX = 'support-login:';
export const SUPPORT_LOGIN_TTL = 300;
export const supportLoginEnabled = (env = process.env) => env.CUSTOMER_OTP_DELIVERY === 'registration_toast' && env.OTP_DEV_MODE === 'false' && env.CUSTOMER_SUPPORT_OTP_ENABLED === 'true';
export function supportAccountPrefix(user) {
  if (user?.role !== 'CUSTOMER' || user.active !== true || !/^\d+$/.test(String(user.id)) || Number(user.id) < 1 || !Number.isSafeInteger(user.tokenVersion) || user.tokenVersion < 0) return null;
  return `${SUPPORT_LOGIN_PREFIX}${user.id}:${user.tokenVersion}:`;
}
export function supportOtpHash(record, user, now = Date.now()) {
  const prefix = supportAccountPrefix(user);
  if (!prefix || !record || record.usedAt || !Number.isInteger(record.attempts) || record.attempts < 0 || record.attempts >= 5 || !(new Date(record.expiresAt).getTime() > now)) return null;
  return typeof record.codeHash === 'string' && record.codeHash.startsWith(prefix) ? record.codeHash.slice(prefix.length) : null;
}
