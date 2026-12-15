/**
 * Cryptographic password hashing (PBKDF2-SHA256) and session lookup helpers.
 */

import { pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';
import { getCookie } from './http.js';

export function newRandomHex(numBytes = 32) {
  return randomBytes(numBytes).toString('hex');
}

export function hashPassword(password, saltHex = '') {
  const salt = saltHex || newRandomHex(16);
  const hashHex = pbkdf2Sync(
    String(password),
    Buffer.from(salt, 'hex'),
    100000,
    32,
    'sha256'
  ).toString('hex');
  return { saltHex: salt, hashHex };
}

export function verifyPassword(password, saltHex, expectedHashHex) {
  if (!saltHex || !expectedHashHex) return false;
  const { hashHex } = hashPassword(password, saltHex);
  const a = Buffer.from(hashHex, 'hex');
  const b = Buffer.from(expectedHashHex, 'hex');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function getAuthenticatedSession(request, sql) {
  const token = getCookie(request, 'memora_sid');
  if (!token) return null;
  const now = Date.now();
  const rows = await sql`
    SELECT token, email, name, role, expires_at
    FROM sessions
    WHERE token = ${token} AND expires_at > ${now}
    LIMIT 1
  `;
  return rows[0] || null;
}
