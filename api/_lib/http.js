/**
 * Shared HTTP response & cookie utilities for Vercel Functions (Web Request/Response API).
 */

export function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

export async function parseJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function getCookie(request, name) {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return part.slice(idx + 1).trim();
    }
  }
  return null;
}

export function buildSessionCookie(token, request, maxAge = 43200) {
  const isHttps =
    process.env.VERCEL === '1' ||
    request.url.startsWith('https://') ||
    request.headers.get('x-forwarded-proto') === 'https';
  const parts = [
    `memora_sid=${token}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAge}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

export function getClientIp(request) {
  const realIp = request.headers.get('x-real-ip');
  if (realIp) return realIp.trim();
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return 'unknown';
}

export function verifySameOrigin(request) {
  const secFetchSite = (request.headers.get('sec-fetch-site') || '').toLowerCase();
  if (secFetchSite === 'cross-site') {
    return jsonResponse({ error: 'Origem da requisição não autorizada.' }, 403);
  }
  const origin = request.headers.get('origin');
  if (!origin) return null;

  const host = (
    request.headers.get('x-forwarded-host') ||
    request.headers.get('host') ||
    ''
  )
    .split(',')[0]
    .trim()
    .toLowerCase();

  if (!host) return null;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    if (originHost !== host) {
      return jsonResponse({ error: 'Origem da requisição não autorizada.' }, 403);
    }
  } catch {
    return jsonResponse({ error: 'Origem inválida.' }, 403);
  }
  return null;
}

export function handleRouteError(err, routeName) {
  console.error(`[${routeName}]`, err);
  if (err?.code === 'DB_NOT_CONFIGURED') {
    return jsonResponse(
      { error: 'Banco de dados ainda não conectado na Vercel (DATABASE_URL ausente).' },
      503
    );
  }
  return jsonResponse({ error: 'Erro interno no servidor.' }, 500);
}
