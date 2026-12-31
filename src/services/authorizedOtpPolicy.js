import crypto from 'node:crypto';
export const enabled = (env=process.env) => env.OTP_AUTHORIZED_TEST_MODE === 'true';
const isolated = env => env.DB_NAME === 'periyar_taxi_otp_sandbox' && env.DB_USER === 'periyar_otp_sandbox' && env.OTP_ISOLATED_SANDBOX === 'true' && env.OTP_DEV_MODE === 'false';
export function validateConfig(env=process.env) {
 if (!enabled(env)) return;
 if (!isolated(env)) throw new Error('Authorized OTP requires isolated sandbox database and user');
 if (!/^[a-f0-9]{64}$/.test(env.OTP_TEST_ACCESS_TOKEN || '')) throw new Error('Authorized OTP requires a random 32-byte token');
}
export function authorized(env, token, role, mobile) {
 if (!enabled(env) || !isolated(env) || !['CUSTOMER','DRIVER'].includes(role) || !/^[6-9]\d{9}$/.test(mobile || '') || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || !/^[a-f0-9]{64}$/.test(env.OTP_TEST_ACCESS_TOKEN || '')) return false;
 return crypto.timingSafeEqual(Buffer.from(token),Buffer.from(env.OTP_TEST_ACCESS_TOKEN));
}
