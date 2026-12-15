/**
 * Cryptographic password hashing (PBKDF2-SHA256) and session lookup helpers.
 */

import { createHash, pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';
import { getCookie } from './http.js';

export function hashKey(val) {
  return createHash('sha256').update(String(val || '')).digest('hex').slice(0, 32);
}

export async function checkRateLimit(sql, bucketKey, maxHits, windowMs) {
  const now = Date.now();
  const resetAt = now + windowMs;
  const rows = await sql`
    INSERT INTO rate_limits (bucket_key, count, reset_at)
    VALUES (${bucketKey}, 1, ${resetAt})
    ON CONFLICT (bucket_key) DO UPDATE
    SET
      count = CASE WHEN rate_limits.reset_at <= ${now} THEN 1 ELSE rate_limits.count + 1 END,
      reset_at = CASE WHEN rate_limits.reset_at <= ${now} THEN ${resetAt} ELSE rate_limits.reset_at END
    RETURNING count, reset_at
  `;
  const row = rows[0];
  const count = Number(row?.count || 1);
  const currentReset = Number(row?.reset_at || resetAt);
  const allowed = count <= maxHits;
  const retryAfterSec = Math.max(1, Math.ceil((currentReset - now) / 1000));
  return { allowed, count, retryAfterSec };
}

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
    SELECT
      s.token,
      s.email,
      u.name,
      u.role,
      s.expires_at,
      COALESCE(u.plan, 'essencial') AS plan,
      COALESCE(u.auth_provider, 'password') AS auth_provider,
      u.google_id
    FROM sessions s
    JOIN users u ON u.email = s.email
    WHERE s.token = ${token} AND s.expires_at > ${now}
    LIMIT 1
  `;
  return rows[0] || null;
}
