/**
 * Real music matcher & HTML5 Audio player.
 * Fetches official 30s previews from iTunes Search API or plays a user-uploaded audio file.
 */

export const VIBES = {
  romantic: {
    id: 'romantic',
    label: 'Romântico & Acústico',
    description: 'Músicas suaves e românticas para celebrar momentos a dois.',
    tracks: [
      { title: 'Aliança', artist: 'Tribalistas', mood: 'Acústico', query: 'Tribalistas Alianca' },
      { title: 'Partilhar', artist: 'Rubel', mood: 'MPB Suave', query: 'Rubel Partilhar' },
      { title: 'Golden Hour', artist: 'JVKE', mood: 'Pôr do Sol', query: 'JVKE Golden Hour' },
    ],
  },
  summer: {
    id: 'summer',
    label: 'Verão, Praia & Estrada',
    description: 'Energia solar, brisa do mar e clima leve de viagem.',
    tracks: [
      { title: 'Sunroof', artist: 'Nicky Youre', mood: 'Estrada & Sol', query: 'Nicky Youre Sunroof' },
      { title: 'Deixa Tudo Como Tá', artist: 'Thiaguinho', mood: 'Alto Astral', query: 'Thiaguinho Deixa Tudo Como Ta' },
      { title: 'Sina', artist: 'Djavan', mood: 'Praia & MPB', query: 'Djavan Sina' },
    ],
  },
  nostalgic: {
    id: 'nostalgic',
    label: 'Nostálgico & Indie',
    description: 'Faixas calmas e memoráveis para reviver cada detalhe do ano.',
    tracks: [
      { title: 'Trevo (Tu)', artist: 'ANAVITÓRIA', mood: 'Afeto & Calma', query: 'Anavitoria Trevo Tu' },
      { title: 'Outra Vida', artist: 'Armandinho', mood: 'Boa Memória', query: 'Armandinho Outra Vida' },
      { title: 'See You Again', artist: 'Tyler, The Creator', mood: 'Indie Chill', query: 'Tyler The Creator See You Again' },
    ],
  },
  party: {
    id: 'party',
    label: 'Energia & Festa',
    description: 'Batidas vibrantes para os melhores encontros e celebrações.',
    tracks: [
      { title: 'Levitating', artist: 'Dua Lipa', mood: 'Pop Vibrante', query: 'Dua Lipa Levitating' },
      { title: 'Blinding Lights', artist: 'The Weeknd', mood: 'Synthwave', query: 'The Weeknd Blinding Lights' },
      { title: 'Pesadão', artist: 'IZA', mood: 'Alto Astral', query: 'IZA Pesadao' },
    ],
  },
};

const previewCache = new Map();

/**
 * Parses and validates a YouTube or Spotify link into a safe embed config.
 * Returns null if the URL is empty or unsupported.
 */
export function parseMusicLink(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let url;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase();

  // YouTube (youtube.com, www.youtube.com, m.youtube.com, music.youtube.com, youtu.be)
  if (host === 'youtu.be' || host.endsWith('youtube.com')) {
    let videoId = '';
    if (host === 'youtu.be') {
      videoId = url.pathname.replace(/^\/+/, '').split('/')[0];
    } else if (url.pathname.startsWith('/shorts/')) {
      videoId = url.pathname.split('/')[2] || '';
    } else if (url.pathname.startsWith('/embed/')) {
      videoId = url.pathname.split('/')[2] || '';
    } else {
      videoId = url.searchParams.get('v') || '';
    }
    if (/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      return {
        provider: 'youtube',
        id: videoId,
        embedUrl: `https://www.youtube.com/embed/${videoId}?autoplay=1&loop=1&playlist=${videoId}&enablejsapi=1`,
        originalUrl: url.href,
        label: 'YouTube',
      };
    }
  }

  // Spotify (open.spotify.com/track/ID or /intl-pt/track/ID or album/playlist)
  if (host === 'open.spotify.com') {
    const parts = url.pathname.split('/').filter(Boolean);
    const cleaned = parts[0]?.startsWith('intl-') ? parts.slice(1) : parts;
    const type = cleaned[0];
    const id = cleaned[1];
    if (['track', 'album', 'playlist'].includes(type) && /^[A-Za-z0-9]{22}$/.test(id)) {
      return {
        provider: 'spotify',
        id,
        embedUrl: `https://open.spotify.com/embed/${type}/${id}?utm_source=generator&theme=0`,
        originalUrl: url.href,
        label: 'Spotify',
        height: 80,
      };
    }
  }

  return null;
}

