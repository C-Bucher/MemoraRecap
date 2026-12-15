import { metric } from '@vercel/functions';
import { getReadyDb, isDbConfigured } from './_lib/db.js';
import {
  getAuthenticatedSession,
  hashPassword,
  verifyPassword,
} from './_lib/auth.js';
import { resolveUserPlan } from './_lib/plans.js';
import {
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  verifySameOrigin,
} from './_lib/http.js';

export async function GET(request) {
  try {
    if (!isDbConfigured()) {
      return jsonResponse({ error: 'Não autenticado.' }, 401);
    }
    const sql = await getReadyDb();
    const sess = await getAuthenticatedSession(request, sql);
    if (!sess) {
      return jsonResponse({ error: 'Não autenticado.' }, 401);
    }
    const role = sess.role || 'user';
    const planCfg = resolveUserPlan(sess.plan, role);
    return jsonResponse({
      user: {
        name: sess.name,
        email: sess.email,
        role,
        plan: planCfg.id,
        limits: planCfg,
        authProvider: sess.auth_provider || 'password',
        hasGoogle: Boolean(sess.google_id),
      },
      googleOAuthEnabled: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    });
  } catch (err) {
    return handleRouteError(err, 'api/me');
  }
}

export async function POST(request) {
  const startedAt = performance.now();
  try {
    const originErr = verifySameOrigin(request);
    if (originErr) return originErr;

    const sql = await getReadyDb();
    const sess = await getAuthenticatedSession(request, sql);
    if (!sess) {
      return jsonResponse({ error: 'Não autenticado.' }, 401);
    }

    const body = await parseJsonBody(request);
    const action = String(body?.action || '').trim();

    if (action === 'profile') {
      const name = String(body?.name || '').trim();
      const newEmail = String(body?.email || '').trim().toLowerCase();

      if (name.length < 2 || name.length > 60) {
        return jsonResponse({ error: 'Informe um nome válido (mínimo 2 caracteres).' }, 400);
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(newEmail)) {
        return jsonResponse({ error: 'Informe um e-mail válido.' }, 400);
      }

      if (newEmail !== sess.email) {
        const conflict = await sql`
          SELECT email FROM users WHERE email = ${newEmail} LIMIT 1
        `;
        if (conflict.length > 0) {
          metric('account.updated', 1, { outcome: 'conflict', action: 'profile' });
          return jsonResponse({ error: 'Este e-mail já está em uso por outra conta.' }, 409);
        }

        await sql`
          UPDATE users
          SET name = ${name}, email = ${newEmail}
          WHERE email = ${sess.email}
        `;
        await sql`
          UPDATE recaps
          SET payload = jsonb_set(payload, '{ownerEmail}', to_jsonb(${newEmail}::text), true)
          WHERE owner_email = ${newEmail}
        `;
      } else {
        await sql`
          UPDATE users SET name = ${name} WHERE email = ${sess.email}
        `;
      }

      await sql`
        UPDATE sessions SET name = ${name} WHERE email = ${newEmail}
      `;

      const role = sess.role || 'user';
      const planCfg = resolveUserPlan(sess.plan, role);
      metric('account.updated', 1, { outcome: 'success', action: 'profile' });
      return jsonResponse({
        ok: true,
        user: {
          name,
          email: newEmail,
          role,
          plan: planCfg.id,
          limits: planCfg,
          authProvider: sess.auth_provider || 'password',
          hasGoogle: Boolean(sess.google_id),
        },
      });
    }

    if (action === 'password') {
      const currentPassword = String(body?.currentPassword || '');
      const newPassword = String(body?.newPassword || '');

      if (newPassword.length < 8) {
        return jsonResponse({ error: 'A nova senha deve ter pelo menos 8 caracteres.' }, 400);
      }

      const rows = await sql`
        SELECT salt_hex, hash_hex, COALESCE(auth_provider, 'password') AS auth_provider
        FROM users WHERE email = ${sess.email} LIMIT 1
      `;
      const userRow = rows[0];
      if (!userRow) {
        return jsonResponse({ error: 'Conta não encontrada.' }, 404);
      }

      // Google-only accounts can set an initial password without knowing a prior one
      const needsCurrentCheck = userRow.auth_provider !== 'google';
      if (needsCurrentCheck) {
        if (!currentPassword || !verifyPassword(currentPassword, userRow.salt_hex, userRow.hash_hex)) {
          metric('account.updated', 1, { outcome: 'unauthorized', action: 'password' });
          return jsonResponse({ error: 'Senha atual incorreta.' }, 401);
        }
      }

      const { saltHex, hashHex } = hashPassword(newPassword);
      const nextProvider = userRow.auth_provider === 'google' ? 'both' : userRow.auth_provider;
      await sql`
        UPDATE users
        SET salt_hex = ${saltHex}, hash_hex = ${hashHex}, auth_provider = ${nextProvider}
        WHERE email = ${sess.email}
      `;

      // Invalidate other sessions for security after a password change
      await sql`
        DELETE FROM sessions
        WHERE email = ${sess.email} AND token <> ${sess.token}
      `;

      metric('account.updated', 1, { outcome: 'success', action: 'password' });
      return jsonResponse({ ok: true, authProvider: nextProvider });
    }

    return jsonResponse({ error: 'Ação inválida.' }, 400);
  } catch (err) {
    metric('account.updated', 1, { outcome: 'error' });
    return handleRouteError(err, 'api/account');
  } finally {
    metric('account.updated.duration_ms', performance.now() - startedAt);
  }
}
