import { del } from '@vercel/blob';
import { metric } from '@vercel/functions';
import { getReadyDb } from './_lib/db.js';
import { checkRateLimit, getAuthenticatedSession, hashKey } from './_lib/auth.js';
import { handleRouteError, jsonResponse, parseJsonBody, verifySameOrigin } from './_lib/http.js';

const MAX_PHOTOS = 40;
const MAX_RECAPS_PER_USER = 50;
const MAX_PAYLOAD_BYTES = 3.5 * 1024 * 1024;

function isAllowedPhotoUrl(url) {
  if (typeof url !== 'string' || !url) return false;
  if (/^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\//i.test(url)) return true;
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) return true;
  if (/^assets\/demo\/[a-z0-9._-]+$/i.test(url)) return true;
  return false;
}

function collectBlobUrls(recap) {
  const urls = new Set();
  const maybeAdd = (u) => {
    if (typeof u === 'string' && u.includes('.blob.vercel-storage.com/')) {
      urls.add(u);
    }
  };
  maybeAdd(recap?.themePhoto?.dataUrl);
  for (const p of recap?.photos || []) maybeAdd(p?.dataUrl);
  for (const p of recap?.bestPhotos || []) maybeAdd(p?.dataUrl);
  return Array.from(urls);
}

export async function GET(request) {
  try {
    const sql = await getReadyDb();
    const sess = await getAuthenticatedSession(request, sql);
    if (!sess) {
      return jsonResponse({ error: 'Não autenticado.' }, 401);
    }

    const rows = await sql`
      SELECT payload, share_token
      FROM recaps
      WHERE owner_email = ${sess.email}
      ORDER BY created_at DESC
    `;

    return jsonResponse({
      recaps: rows.map((r) => ({
        ...r.payload,
        shareToken: r.share_token || null,
      })),
    });
  } catch (err) {
    return handleRouteError(err, 'api/recaps:GET');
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

    const rl = await checkRateLimit(sql, `recap:${hashKey(sess.email)}`, 20, 10 * 60 * 1000);
    if (!rl.allowed) {
      metric('recaps.saved', 1, { outcome: 'rate_limited' });
      return jsonResponse(
        { error: `Muitos salvamentos em sequência. Aguarde ${rl.retryAfterSec}s.` },
        429
      );
    }

    const recap = await parseJsonBody(request);
    if (!recap || typeof recap !== 'object') {
      metric('recaps.saved', 1, { outcome: 'invalid' });
      return jsonResponse({ error: 'Dados inválidos.' }, 400);
    }

    const recapId = String(recap.id || '').trim();
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(recapId)) {
      metric('recaps.saved', 1, { outcome: 'invalid' });
      return jsonResponse({ error: 'Identificador de Recap inválido.' }, 400);
    }

    const photos = Array.isArray(recap.photos) ? recap.photos : [];
    if (photos.length > MAX_PHOTOS) {
      metric('recaps.saved', 1, { outcome: 'invalid' });
      return jsonResponse({ error: `Máximo de ${MAX_PHOTOS} fotos por Recap.` }, 400);
    }
    for (const p of photos) {
      if (p?.dataUrl && !isAllowedPhotoUrl(p.dataUrl)) {
        metric('recaps.saved', 1, { outcome: 'invalid' });
        return jsonResponse({ error: 'URL de imagem não permitida.' }, 400);
      }
    }

    if (sess.role !== 'admin') {
      const countRows = await sql`
        SELECT COUNT(*)::int AS count FROM recaps
        WHERE owner_email = ${sess.email} AND id <> ${recapId}
      `;
      if ((countRows[0]?.count ?? 0) >= MAX_RECAPS_PER_USER) {
        metric('recaps.saved', 1, { outcome: 'limit_reached' });
        return jsonResponse(
          { error: `Limite de ${MAX_RECAPS_PER_USER} Recaps salvos por conta atingido.` },
          400
        );
      }
    }

    const yearNum = Number(recap.year);
    const sanitizedRecap = {
      ...recap,
      id: recapId,
      ownerEmail: sess.email,
      title: String(recap.title || 'Nosso Ano em Memórias').trim().slice(0, 80),
      year: Number.isInteger(yearNum) && yearNum >= 2000 && yearNum <= 2100 ? yearNum : new Date().getFullYear(),
      closingMessage: String(recap.closingMessage || '').trim().slice(0, 240),
      customAudio:
        recap.customAudio?.url && !String(recap.customAudio.url).startsWith('blob:')
          ? recap.customAudio
          : null,
    };

    const serialized = JSON.stringify(sanitizedRecap);
    if (serialized.length > MAX_PAYLOAD_BYTES) {
      metric('recaps.saved', 1, { outcome: 'too_large' });
      return jsonResponse({ error: 'Recap excede o tamanho máximo permitido.' }, 413);
    }

    const createdAt = Number(sanitizedRecap.createdAt) || Date.now();
    sanitizedRecap.createdAt = createdAt;

    await sql`
      INSERT INTO recaps (id, owner_email, created_at, payload)
      VALUES (${recapId}, ${sess.email}, ${createdAt}, ${serialized}::jsonb)
      ON CONFLICT (id) DO UPDATE
      SET payload = EXCLUDED.payload, created_at = EXCLUDED.created_at
      WHERE recaps.owner_email = ${sess.email}
    `;

    metric('recaps.saved', 1, { outcome: 'success' });
    return jsonResponse({ recap: sanitizedRecap }, 201);
  } catch (err) {
    metric('recaps.saved', 1, { outcome: 'error' });
    return handleRouteError(err, 'api/recaps:POST');
  } finally {
    metric('recaps.saved.duration_ms', performance.now() - startedAt);
  }
}

export async function DELETE(request) {
  try {
    const originErr = verifySameOrigin(request);
    if (originErr) return originErr;

    const sql = await getReadyDb();
    const sess = await getAuthenticatedSession(request, sql);
    if (!sess) {
      return jsonResponse({ error: 'Não autenticado.' }, 401);
    }

    const url = new URL(request.url);
    const id = url.searchParams.get('id');
    if (!id) {
      return jsonResponse({ error: 'ID ausente.' }, 400);
    }

    const existing = await sql`
      SELECT payload FROM recaps
      WHERE id = ${id} AND owner_email = ${sess.email}
      LIMIT 1
    `;

    await sql`
      DELETE FROM recaps
      WHERE id = ${id} AND owner_email = ${sess.email}
    `;

    if (existing[0]?.payload && process.env.BLOB_READ_WRITE_TOKEN) {
      const blobUrls = collectBlobUrls(existing[0].payload);
      if (blobUrls.length > 0) {
        try {
          await del(blobUrls);
        } catch (blobErr) {
          console.error('[api/recaps:DELETE] blob cleanup failed', blobErr);
        }
      }
    }

    return jsonResponse({ ok: true });
  } catch (err) {
    return handleRouteError(err, 'api/recaps:DELETE');
  }
}