export function detectBestVibe(selectedVibe, category, photos) {
  if (selectedVibe && selectedVibe !== 'auto' && VIBES[selectedVibe]) {
    return VIBES[selectedVibe];
  }

  const scores = { romantic: 0, summer: 0, nostalgic: 0, party: 0 };

  // Category baseline signal
  if (category === 'couple') scores.romantic += 2.2;
  else if (category === 'travel') scores.summer += 2.2;
  else if (category === 'friends') scores.party += 2.2;
  else if (category === 'family') scores.nostalgic += 1.8;
  else scores.nostalgic += 0.8;

  if (photos && photos.length > 0) {
    const avgSat = photos.reduce((s, p) => s + (p.avgSat ?? 0.35), 0) / photos.length;
    const avgLum = photos.reduce((s, p) => s + (p.avgLum ?? 0.5), 0) / photos.length;

    // Photo lighting & color saturation cues
    if (avgLum > 0.56 && avgSat > 0.34) scores.summer += 2.5;
    else if (avgLum > 0.52 && avgSat <= 0.34) scores.romantic += 1.4;
    else if (avgLum < 0.38 && avgSat > 0.35) scores.party += 2.4;
    else if (avgLum < 0.44) scores.nostalgic += 2.3;
    else scores.romantic += 1.2;

    // Location & event cues extracted from photo metadata / user labels
    const locBlob = photos.map((p) => (p.location || '').toLowerCase()).join(' ');
    if (/(praia|litoral|mar|ilha|piscina|bahia|rio|búzios|buzios|ubatuba|noronha|fortaleza|maceió|maceio|natal|porto de galinhas|florian)/.test(locBlob)) {
      scores.summer += 2.6;
    }
    if (/(festa|show|balada|festival|bar|formatura|aniversário|aniversario|carnaval)/.test(locBlob)) {
      scores.party += 2.6;
    }
    if (/(casamento|jantar|pôr do sol|por do sol|gramado|campos do jordão|campos do jordao|paris|roma)/.test(locBlob)) {
      scores.romantic += 2.2;
    }
    if (/(serra|museu|parque|café|cafe|casa|família|familia|viagem|trilha|galeria|sesi)/.test(locBlob)) {
      scores.nostalgic += 1.8;
    }
  }

  let bestId = 'romantic';
  let bestScore = -1;
  for (const [id, val] of Object.entries(scores)) {
    if (val > bestScore) {
      bestScore = val;
      bestId = id;
    }
  }
  return VIBES[bestId];
}

async function fetchPreviewUrl(query) {
  if (previewCache.has(query)) return previewCache.get(query);
  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=1`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const preview = data?.results?.[0]?.previewUrl || null;
    if (preview) previewCache.set(query, preview);
    return preview;
  } catch {
    return null;
  }
}

// Prefetch default previews in background so playback starts immediately on user click
(function prefetchDefaultTracks() {
  Object.values(VIBES).forEach((vibe) => {
    vibe.tracks.forEach((t) => {
      fetchPreviewUrl(t.query);
    });
  });
})();

export async function resolveMusicLinkPreview(originalUrl) {
  try {
    const res = await fetch(`/api/music-resolve?url=${encodeURIComponent(originalUrl)}`);
    if (!res.ok) return null;
    const data = await res.json();
    return data || null;
  } catch {
    return null;
  }
}

export class RealMusicPlayer {
  constructor() {
    this.audio = new Audio();
    this.audio.loop = true;
    this.volume = 0.65;
    this.audio.volume = this.volume;
    this.vibe = VIBES.romantic;
    this.trackIndex = 0;
    this.customAudioUrl = null;
    this.customAudioName = null;
  }

  setVibe(vibe, customAudio = null) {
    this.vibe = vibe || VIBES.romantic;
    this.trackIndex = 0;
    this.customAudioUrl = customAudio?.url || null;
    this.customAudioName = customAudio?.name || null;
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, Number(val)));
    this.audio.volume = this.volume;
    this.audio.muted = this.volume === 0;
  }

  getCurrentTrack() {
    if (this.customAudioUrl) {
      return {
        title: this.customAudioName || 'Sua música selecionada',
        artist: 'Áudio personalizado',
        mood: 'Arquivo local',
      };
    }
    const list = this.vibe.tracks;
    return list[this.trackIndex % list.length];
  }

  playDirectUrl(url) {
    if (!url) return false;
    this._playSrc(url);
    return true;
  }

  async playQuery(query) {
    if (!query) return false;
    const cached = previewCache.get(query);
    if (cached) {
      this._playSrc(cached);
      return true;
    }
    const url = await fetchPreviewUrl(query);
    if (!url) return false;
    this._playSrc(url);
    return true;
  }

  start() {
    if (this.customAudioUrl) {
      this._playSrc(this.customAudioUrl);
      return;
    }

    const track = this.getCurrentTrack();
    const cached = previewCache.get(track.query);
    if (cached) {
      this._playSrc(cached);
      return;
    }

    this._fetchAndPlay(0);
  }

  async _fetchAndPlay(attempt) {
    if (attempt >= this.vibe.tracks.length) return;
    const idx = (this.trackIndex + attempt) % this.vibe.tracks.length;
    const track = this.vibe.tracks[idx];
    const previewUrl = await fetchPreviewUrl(track.query);
    if (previewUrl) {
      this.trackIndex = idx;
      this._playSrc(previewUrl);
    } else {
      await this._fetchAndPlay(attempt + 1);
    }
  }

  _playSrc(src) {
    if (this.audio.src !== src) {
      this.audio.src = src;
    }
    this.audio.volume = this.volume;
    this.audio.muted = this.volume === 0;
    this.audio.play().catch(() => {});
  }

  pause() {
    this.audio.pause();
  }

  resume() {
    if (this.audio.src) {
      this.audio.volume = this.volume;
      this.audio.muted = this.volume === 0;
      this.audio.play().catch(() => {});
    }
  }

  stop() {
    this.audio.pause();
    this.audio.currentTime = 0;
  }
}
