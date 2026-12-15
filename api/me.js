import { getReadyDb, isDbConfigured } from './_lib/db.js';
import { getAuthenticatedSession } from './_lib/auth.js';
import { handleRouteError, jsonResponse } from './_lib/http.js';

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
    return jsonResponse({
      user: {
        name: sess.name,
        email: sess.email,
        role: sess.role || 'user',
      },
    });
  } catch (err) {
    return handleRouteError(err, 'api/me');
  }
}
