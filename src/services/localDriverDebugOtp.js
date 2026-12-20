import crypto from 'node:crypto';
import { fail } from '../utils/http.js';

const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const records = new Map();
let key = null;

// Activated only by scripts/startDriverLocalDebug.js, never by server.js or .env alone.
export function activateLocalDriverDebug(secret) {
  if (key || process.env.NODE_ENV !== 'development' ||
      !['127.0.0.1', 'localhost', '::1'].includes(process.env.DB_HOST || '127.0.0.1') ||
      !/^[a-f0-9]{64}$/.test(secret || '')) {
    throw new Error('Local driver debug requires development, a local MySQL connection and a random 32-byte debug key.');
  }
  key = secret;
}

export const localDriverDebugActive = () => key !== null && process.env.NODE_ENV === 'development';

export function isLocalDriverDebugRequest(req) {
  const supplied = req.headers['x-periyar-driver-debug-key'];
  if (!localDriverDebugActive()) {
    if (supplied !== undefined) fail(403, 'Start the local driver debug backend first.');
    return false;
  }
  if (!loopback.has(req.socket.remoteAddress) || !loopback.has(req.socket.localAddress) ||
      typeof supplied !== 'string' || !/^[a-f0-9]{64}$/.test(supplied) ||
      !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(key))) {
    fail(403, 'Local driver debug key is missing or incorrect. Rebuild the debug APK with the current key.');
  }
  return true;
}

function digest(mobile, code) {
  return crypto.createHmac('sha256', key).update(mobile + ':' + code).digest();
}

export function issueLocalDriverOtp(mobile, userId, now = Date.now()) {
  if (!localDriverDebugActive()) fail(403, 'Local debug disabled');
  for (const [number, record] of records) {
    if (record.expiresAt <= now) records.delete(number);
  }
  const recent = records.get(mobile);
  if (recent && now - recent.createdAt < 60_000) fail(429, 'Wait 60 seconds before requesting another OTP');
  if (records.size >= 1000 && !recent) fail(429, 'Too many active debug OTPs');
  const code = String(crypto.randomInt(100000, 1000000));
  records.set(mobile, {
    userId: String(userId),
    hash: digest(mobile, code),
    createdAt: now,
    expiresAt: now + 300_000,
    attempts: 0,
    used: false
  });
  return code;
}

export function consumeLocalDriverOtp(mobile, code, now = Date.now()) {
  if (!localDriverDebugActive()) return null;
  const record = records.get(mobile);
  if (!record || record.used || record.expiresAt <= now || record.attempts >= 5) return null;
  record.attempts++;
  if (!crypto.timingSafeEqual(record.hash, digest(mobile, code))) return null;
  record.used = true;
  return record.userId;
}
