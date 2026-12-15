import { metric } from '@vercel/functions';
import { getReadyDb } from './_lib/db.js';
import { checkRateLimit, hashKey, hashPassword, newRandomHex } from './_lib/auth.js';
import { resolveUserPlan } from './_lib/plans.js';
import {
  buildSessionCookie,
  getClientIp,
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  verifySameOrigin,
} from './_lib/http.js';

export async function POST(request) {
  const startedAt = performance.now();
  try {
    const originErr = verifySameOrigin(request);
    if (originErr) return originErr;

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

    const ipHash = hashKey(getClientIp(request));
    const rl = await checkRateLimit(sql, `reg:${ipHash}`, 5, 15 * 60 * 1000);
    if (!rl.allowed) {
      metric('auth.register', 1, { outcome: 'rate_limited' });
      return jsonResponse(
        { error: `Muitos cadastros em sequência. Tente novamente em ${rl.retryAfterSec}s.` },
        429
      );
    }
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
      INSERT INTO users (email, name, role, plan, salt_hex, hash_hex, created_at)
      VALUES (${email}, ${name}, 'user', 'essencial', ${saltHex}, ${hashHex}, ${now})
    `;

    await sql`DELETE FROM sessions WHERE expires_at <= ${now}`;
    await sql`
      INSERT INTO sessions (token, email, name, role, expires_at)
      VALUES (${token}, ${email}, ${name}, 'user', ${expiresAt})
    `;

    const planCfg = resolveUserPlan('essencial', 'user');
    metric('auth.register', 1, { outcome: 'success' });
    return jsonResponse(
      { user: { name, email, role: 'user', plan: planCfg.id, limits: planCfg } },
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
