import { metric } from '@vercel/functions';
import { jsonResponse } from './_lib/http.js';

export async function GET(request) {
  const startedAt = performance.now();
  try {
    const reqUrl = new URL(request.url);
    const targetUrl = (reqUrl.searchParams.get('url') || '').trim();
    if (!targetUrl) {
      return jsonResponse({ error: 'URL ausente.' }, 400);
    }

    let oembedUrl = null;
    let provider = 'other';
    if (/^https:\/\/open\.spotify\.com\//.test(targetUrl)) {
      provider = 'spotify';
      oembedUrl = `https://open.spotify.com/oembed?url=${encodeURIComponent(targetUrl)}`;
    } else if (/^https:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//.test(targetUrl)) {
      provider = 'youtube';
      oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(targetUrl)}&format=json`;
    }

    if (!oembedUrl) {
      metric('music.resolve', 1, { outcome: 'unsupported', provider });
      return jsonResponse({ error: 'Link não suportado.' }, 400);
    }

    const metaRes = await fetch(oembedUrl, { signal: AbortSignal.timeout(6000) });
    if (!metaRes.ok) {
      metric('music.resolve', 1, { outcome: 'miss', provider });
      return jsonResponse({ title: '', previewUrl: null });
    }
    const meta = await metaRes.json();

    const rawTitle = String(meta.title || '')
      .replace(/\([^)]*\)|\[[^\]]*\]|Official Video|Clipe Oficial|Lyric Video|Audio|Lyrics|Letra|\|.*/gi, '')
      .replace(/[-–—]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const author = String(meta.author_name || '')
      .replace(/ - Topic|VEVO|Oficial|Official/gi, '')
      .trim();

    const primaryQuery = rawTitle.length >= 8 ? rawTitle : `${rawTitle} ${author}`.trim();
    let previewUrl = null;

    const searchItunes = async (q) => {
      if (!q) return null;
      const res = await fetch(
        `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=1`,
        { signal: AbortSignal.timeout(6000) }
      );
      if (!res.ok) return null;
      const data = await res.json();
      return data?.results?.[0]?.previewUrl || null;
    };

    previewUrl = await searchItunes(primaryQuery);
    if (!previewUrl && author) {
      previewUrl = await searchItunes(`${rawTitle} ${author}`.trim());
    }

    metric('music.resolve', 1, { outcome: previewUrl ? 'hit' : 'miss', provider });
    return jsonResponse({ title: meta.title || '', previewUrl });
  } catch (err) {
    console.error('[api/music-resolve]', err);
    metric('music.resolve', 1, { outcome: 'error' });
    return jsonResponse({ title: '', previewUrl: null });
  } finally {
    metric('music.resolve.duration_ms', performance.now() - startedAt);
  }
}
