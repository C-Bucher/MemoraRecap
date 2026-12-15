/**
 * Lazy Neon Postgres client and idempotent schema + admin bootstrapper.
 */

import { neon } from '@neondatabase/serverless';
import { hashPassword } from './auth.js';

let _sql = null;
let _schemaReady = null;

export function isDbConfigured() {
  return Boolean(process.env.DATABASE_URL || process.env.POSTGRES_URL);
}

export function getSql() {
  const connStr = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!connStr) {
    const err = new Error('DATABASE_URL is not configured');
    err.code = 'DB_NOT_CONFIGURED';
    throw err;
  }
  if (!_sql) {
    _sql = neon(connStr);
  }
  return _sql;
}

async function initSchemaAndAdmin(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS users (
      email TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      plan TEXT NOT NULL DEFAULT 'essencial',
      salt_hex TEXT NOT NULL,
      hash_hex TEXT NOT NULL,
      created_at BIGINT NOT NULL
    )
  `;

  await sql`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'essencial'
  `;

  await sql`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS google_id TEXT
  `;

  await sql`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS auth_provider TEXT NOT NULL DEFAULT 'password'
  `;

  await sql`
    UPDATE users
    SET plan = 'unlimited'
    WHERE role = 'admin' AND plan <> 'unlimited'
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      email TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      expires_at BIGINT NOT NULL
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS recaps (
      id TEXT PRIMARY KEY,
      owner_email TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
      created_at BIGINT NOT NULL,
      payload JSONB NOT NULL
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_recaps_owner_created
    ON recaps (owner_email, created_at DESC)
  `;

  // Ensure email updates cascade cleanly to sessions and recaps
  const fks = await sql`
    SELECT conname, confupdtype
    FROM pg_constraint
    WHERE conname IN ('sessions_email_fkey', 'recaps_owner_email_fkey')
  `;
  for (const fk of fks) {
    if (fk.confupdtype !== 'c') {
      if (fk.conname === 'sessions_email_fkey') {
        await sql`ALTER TABLE sessions DROP CONSTRAINT sessions_email_fkey`;
        await sql`
          ALTER TABLE sessions
          ADD CONSTRAINT sessions_email_fkey
          FOREIGN KEY (email) REFERENCES users(email) ON DELETE CASCADE ON UPDATE CASCADE
        `;
      } else if (fk.conname === 'recaps_owner_email_fkey') {
        await sql`ALTER TABLE recaps DROP CONSTRAINT recaps_owner_email_fkey`;
        await sql`
          ALTER TABLE recaps
          ADD CONSTRAINT recaps_owner_email_fkey
          FOREIGN KEY (owner_email) REFERENCES users(email) ON DELETE CASCADE ON UPDATE CASCADE
        `;
      }
    }
  }

  await sql`
    ALTER TABLE recaps
    ADD COLUMN IF NOT EXISTS share_token TEXT
  `;

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_recaps_share_token
    ON recaps (share_token)
    WHERE share_token IS NOT NULL
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS login_attempts (
      email TEXT PRIMARY KEY,
      attempts INTEGER NOT NULL DEFAULT 0,
      locked_until BIGINT NOT NULL DEFAULT 0
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS rate_limits (
      bucket_key TEXT PRIMARY KEY,
      count INTEGER NOT NULL DEFAULT 0,
      reset_at BIGINT NOT NULL
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS geo_cache (
      coord_key TEXT PRIMARY KEY,
      location TEXT NOT NULL,
      created_at BIGINT NOT NULL
    )
  `;

  // Seed admin user from Vercel environment variables if configured and missing
  const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || '';
  if (adminEmail && adminPassword.length >= 8) {
    const existing = await sql`SELECT email FROM users WHERE role = 'admin' LIMIT 1`;
    if (existing.length === 0) {
      const { saltHex, hashHex } = hashPassword(adminPassword);
      const now = Date.now();
      await sql`
        INSERT INTO users (email, name, role, plan, salt_hex, hash_hex, created_at)
        VALUES (${adminEmail}, 'Administrador', 'admin', 'unlimited', ${saltHex}, ${hashHex}, ${now})
        ON CONFLICT (email) DO NOTHING
      `;
    }
  }
}

export async function getReadyDb() {
  const sql = getSql();
  if (!_schemaReady) {
    _schemaReady = initSchemaAndAdmin(sql).catch((err) => {
      _schemaReady = null;
      throw err;
    });
  }
  await _schemaReady;
  return sql;
}
