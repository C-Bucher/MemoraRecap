import { metric } from '@vercel/functions';
import { getReadyDb } from './_lib/db.js';
import { newRandomHex, verifyPassword } from './_lib/auth.js';
import { resolveUserPlan } from './_lib/plans.js';
import {
  buildSessionCookie,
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
    const email = String(body?.email || '').trim().toLowerCase();
    const password = String(body?.password || '');

    if (!email || !password) {
      metric('auth.login', 1, { outcome: 'invalid' });
      return jsonResponse({ error: 'Preencha e-mail e senha.' }, 400);
    }

    const sql = await getReadyDb();
    const now = Date.now();

    const rlRows = await sql`
      SELECT attempts, locked_until FROM login_attempts WHERE email = ${email} LIMIT 1
    `;
    if (rlRows.length > 0 && Number(rlRows[0].locked_until) > now) {
      const secs = Math.ceil((Number(rlRows[0].locked_until) - now) / 1000);
      metric('auth.login', 1, { outcome: 'rate_limited' });
      return jsonResponse({ error: `Muitas tentativas. Aguarde ${secs}s.` }, 429);
    }

    const users = await sql`
      SELECT email, name, role, COALESCE(plan, 'essencial') AS plan, salt_hex, hash_hex
      FROM users WHERE email = ${email} LIMIT 1
    `;
    const user = users[0] || null;
    const valid = user ? verifyPassword(password, user.salt_hex, user.hash_hex) : false;

    if (!valid) {
      const prevAttempts = rlRows.length > 0 ? Number(rlRows[0].attempts) : 0;
      const nextAttempts = prevAttempts + 1;
      const lockedUntil = nextAttempts >= 5 ? now + 60000 : 0;
      const resetAttempts = nextAttempts >= 5 ? 0 : nextAttempts;
      await sql`
        INSERT INTO login_attempts (email, attempts, locked_until)
        VALUES (${email}, ${resetAttempts}, ${lockedUntil})
        ON CONFLICT (email) DO UPDATE
        SET attempts = ${resetAttempts}, locked_until = ${lockedUntil}
      `;
      metric('auth.login', 1, { outcome: 'unauthorized' });
      return jsonResponse({ error: 'E-mail ou senha incorretos.' }, 401);
    }

    await sql`DELETE FROM login_attempts WHERE email = ${email}`;
    await sql`DELETE FROM sessions WHERE expires_at <= ${now}`;

    const role = user.role || 'user';
    const planCfg = resolveUserPlan(user.plan, role);
    const token = newRandomHex(32);
    const expiresAt = now + 12 * 3600 * 1000;

    await sql`
      INSERT INTO sessions (token, email, name, role, expires_at)
      VALUES (${token}, ${user.email}, ${user.name}, ${role}, ${expiresAt})
    `;

    metric('auth.login', 1, { outcome: 'success' });
    return jsonResponse(
      { user: { name: user.name, email: user.email, role, plan: planCfg.id, limits: planCfg } },
      200,
      { 'Set-Cookie': buildSessionCookie(token, request, 43200) }
    );
  } catch (err) {
    metric('auth.login', 1, { outcome: 'error' });
    return handleRouteError(err, 'api/login');
  } finally {
    metric('auth.login.duration_ms', performance.now() - startedAt);
  }
}
