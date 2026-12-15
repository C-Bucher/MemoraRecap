import { metric } from '@vercel/functions';
import { getReadyDb } from './_lib/db.js';
import { hashPassword, newRandomHex } from './_lib/auth.js';
import {
  buildSessionCookie,
  handleRouteError,
  jsonResponse,
  parseJsonBody,
} from './_lib/http.js';

export async function POST(request) {
  const startedAt = performance.now();
  try {
    const body = await parseJsonBody(request);
    const name = String(body?.name || '').trim();
    const email = String(body?.email || '').trim().toLowerCase();
    const password = String(body?.password || '');

    if (name.length < 2 || name.length > 60) {
      metric('auth.register', 1, { outcome: 'invalid' });
      return jsonResponse({ error: 'Informe seu nome (mínimo 2 caracteres).' }, 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      metric('auth.register', 1, { outcome: 'invalid' });
      return jsonResponse({ error: 'Informe um e-mail válido.' }, 400);
    }
    if (password.length < 8) {
      metric('auth.register', 1, { outcome: 'invalid' });
      return jsonResponse({ error: 'A senha deve ter pelo menos 8 caracteres.' }, 400);
    }

    const sql = await getReadyDb();
    const existing = await sql`SELECT email FROM users WHERE email = ${email} LIMIT 1`;
    if (existing.length > 0) {
      metric('auth.register', 1, { outcome: 'conflict' });
      return jsonResponse({ error: 'Este e-mail já está cadastrado.' }, 409);
    }

    const { saltHex, hashHex } = hashPassword(password);
    const now = Date.now();
    const token = newRandomHex(32);
    const expiresAt = now + 12 * 3600 * 1000;

    await sql`
      INSERT INTO users (email, name, role, salt_hex, hash_hex, created_at)
      VALUES (${email}, ${name}, 'user', ${saltHex}, ${hashHex}, ${now})
    `;

    await sql`DELETE FROM sessions WHERE expires_at <= ${now}`;
    await sql`
      INSERT INTO sessions (token, email, name, role, expires_at)
      VALUES (${token}, ${email}, ${name}, 'user', ${expiresAt})
    `;

    metric('auth.register', 1, { outcome: 'success' });
    return jsonResponse(
      { user: { name, email, role: 'user' } },
      201,
      { 'Set-Cookie': buildSessionCookie(token, request, 43200) }
    );
  } catch (err) {
    metric('auth.register', 1, { outcome: 'error' });
    return handleRouteError(err, 'api/register');
  } finally {
    metric('auth.register.duration_ms', performance.now() - startedAt);
  }
}
