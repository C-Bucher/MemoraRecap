import { createHash } from 'node:crypto';
import { put } from '@vercel/blob';
import { metric } from '@vercel/functions';
import { getReadyDb } from './_lib/db.js';
import { checkRateLimit, getAuthenticatedSession, hashKey } from './_lib/auth.js';
import { resolveUserPlan } from './_lib/plans.js';
import { handleRouteError, jsonResponse, parseJsonBody, verifySameOrigin } from './_lib/http.js';

const MAX_BYTES = 3.5 * 1024 * 1024;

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

    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      metric('photos.uploaded', 1, { outcome: 'unconfigured' });
      return jsonResponse({ error: 'Armazenamento de imagens não configurado.' }, 503);
    }

    const body = await parseJsonBody(request);
    const dataUrl = String(body?.dataUrl || '');
    const photoId = String(body?.id || 'photo').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'photo';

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

    const ownerHash = createHash('sha256').update(sess.email).digest('hex').slice(0, 16);
    const pathname = `recaps/${ownerHash}/${photoId}.${format.ext}`;

    const blob = await put(pathname, buffer, {
      access: 'public',
      contentType: format.mime,
      addRandomSuffix: true,
    });

    metric('photos.uploaded', 1, { outcome: 'success' });
    return jsonResponse({ url: blob.url }, 201);
  } catch (err) {
    metric('photos.uploaded', 1, { outcome: 'error' });
    return handleRouteError(err, 'api/upload-photo');
  } finally {
    metric('photos.uploaded.duration_ms', performance.now() - startedAt);
  }
}
