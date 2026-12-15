import { metric } from '@vercel/functions';
import { getReadyDb, isDbConfigured } from './_lib/db.js';
import {
  checkRateLimit,
  hashKey,
  hashPassword,
  newRandomHex,
  verifyPassword,
} from './_lib/auth.js';
import { resolveUserPlan } from './_lib/plans.js';
import {
  buildSessionCookie,
  getClientIp,
  getCookie,
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  verifySameOrigin,
} from './_lib/http.js';

async function handleRegister(request) {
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
      { user: { name, email, role: 'user', plan: planCfg.id, limits: planCfg, authProvider: 'password', hasGoogle: false } },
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

async function handleLogin(request) {
  const startedAt = performance.now();
  try {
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
      SELECT email, name, role, COALESCE(plan, 'essencial') AS plan,
             COALESCE(auth_provider, 'password') AS auth_provider, google_id,
             salt_hex, hash_hex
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
      {
        user: {
          name: user.name,
          email: user.email,
          role,
          plan: planCfg.id,
          limits: planCfg,
          authProvider: user.auth_provider || 'password',
          hasGoogle: Boolean(user.google_id),
        },
      },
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

async function handleLogout(request) {
  try {
    const token = getCookie(request, 'memora_sid');
    if (token && isDbConfigured()) {
      const sql = await getReadyDb();
      await sql`DELETE FROM sessions WHERE token = ${token}`;
    }
    return jsonResponse(
      { ok: true },
      200,
      { 'Set-Cookie': buildSessionCookie('', request, 0) }
    );
  } catch (err) {
    return handleRouteError(err, 'api/logout');
  }
}

export async function POST(request) {
  const originErr = verifySameOrigin(request);
  if (originErr) return originErr;

  const url = new URL(request.url);
  const action = url.searchParams.get('action');

  if (action === 'register') return handleRegister(request);
  if (action === 'login') return handleLogin(request);
  if (action === 'logout') return handleLogout(request);

  return jsonResponse({ error: 'Rota de autenticação inválida.' }, 404);
}
