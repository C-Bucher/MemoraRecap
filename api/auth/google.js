import { newRandomHex } from '../_lib/auth.js';

function getOrigin(request) {
  const proto = request.headers.get('x-forwarded-proto') || (request.url.startsWith('https://') ? 'https' : 'http');
  const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '').split(',')[0].trim();
  return host ? `${proto}://${host}` : new URL(request.url).origin;
}

export async function GET(request) {
  const origin = getOrigin(request);
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();

  if (!clientId || !clientSecret) {
    return Response.redirect(`${origin}/?auth_notice=google_unconfigured#auth`, 302);
  }

  const state = newRandomHex(24);
  const redirectUri = `${origin}/api/auth/google-callback`;

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('prompt', 'select_account');

  const isHttps = origin.startsWith('https://') || process.env.VERCEL === '1';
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
