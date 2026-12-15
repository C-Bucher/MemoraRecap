import { del } from '@vercel/blob';
import { metric } from '@vercel/functions';
import { getReadyDb } from './_lib/db.js';
import { checkRateLimit, getAuthenticatedSession, hashKey } from './_lib/auth.js';
import { HARD_MAX_PHOTOS_UNLIMITED, resolveUserPlan } from './_lib/plans.js';
import { handleRouteError, jsonResponse, parseJsonBody, verifySameOrigin } from './_lib/http.js';

const MAX_PAYLOAD_BYTES = 3.5 * 1024 * 1024;

function isAllowedPhotoUrl(url) {
  if (typeof url !== 'string' || !url) return false;
  if (/^\/api\/photo\?p=recaps(?:%2F|\/)[a-f0-9]{16}(?:%2F|\/)[a-zA-Z0-9._%-]+$/i.test(url)) return true;
  if (/^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\//i.test(url)) return true;
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) return true;
  if (/^assets\/demo\/[a-z0-9._-]+$/i.test(url)) return true;
  return false;
}

function collectBlobTargets(recap) {
  const targets = new Set();
  const maybeAdd = (u) => {
    if (typeof u !== 'string') return;
    if (u.startsWith('/api/photo?')) {
      try {
        const parsed = new URL(u, 'https://local.invalid');
        const p = parsed.searchParams.get('p');
        if (p && p.startsWith('recaps/')) targets.add(p);
      } catch {
        // ignore malformed url
      }
      return;
    }
    if (u.includes('.blob.vercel-storage.com/')) {
      targets.add(u);
    }
  };
  maybeAdd(recap?.themePhoto?.dataUrl);
  maybeAdd(recap?.firstPhoto?.dataUrl);
  maybeAdd(recap?.lastPhoto?.dataUrl);
  for (const p of recap?.photos || []) maybeAdd(p?.dataUrl);
  for (const p of recap?.bestPhotos || []) maybeAdd(p?.dataUrl);
  return Array.from(targets);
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

    const planCfg = resolveUserPlan(sess.plan, sess.role);
    const maxPhotosAllowed =
      planCfg.maxPhotosPerRecap !== null ? planCfg.maxPhotosPerRecap : HARD_MAX_PHOTOS_UNLIMITED;

    const photos = Array.isArray(recap.photos) ? recap.photos : [];
    if (photos.length > maxPhotosAllowed) {
      metric('recaps.saved', 1, { outcome: 'plan_photo_limit' });
      const msg =
        planCfg.maxPhotosPerRecap !== null
          ? `Seu plano ${planCfg.name} permite até ${planCfg.maxPhotosPerRecap} fotos por Recap. Faça upgrade para adicionar mais fotos.`
          : `Limite técnico máximo de ${HARD_MAX_PHOTOS_UNLIMITED} fotos por Recap atingido.`;
      return jsonResponse({ error: msg, code: 'PLAN_PHOTO_LIMIT', plan: planCfg.id }, 403);
    }
    for (const p of photos) {
      if (p?.dataUrl && !isAllowedPhotoUrl(p.dataUrl)) {
        metric('recaps.saved', 1, { outcome: 'invalid' });
        return jsonResponse({ error: 'URL de imagem não permitida.' }, 400);
      }
    }

    if (planCfg.maxRecaps !== null) {
      const countRows = await sql`
        SELECT COUNT(*)::int AS count FROM recaps
        WHERE owner_email = ${sess.email} AND id <> ${recapId}
      `;
      if ((countRows[0]?.count ?? 0) >= planCfg.maxRecaps) {
        metric('recaps.saved', 1, { outcome: 'plan_recap_limit' });
        return jsonResponse(
          {
            error: `Você atingiu o limite de ${planCfg.maxRecaps} Recaps do plano ${planCfg.name}. Faça upgrade ou exclua um Recap antigo.`,
            code: 'PLAN_RECAP_LIMIT',
            plan: planCfg.id,
          },
          403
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

    if (existing[0]?.payload && (process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID)) {
      const blobTargets = collectBlobTargets(existing[0].payload);
      if (blobTargets.length > 0) {
        try {
          await del(blobTargets);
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
