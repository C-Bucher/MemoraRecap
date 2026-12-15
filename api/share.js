import { metric } from '@vercel/functions';
import { getReadyDb } from './_lib/db.js';
import { getAuthenticatedSession, newRandomHex } from './_lib/auth.js';
import { handleRouteError, jsonResponse, parseJsonBody, verifySameOrigin } from './_lib/http.js';

function attachShareToPhoto(photo, shareToken) {
  if (!photo || typeof photo !== 'object') return photo;
  if (typeof photo.dataUrl === 'string' && photo.dataUrl.startsWith('/api/photo?')) {
    const sep = photo.dataUrl.includes('?') ? '&' : '?';
    return {
      ...photo,
      dataUrl: `${photo.dataUrl}${sep}share=${encodeURIComponent(shareToken)}`,
    };
  }
  return photo;
}

function sanitizePublicRecap(payload, shareToken) {
  if (!payload || typeof payload !== 'object') return null;
  const { ownerEmail: _omit, ...rest } = payload;
  return {
    ...rest,
    themePhoto: attachShareToPhoto(rest.themePhoto, shareToken),
    firstPhoto: attachShareToPhoto(rest.firstPhoto, shareToken),
    lastPhoto: attachShareToPhoto(rest.lastPhoto, shareToken),
    bestPhotos: Array.isArray(rest.bestPhotos)
      ? rest.bestPhotos.map((p) => attachShareToPhoto(p, shareToken))
      : [],
    photos: Array.isArray(rest.photos)
      ? rest.photos.map((p) => attachShareToPhoto(p, shareToken))
      : [],
    isSharedView: true,
    shareToken,
  };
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
    const recapId = String(body?.recapId || '').trim();
    if (!recapId) {
      return jsonResponse({ error: 'ID do Recap ausente.' }, 400);
    }

    const rows = await sql`
      SELECT id, share_token
      FROM recaps
      WHERE id = ${recapId} AND owner_email = ${sess.email}
      LIMIT 1
    `;
    if (rows.length === 0) {
      metric('recaps.share_created', 1, { outcome: 'not_found' });
      return jsonResponse({ error: 'Recap não encontrado.' }, 404);
    }

    let shareToken = rows[0].share_token;
    if (!shareToken) {
      shareToken = newRandomHex(16);
      await sql`
        UPDATE recaps
        SET share_token = ${shareToken}
        WHERE id = ${recapId} AND owner_email = ${sess.email}
      `;
    }

    metric('recaps.share_created', 1, { outcome: 'success' });
    return jsonResponse({
      shareToken,
      sharePath: `/?r=${shareToken}`,
    });
  } catch (err) {
    metric('recaps.share_created', 1, { outcome: 'error' });
    return handleRouteError(err, 'api/share:POST');
  } finally {
    metric('recaps.share_created.duration_ms', performance.now() - startedAt);
  }
}

export async function GET(request) {
  const startedAt = performance.now();
  try {
    const reqUrl = new URL(request.url);
    const token = (reqUrl.searchParams.get('token') || '').trim().toLowerCase();
    if (!/^[a-f0-9]{16,64}$/.test(token)) {
      metric('recaps.shared_view', 1, { outcome: 'invalid' });
      return jsonResponse({ error: 'Link de compartilhamento inválido.' }, 400);
    }

    const sql = await getReadyDb();
    const rows = await sql`
      SELECT payload
      FROM recaps
      WHERE share_token = ${token}
      LIMIT 1
    `;
    if (rows.length === 0) {
      metric('recaps.shared_view', 1, { outcome: 'not_found' });
      return jsonResponse({ error: 'Recap não encontrado ou indisponível.' }, 404);
    }

    const publicRecap = sanitizePublicRecap(rows[0].payload, token);
    metric('recaps.shared_view', 1, { outcome: 'success' });
    return jsonResponse({ recap: publicRecap });
  } catch (err) {
    metric('recaps.shared_view', 1, { outcome: 'error' });
    return handleRouteError(err, 'api/share:GET');
  } finally {
    metric('recaps.shared_view.duration_ms', performance.now() - startedAt);
  }
}

export async function DELETE(request) {
  const startedAt = performance.now();
  try {
    const originErr = verifySameOrigin(request);
    if (originErr) return originErr;

    const sql = await getReadyDb();
    const sess = await getAuthenticatedSession(request, sql);
    if (!sess) {
      return jsonResponse({ error: 'Não autenticado.' }, 401);
    }

    const reqUrl = new URL(request.url);
    const recapId = (reqUrl.searchParams.get('recapId') || '').trim();
    if (!recapId) {
      return jsonResponse({ error: 'ID do Recap ausente.' }, 400);
    }

    await sql`
      UPDATE recaps
      SET share_token = NULL
      WHERE id = ${recapId} AND owner_email = ${sess.email}
    `;

    metric('recaps.share_revoked', 1, { outcome: 'success' });
    return jsonResponse({ ok: true });
  } catch (err) {
    metric('recaps.share_revoked', 1, { outcome: 'error' });
    return handleRouteError(err, 'api/share:DELETE');
  } finally {
    metric('recaps.share_revoked.duration_ms', performance.now() - startedAt);
  }
}
