import { getReadyDb, isDbConfigured } from './_lib/db.js';
import {
  buildSessionCookie,
  getCookie,
  handleRouteError,
  jsonResponse,
  verifySameOrigin,
} from './_lib/http.js';

export async function POST(request) {
  try {
    const originErr = verifySameOrigin(request);
    if (originErr) return originErr;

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
