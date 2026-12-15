import { getReadyDb } from '../_lib/db.js';
import { getAuthenticatedSession } from '../_lib/auth.js';
import { handleRouteError, jsonResponse } from '../_lib/http.js';

export async function GET(request) {
  try {
    const sql = await getReadyDb();
    const sess = await getAuthenticatedSession(request, sql);
    if (!sess || sess.role !== 'admin') {
      return jsonResponse({ error: 'Acesso restrito ao administrador.' }, 403);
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
    return handleRouteError(err, 'api/admin/stats');
  }
}
