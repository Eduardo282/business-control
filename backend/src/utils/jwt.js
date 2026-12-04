import jwt from 'jsonwebtoken';
import { createHmac } from 'node:crypto';
import { env } from '../config/env.js';

export function signToken(payload) {
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN });
}

export function verifyToken(token) {
  const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
  if (!payload || typeof payload !== 'object' || Object.hasOwn(payload, 'purpose')) {
    throw new Error('Invalid session token');
  }
  return payload;
}

// Separate signing keys prevent grants from authenticating as normal sessions.
function purposeKey(purpose) {
  return createHmac('sha256', env.JWT_SECRET)
    .update(`business-control:purpose:${purpose}`)
    .digest();
}

export function signPurposeToken(payload, purpose, expiresIn) {
  return jwt.sign({ ...payload, purpose }, purposeKey(purpose), {
    algorithm: 'HS256',
    expiresIn,
  });
}

export function verifyPurposeToken(token, purpose) {
  const payload = jwt.verify(token, purposeKey(purpose), { algorithms: ['HS256'] });
  if (payload.purpose !== purpose || !Number.isFinite(payload.exp)) {
    throw new Error('Invalid token purpose or expiration');
  }
  return payload;
}
