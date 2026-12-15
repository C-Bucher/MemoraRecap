import { timingSafeEqual } from 'node:crypto';
import { metric } from '@vercel/functions';
import { getReadyDb } from './_lib/db.js';
import { hashPassword, newRandomHex } from './_lib/auth.js';
import { buildSessionCookie, getCookie } from './_lib/http.js';

function getOrigin(request) {
  const proto = request.headers.get('x-forwarded-proto') || (request.url.startsWith('https://') ? 'https' : 'http');
  const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '').split(',')[0].trim();
  return host ? `${proto}://${host}` : new URL(request.url).origin;
}

function clearStateCookie(isHttps) {
  const parts = ['memora_oauth_state=', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=0'];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function safeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

export async function GET(request) {
  const origin = getOrigin(request);
  const isHttps = origin.startsWith('https://') || process.env.VERCEL === '1';
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();

  if (!clientId || !clientSecret) {
    return Response.redirect(`${origin}/?auth_notice=google_unconfigured#entrar`, 302);
  }

  const reqUrl = new URL(request.url);
  const isCallback =
    reqUrl.searchParams.get('step') === 'callback' ||
    reqUrl.searchParams.has('code') ||
    reqUrl.searchParams.has('error');

  const redirectUri = `${origin}/api/auth/google-callback`;

  // Step 1: Start Google OAuth redirect
  if (!isCallback) {
    const state = newRandomHex(24);
    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', 'openid email profile');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('prompt', 'select_account');

    const cookieParts = [
      `memora_oauth_state=${state}`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/',
      'Max-Age=600',
    ];
    if (isHttps) cookieParts.push('Secure');

    return new Response(null, {
      status: 302,
      headers: {
        Location: authUrl.toString(),
        'Set-Cookie': cookieParts.join('; '),
        'Cache-Control': 'no-store',
      },
    });
  }

  // Step 2: Handle Google OAuth callback
  const startedAt = performance.now();
  try {
    const errParam = reqUrl.searchParams.get('error');
    const code = reqUrl.searchParams.get('code');
    const state = reqUrl.searchParams.get('state');
    const savedState = getCookie(request, 'memora_oauth_state');

    if (errParam || !code || !state || !safeEqual(state, savedState)) {
      metric('auth.google', 1, { outcome: 'invalid_state' });
      return new Response(null, {
        status: 302,
        headers: {
          Location: `${origin}/?auth_notice=google_failed#entrar`,
          'Set-Cookie': clearStateCookie(isHttps),
        },
      });
    }

    const tokenBody = new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    });

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenBody.toString(),
      signal: AbortSignal.timeout(8000),
    });

    if (!tokenRes.ok) {
      metric('auth.google', 1, { outcome: 'token_error' });
      return new Response(null, {
        status: 302,
        headers: {
          Location: `${origin}/?auth_notice=google_failed#entrar`,
          'Set-Cookie': clearStateCookie(isHttps),
        },
      });
    }

    const tokens = await tokenRes.json();
    const userRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(8000),
    });

    if (!userRes.ok) {
      metric('auth.google', 1, { outcome: 'userinfo_error' });
      return new Response(null, {
        status: 302,
        headers: {
          Location: `${origin}/?auth_notice=google_failed#entrar`,
          'Set-Cookie': clearStateCookie(isHttps),
        },
      });
    }

    const profile = await userRes.json();
    const email = String(profile?.email || '').trim().toLowerCase();
    const googleId = String(profile?.sub || '').trim();
    const emailVerified = Boolean(profile?.email_verified);
    const displayName = String(profile?.name || email.split('@')[0] || 'Usuário')
      .trim()
      .slice(0, 60);

    if (!email || !googleId || !emailVerified) {
      metric('auth.google', 1, { outcome: 'unverified_email' });
      return new Response(null, {
        status: 302,
        headers: {
          Location: `${origin}/?auth_notice=google_failed#entrar`,
          'Set-Cookie': clearStateCookie(isHttps),
        },
      });
    }

    const sql = await getReadyDb();
    const now = Date.now();

    const rows = await sql`
      SELECT email, name, role, COALESCE(plan, 'essencial') AS plan, COALESCE(auth_provider, 'password') AS auth_provider
      FROM users
      WHERE google_id = ${googleId} OR email = ${email}
      LIMIT 1
    `;

    let userEmail = email;
    let userName = displayName;
    let userRole = 'user';

    if (rows.length > 0) {
      const existing = rows[0];
      userEmail = existing.email;
      userName = existing.name;
      userRole = existing.role || 'user';
      const nextProvider = existing.auth_provider === 'password' ? 'both' : existing.auth_provider;
      await sql`
        UPDATE users
        SET google_id = ${googleId}, auth_provider = ${nextProvider}
        WHERE email = ${userEmail}
      `;
    } else {
      const { saltHex, hashHex } = hashPassword(newRandomHex(32));
      await sql`
        INSERT INTO users (email, name, role, plan, google_id, auth_provider, salt_hex, hash_hex, created_at)
        VALUES (${email}, ${displayName}, 'user', 'essencial', ${googleId}, 'google', ${saltHex}, ${hashHex}, ${now})
      `;
    }

    const sessionToken = newRandomHex(32);
    const expiresAt = now + 12 * 3600 * 1000;
    await sql`DELETE FROM sessions WHERE expires_at <= ${now}`;
    await sql`
      INSERT INTO sessions (token, email, name, role, expires_at)
      VALUES (${sessionToken}, ${userEmail}, ${userName}, ${userRole}, ${expiresAt})
    `;

    metric('auth.google', 1, { outcome: 'success' });

    const headers = new Headers();
    headers.set('Location', `${origin}/#estudio`);
    headers.set('Cache-Control', 'no-store');
    headers.append('Set-Cookie', clearStateCookie(isHttps));
    headers.append('Set-Cookie', buildSessionCookie(sessionToken, request, 43200));

    return new Response(null, { status: 302, headers });
  } catch (err) {
    console.error('[api/google-auth]', err);
    metric('auth.google', 1, { outcome: 'error' });
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${origin}/?auth_notice=google_failed#entrar`,
        'Set-Cookie': clearStateCookie(isHttps),
      },
    });
  } finally {
    metric('auth.google.duration_ms', performance.now() - startedAt);
  }
}
