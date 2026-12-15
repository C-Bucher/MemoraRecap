import { createHash } from 'node:crypto';
import { get, put } from '@vercel/blob';
import { metric } from '@vercel/functions';
import { getReadyDb } from './_lib/db.js';
import { checkRateLimit, getAuthenticatedSession, hashKey } from './_lib/auth.js';
import { resolveUserPlan } from './_lib/plans.js';
import { handleRouteError, jsonResponse, parseJsonBody, verifySameOrigin } from './_lib/http.js';

const MAX_BYTES = 3.5 * 1024 * 1024;
const VALID_PATH_RE = /^recaps\/([a-f0-9]{16})\/[a-zA-Z0-9._-]+\.(?:jpg|jpeg|png|webp)$/;

function detectImageFormat(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { mime: 'image/png', ext: 'png' };
  }
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

function ownerHashOf(email) {
  return createHash('sha256').update(String(email || '').toLowerCase()).digest('hex').slice(0, 16);
}

function recapContainsPathname(payload, pathname) {
  if (!payload || typeof payload !== 'object') return false;
  const checkUrl = (u) => {
    if (typeof u !== 'string') return false;
    if (u === pathname) return true;
    try {
      const parsed = new URL(u, 'https://local.invalid');
      return parsed.pathname === '/api/photo' && parsed.searchParams.get('p') === pathname;
    } catch {
      return false;
    }
  };
  if (checkUrl(payload.themePhoto?.dataUrl)) return true;
  if (checkUrl(payload.firstPhoto?.dataUrl)) return true;
  if (checkUrl(payload.lastPhoto?.dataUrl)) return true;
  for (const p of payload.photos || []) {
    if (checkUrl(p?.dataUrl)) return true;
  }
  for (const p of payload.bestPhotos || []) {
    if (checkUrl(p?.dataUrl)) return true;
  }
  return false;
}

export async function GET(request) {
  try {
    const reqUrl = new URL(request.url);
    const pathname = (reqUrl.searchParams.get('p') || '').trim();
    const shareToken = (reqUrl.searchParams.get('share') || '').trim().toLowerCase();

    const match = pathname.match(VALID_PATH_RE);
    if (!match) {
      return jsonResponse({ error: 'Caminho de imagem inválido.' }, 400);
    }

    const pathOwnerHash = match[1];
    const sql = await getReadyDb();
    let authorized = false;

    // 1. Owner authentication via session cookie
    const sess = await getAuthenticatedSession(request, sql);
    if (sess && ownerHashOf(sess.email) === pathOwnerHash) {
      authorized = true;
    }

    // 2. Active share link authorization (strictly scoped to photos inside that shared recap)
    if (!authorized && /^[a-f0-9]{16,64}$/.test(shareToken)) {
      const rows = await sql`
        SELECT payload
        FROM recaps
        WHERE share_token = ${shareToken}
        LIMIT 1
      `;
      if (rows[0]?.payload && recapContainsPathname(rows[0].payload, pathname)) {
        authorized = true;
      }
    }

    if (!authorized) {
      return jsonResponse(
        { error: sess ? 'Acesso negado a esta imagem.' : 'Autenticação necessária.' },
        sess ? 403 : 401
      );
    }

    if (!process.env.BLOB_READ_WRITE_TOKEN && !process.env.BLOB_STORE_ID) {
      return jsonResponse({ error: 'Armazenamento privado não configurado.' }, 503);
    }

    const ifNoneMatch = request.headers.get('if-none-match') || undefined;
    const result = await get(pathname, {
      access: 'private',
      ifNoneMatch,
    });

    if (!result) {
      return jsonResponse({ error: 'Imagem não encontrada.' }, 404);
    }
    if (result.statusCode === 304) {
      return new Response(null, {
        status: 304,
        headers: {
          'Cache-Control': 'private, max-age=3600',
          ...(result.blob?.etag ? { ETag: result.blob.etag } : {}),
        },
      });
    }

    return new Response(result.stream, {
      status: 200,
      headers: {
        'Content-Type': result.blob?.contentType || 'image/jpeg',
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        ...(result.blob?.etag ? { ETag: result.blob.etag } : {}),
      },
    });
  } catch (err) {
    return handleRouteError(err, 'api/photo:GET');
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

    const planCfg = resolveUserPlan(sess.plan, sess.role);
    const rl = await checkRateLimit(
      sql,
      `upload:${hashKey(sess.email)}`,
      planCfg.uploadRateLimitPer10Min,
      10 * 60 * 1000
    );
    if (!rl.allowed) {
      metric('photos.uploaded', 1, { outcome: 'rate_limited' });
      return jsonResponse(
        { error: `Limite temporário de envios atingido. Aguarde ${rl.retryAfterSec}s.` },
        429
      );
    }

    if (!process.env.BLOB_READ_WRITE_TOKEN && !process.env.BLOB_STORE_ID) {
      metric('photos.uploaded', 1, { outcome: 'unconfigured' });
      return jsonResponse({ error: 'Armazenamento privado não configurado.' }, 503);
    }

    const body = await parseJsonBody(request);
    const dataUrl = String(body?.dataUrl || '');
    const photoId =
      String(body?.id || 'photo')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 40) || 'photo';

    const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      metric('photos.uploaded', 1, { outcome: 'invalid' });
      return jsonResponse({ error: 'Formato de imagem inválido.' }, 400);
    }

    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length === 0 || buffer.length > MAX_BYTES) {
      metric('photos.uploaded', 1, { outcome: 'too_large' });
      return jsonResponse({ error: 'Imagem excede o limite permitido.' }, 413);
    }

    const format = detectImageFormat(buffer);
    if (!format) {
      metric('photos.uploaded', 1, { outcome: 'invalid' });
      return jsonResponse({ error: 'Arquivo não é uma imagem válida.' }, 400);
    }

    const ownerHash = ownerHashOf(sess.email);
    const pathname = `recaps/${ownerHash}/${photoId}.${format.ext}`;

    const blob = await put(pathname, buffer, {
      access: 'private',
      contentType: format.mime,
      addRandomSuffix: true,
    });

    const proxyUrl = `/api/photo?p=${encodeURIComponent(blob.pathname)}`;
    metric('photos.uploaded', 1, { outcome: 'success' });
    return jsonResponse({ url: proxyUrl, pathname: blob.pathname }, 201);
  } catch (err) {
    metric('photos.uploaded', 1, { outcome: 'error' });
    if (String(err?.message || '').toLowerCase().includes('public store')) {
      return jsonResponse(
        { error: 'Conecte o Blob Store privado (memorarecap-private) na Vercel para ativar o modo privado.' },
        503
      );
    }
    return handleRouteError(err, 'api/photo:POST');
  } finally {
    metric('photos.uploaded.duration_ms', performance.now() - startedAt);
  }
}
