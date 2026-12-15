import { metric } from '@vercel/functions';
import { getReadyDb } from './_lib/db.js';
import { getAuthenticatedSession } from './_lib/auth.js';
import { isValidPlanId, resolveUserPlan } from './_lib/plans.js';
import { handleRouteError, jsonResponse, parseJsonBody, verifySameOrigin } from './_lib/http.js';

export async function GET(request) {
  try {
    const sql = await getReadyDb();
    const sess = await getAuthenticatedSession(request, sql);
    if (!sess || sess.role !== 'admin') {
      return jsonResponse({ error: 'Acesso restrito ao administrador.' }, 403);
    }

    const url = new URL(request.url);
    const resource = url.searchParams.get('resource') || 'stats';

    if (resource === 'users') {
      const rows = await sql`
        SELECT
          u.email,
          u.name,
          u.role,
          COALESCE(u.plan, 'essencial') AS plan,
          u.created_at,
          COUNT(r.id)::int AS recap_count
        FROM users u
        LEFT JOIN recaps r ON r.owner_email = u.email
        GROUP BY u.email, u.name, u.role, u.plan, u.created_at
        ORDER BY u.created_at DESC
        LIMIT 100
      `;

      return jsonResponse({
        users: rows.map((u) => {
          const cfg = resolveUserPlan(u.plan, u.role);
          return {
            email: u.email,
            name: u.name,
            role: u.role || 'user',
            plan: cfg.id,
            recapCount: u.recap_count ?? 0,
            createdAt: Number(u.created_at) || 0,
          };
        }),
      });
    }

    const now = Date.now();
    const [uRes, rRes, sRes] = await Promise.all([
      sql`SELECT COUNT(*)::int AS count FROM users`,
      sql`SELECT COUNT(*)::int AS count FROM recaps`,
      sql`SELECT COUNT(*)::int AS count FROM sessions WHERE expires_at > ${now}`,
    ]);

    return jsonResponse({
      totalUsers: uRes[0]?.count ?? 0,
      totalRecaps: rRes[0]?.count ?? 0,
      activeSessions: sRes[0]?.count ?? 0,
    });
  } catch (err) {
    return handleRouteError(err, 'api/admin:GET');
  }
}

export async function POST(request) {
  const startedAt = performance.now();
  try {
    const originErr = verifySameOrigin(request);
    if (originErr) return originErr;

    const sql = await getReadyDb();
    const sess = await getAuthenticatedSession(request, sql);
    if (!sess || sess.role !== 'admin') {
      return jsonResponse({ error: 'Acesso restrito ao administrador.' }, 403);
    }

    const body = await parseJsonBody(request);
    const email = String(body?.email || '').trim().toLowerCase();
    const plan = String(body?.plan || '').trim().toLowerCase();

    if (!email || !isValidPlanId(plan)) {
      metric('admin.plan_updated', 1, { outcome: 'invalid' });
      return jsonResponse({ error: 'E-mail ou plano inválido.' }, 400);
    }

    const updated = await sql`
      UPDATE users
      SET plan = ${plan}
      WHERE email = ${email}
      RETURNING email, name, role, plan
    `;

    if (updated.length === 0) {
      metric('admin.plan_updated', 1, { outcome: 'not_found' });
      return jsonResponse({ error: 'Usuário não encontrado.' }, 404);
    }

    metric('admin.plan_updated', 1, { outcome: 'success', plan });
    return jsonResponse({
      ok: true,
      user: {
        email: updated[0].email,
        name: updated[0].name,
        role: updated[0].role,
        plan: updated[0].plan,
      },
    });
  } catch (err) {
    metric('admin.plan_updated', 1, { outcome: 'error' });
    return handleRouteError(err, 'api/admin:POST');
  } finally {
    metric('admin.plan_updated.duration_ms', performance.now() - startedAt);
  }
}
