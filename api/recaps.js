import { del } from '@vercel/blob';
import { metric } from '@vercel/functions';
import { getReadyDb } from './_lib/db.js';
import { getAuthenticatedSession } from './_lib/auth.js';
import { handleRouteError, jsonResponse, parseJsonBody } from './_lib/http.js';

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
      SELECT payload
      FROM recaps
      WHERE owner_email = ${sess.email}
      ORDER BY created_at DESC
    `;

    return jsonResponse({ recaps: rows.map((r) => r.payload) });
  } catch (err) {
    return handleRouteError(err, 'api/recaps:GET');
  }
}

export async function POST(request) {
  const startedAt = performance.now();
  try {
    const sql = await getReadyDb();
    const sess = await getAuthenticatedSession(request, sql);
    if (!sess) {
      return jsonResponse({ error: 'Não autenticado.' }, 401);
    }

    const recap = await parseJsonBody(request);
    if (!recap || typeof recap !== 'object' || !recap.id) {
      metric('recaps.saved', 1, { outcome: 'invalid' });
      return jsonResponse({ error: 'Dados inválidos.' }, 400);
    }

    // Never persist ephemeral browser blob: URLs for customAudio across devices
    const sanitizedRecap = {
      ...recap,
      ownerEmail: sess.email,
      customAudio:
        recap.customAudio?.url && !String(recap.customAudio.url).startsWith('blob:')
          ? recap.customAudio
          : null,
    };

    const createdAt = Number(sanitizedRecap.createdAt) || Date.now();
    sanitizedRecap.createdAt = createdAt;

    await sql`
      INSERT INTO recaps (id, owner_email, created_at, payload)
      VALUES (${String(sanitizedRecap.id)}, ${sess.email}, ${createdAt}, ${JSON.stringify(sanitizedRecap)}::jsonb)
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
