import {EventEmitter} from 'node:events';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { CustomerSession, User, sequelize } from '../models/index.js';
import { fail } from '../utils/http.js';

export const sessionEvents = new EventEmitter();
const digest = text => crypto.createHash('sha256').update(text).digest('hex');
const mac = text => crypto.createHmac('sha256', process.env.JWT_SECRET).update('periyar-customer-refresh-v1:' + text).digest('base64url');
const invalid = () => fail(401, 'Sign in again to continue.', 'SESSION_INVALID');
const slidingExpiry = () => new Date(Date.now() + 365 * 86400000);

function credential(id, generation, nonce) {
  const body = [id, generation, nonce].join('.');
  return body + '.' + mac(body);
}

function describe(value) {
  if (typeof value !== 'string' || !/^[a-f0-9-]{36}\.\d{1,10}\.[A-Za-z0-9_-]{32,64}\.[A-Za-z0-9_-]{43}$/.test(value)) invalid();
  const [id, generation, nonce] = value.split('.');
  if (!crypto.timingSafeEqual(Buffer.from(value), Buffer.from(credential(id, generation, nonce)))) invalid();
  return { id, generation: Number(generation) };
}

function tokens(user, id, refreshToken) {
  if (!Number.isInteger(user.tokenVersion)) invalid();
  const token = jwt.sign({ sub:user.id, role:user.role, ver:user.tokenVersion, sid:id, jti:crypto.randomUUID() },
    process.env.JWT_SECRET, { expiresIn:'15m', algorithm:'HS256' });
  return { token, refreshToken };
}

export async function openSession(user, transaction) {
  const id = crypto.randomUUID();
  const refreshToken = credential(id, 0, crypto.randomBytes(32).toString('base64url'));
  await CustomerSession.create({id, userId:user.id, version:user.tokenVersion, generation:0,
    tokenHash:digest(refreshToken), expiresAt:slidingExpiry()}, {transaction});
  return tokens(user, id, refreshToken);
}

export async function rotateSession(value, requestId) {
  const { id, generation } = describe(value);
  if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(requestId)) fail(400, 'Refresh request ID is invalid.');
  const result = await sequelize.transaction(async transaction => {
    const session = await CustomerSession.findByPk(id, {transaction, lock:transaction.LOCK.UPDATE});
    if (!session || session.revokedAt || session.expiresAt <= new Date()) return null;
    const user = await User.findByPk(session.userId, {transaction});
    if (!user?.active || !['CUSTOMER','DRIVER'].includes(user.role) || (user.role === 'DRIVER' && user.mustChangePassword) || user.tokenVersion !== session.version) return null;
    const next = credential(id, generation + 1, mac(value + ':' + requestId));
    // A lost response can be retried using the same durably stored random request ID.
    if (session.generation === generation + 1 && session.tokenHash === digest(next)) return tokens(user,id,next);
    if (session.generation !== generation || session.tokenHash !== digest(value)) {
      await session.update({revokedAt:new Date()}, {transaction});
      return null;
    }
    await session.update({generation:generation+1, tokenHash:digest(next), expiresAt:slidingExpiry()}, {transaction});
    return tokens(user,id,next);
  });
  if (!result) { sessionEvents.emit('device',id); invalid(); }
  return result;
}

export async function verifyAccess(claims) {
  const user = await User.findByPk(claims.sub);
  if (!user?.active || !Number.isInteger(claims.ver) || user.tokenVersion !== claims.ver || user.role !== claims.role) invalid();
  if (claims.sid) {
    const session = await CustomerSession.findOne({where:{id:claims.sid,userId:user.id,revokedAt:null}});
    if (!session || session.expiresAt <= new Date() || session.version !== user.tokenVersion) invalid();
  }
  return user;
}
