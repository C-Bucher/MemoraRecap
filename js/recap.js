/**
 * Story-mode Recap Player, stats builder, Demo generator, and PNG Summary Card exporter.
 */

import { detectBestVibe, RealMusicPlayer } from './music.js';
import { detectImageFocalPoint } from './exif.js';

const MONTH_NAMES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const SLIDE_DURATION_MS = 6500;

export function buildRecapData({ title, year, category, vibeId, photos, ownerEmail, customAudio, musicLink, closingMessage }) {
  const sorted = [...photos].sort((a, b) => a.timestamp - b.timestamp);
  const monthCounts = new Array(12).fill(0);
  const locationCounts = new Map();
  const colorCounts = new Map();

  for (const p of sorted) {
    const parsedMonth = p.timestamp ? new Date(p.timestamp).getMonth() : p.monthIndex;
    const monthIdx = Number.isInteger(parsedMonth) && parsedMonth >= 0 && parsedMonth < 12 ? parsedMonth : 0;
    monthCounts[monthIdx]++;
    const loc = (p.location || 'Local não informado').trim();
    const locKey = loc.toLowerCase();
    const prev = locationCounts.get(locKey);
    if (prev) {
      prev.count++;
    } else {
      locationCounts.set(locKey, { name: loc, count: 1 });
    }
    for (const hex of p.palette || []) {
      colorCounts.set(hex, (colorCounts.get(hex) || 0) + 1);
    }
  }

  let topMonthIdx = 0;
  monthCounts.forEach((c, idx) => {
    if (c > monthCounts[topMonthIdx]) topMonthIdx = idx;
  });

  const topLocations = Array.from(locationCounts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  const topPalette = Array.from(colorCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([hex]) => hex);

  const bestPhotos = [...sorted]
    .sort((a, b) => {
      if (a.starred !== b.starred) return a.starred ? -1 : 1;
      return (b.qualityScore || 0) - (a.qualityScore || 0);
    })
    .slice(0, 3);

  const chosenTheme = sorted.find((p) => p.isTheme) || bestPhotos[0] || sorted[0] || null;
  const vibe = detectBestVibe(vibeId, category, sorted);

  return {
    id: crypto.randomUUID(),
    ownerEmail,
    title: title || 'Nosso Ano em Memórias',
    year: Number(year) || new Date().getFullYear(),
    category,
    vibeId: vibe.id,
    vibeLabel: vibe.label,
    vibeDescription: vibe.description,
    tracks: vibe.tracks,
    customAudio: customAudio || null,
    musicLink: musicLink || null,
    closingMessage: (closingMessage || '').trim(),
    themePhoto: chosenTheme,
    totalPhotos: sorted.length,
    topMonth: MONTH_NAMES[topMonthIdx],
    topMonthCount: monthCounts[topMonthIdx],
    topLocations,
    topPalette: topPalette.length ? topPalette : ['#ff4d8d', '#7c3aed', '#06d6a0', '#ffb703'],
    firstPhoto: sorted[0] || null,
    lastPhoto: sorted.length > 1 ? sorted[sorted.length - 1] : null,
    bestPhotos,
    photos: sorted,
    createdAt: Date.now(),
  };
}

export function createDemoRecap() {
  const demoPhotos = [
    {
      id: 'demo-1',
      name: 'praia-do-forte-por-do-sol.jpg',
      dataUrl: 'assets/demo/praia-do-forte-1.jpg',
      width: 1200,
      height: 900,
      focalX: 50,
      focalY: 48,
      timestamp: new Date(2026, 9, 14, 17, 30).getTime(),
      monthIndex: 9,
      location: 'Praia do Forte, BA',
      qualityScore: 96,
      palette: ['#e08b49', '#f2be7e', '#2d232e', '#6f8b8e'],
      starred: true,
      isTheme: true,
    },
    {
      id: 'demo-2',
      name: 'praia-do-forte-piscinas.jpg',
      dataUrl: 'assets/demo/praia-do-forte-2.jpg',
      width: 1200,
      height: 900,
      focalX: 50,
      focalY: 50,
      timestamp: new Date(2026, 9, 15, 11, 20).getTime(),
      monthIndex: 9,
      location: 'Praia do Forte, BA',
      qualityScore: 91,
      palette: ['#2fa8b8', '#7cd4db', '#366844', '#e8d8b9'],
      starred: false,
    },
    {
      id: 'demo-3',
      name: 'campos-do-jordao-capivari.jpg',
      dataUrl: 'assets/demo/campos-do-jordao-1.jpg',
      width: 1200,
      height: 900,
      focalX: 50,
      focalY: 45,
      timestamp: new Date(2026, 6, 20, 18, 40).getTime(),
      monthIndex: 6,
      location: 'Campos do Jordão, SP',
      qualityScore: 94,
      palette: ['#d99b52', '#3a4b63', '#1f2636', '#8d6442'],
      starred: true,
    },
    {
      id: 'demo-4',
      name: 'campos-do-jordao-chale.jpg',
      dataUrl: 'assets/demo/campos-do-jordao-2.jpg',
      width: 1200,
      height: 900,
      focalX: 50,
      focalY: 48,
      timestamp: new Date(2026, 6, 21, 16, 15).getTime(),
      monthIndex: 6,
      location: 'Campos do Jordão, SP',
      qualityScore: 89,
      palette: ['#8b5e3c', '#3d5245', '#d9b08c', '#232b28'],
      starred: false,
    },
    {
      id: 'demo-5',
      name: 'jantar-sao-paulo.jpg',
      dataUrl: 'assets/demo/sao-paulo-1.jpg',
      width: 1200,
      height: 900,
      focalX: 50,
      focalY: 50,
      timestamp: new Date(2026, 4, 10, 20, 45).getTime(),
      monthIndex: 4,
      location: 'São Paulo, SP',
      qualityScore: 92,
      palette: ['#1b233d', '#e5a454', '#7a3b47', '#3f507a'],
      starred: true,
    },
  ];

  const demo = buildRecapData({
    title: 'Nosso 2026 (Demonstração)',
    year: 2026,
    category: 'travel',
    vibeId: 'summer',
    photos: demoPhotos,
    ownerEmail: 'demo',
    closingMessage: 'Cada momento ao seu lado fez esse ano valer a pena.',
  });
  demo.autoPlayVibe = true;
  return demo;
}

function applySmartPhotoFit(img, photo, containerEl = null) {
  const fx = typeof photo?.focalX === 'number' ? photo.focalX : 50;
  const fy = typeof photo?.focalY === 'number' ? photo.focalY : 30;
  img.style.objectPosition = `${fx}% ${fy}%`;

  if (containerEl) {
    const markOrientation = (w, h) => {
      if (w && h) {
        containerEl.classList.toggle('is-portrait', h > w * 1.05);
      }
    };
    if (photo?.width && photo?.height) {
      markOrientation(photo.width, photo.height);
    } else {
      img.addEventListener('load', () => markOrientation(img.naturalWidth, img.naturalHeight), {
        once: true,
      });
    }
  }
}

function formatMilestoneDate(ts) {
  if (!ts) return 'Início do ano';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return 'Início do ano';
  const day = d.getDate();
  const month = MONTH_NAMES[d.getMonth()]?.toLowerCase() || '';
  return `${day} de ${month}`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function wrapCanvasText(ctx, text, maxWidth) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      // Break an extra-long single word if it alone exceeds maxWidth
      if (ctx.measureText(word).width > maxWidth) {
        let chunk = '';
        for (const ch of word) {
          if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

export async function downloadSummaryCard(recap) {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;

  // Pre-measure wrapped closing message so the full quote always fits cleanly
  const quoteFont = 'italic 26px sans-serif';
  const quoteLineH = 38;
  let quoteLines = [];
  if (recap.closingMessage && recap.closingMessage.trim()) {
    const measureCtx = canvas.getContext('2d');
    measureCtx.font = quoteFont;
    quoteLines = wrapCanvasText(measureCtx, `"${recap.closingMessage.trim()}"`, 884);
  }

  const quoteBoxTop = 1272;
  const quoteBoxH = quoteLines.length ? quoteLines.length * quoteLineH + 40 : 0;
  const canvasHeight = quoteLines.length
    ? Math.max(1380, quoteBoxTop + quoteBoxH + 74)
    : 1350;

  canvas.height = canvasHeight;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, 1080, canvasHeight);
  bg.addColorStop(0, '#1c0f36');
  bg.addColorStop(0.55, '#0f172a');
  bg.addColorStop(1, '#092424');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1080, canvasHeight);

  const glow = ctx.createRadialGradient(850, 220, 30, 850, 220, 420);
  glow.addColorStop(0, 'rgba(255, 77, 141, 0.45)');
  glow.addColorStop(1, 'rgba(255, 77, 141, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1080, canvasHeight);

  ctx.fillStyle = '#ff8fb8';
  ctx.font = 'bold 34px sans-serif';
  ctx.fillText(`MEMORA RECAP • ${recap.year}`, 72, 108);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 64px sans-serif';
  ctx.fillText(recap.title, 72, 190, 936);

  const heroPhoto = recap.themePhoto || recap.bestPhotos?.[0] || recap.photos?.[0];
  if (heroPhoto?.dataUrl) {
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        if (/^https?:\/\//i.test(heroPhoto.dataUrl)) {
          i.crossOrigin = 'anonymous';
        }
        i.onload = () => resolve(i);
        i.onerror = reject;
        i.src = heroPhoto.dataUrl;
      });
      const boxX = 72;
      const boxY = 240;
      const boxW = 936;
      const boxH = 480;

      // Always run fresh face/subject focal-point detection on the rendered image
      let focal = { focalX: heroPhoto.focalX ?? 50, focalY: heroPhoto.focalY ?? 36 };
      try {
        focal = await detectImageFocalPoint(img);
      } catch {
        // Keep stored fallback focal point
      }

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxW, boxH, 32);
      ctx.clip();

      const scale = Math.max(boxW / img.width, boxH / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;

      // Full-bleed cover crop centered directly on the detected face/subject
      const faceX = (typeof focal.focalX === 'number' ? focal.focalX : 50) / 100;
      const faceY = (typeof focal.focalY === 'number' ? focal.focalY : 36) / 100;
      const offsetX = Math.max(boxW - dw, Math.min(0, boxW * 0.5 - faceX * dw));
      const offsetY = Math.max(boxH - dh, Math.min(0, boxH * 0.44 - faceY * dh));

      ctx.drawImage(img, boxX + offsetX, boxY + offsetY, dw, dh);
      ctx.restore();
    } catch {
      // Ignore if image fails
    }
  }

  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.roundRect(72, 760, 936, 200, 26);
  ctx.fill();

  const rawTopLoc = recap.topLocations?.[0]?.name || 'Vários lugares';
  const topLoc = rawTopLoc.length > 20 ? `${rawTopLoc.slice(0, 19).trim()}…` : rawTopLoc;
  const stats = [
    { label: 'FOTOS ANALISADAS', val: String(recap.totalPhotos), x: 108, maxW: 250 },
    { label: 'MÊS MAIS MARCANTE', val: recap.topMonth, x: 394, maxW: 265 },
    { label: 'LOCAL FAVORITO', val: topLoc, x: 690, maxW: 292 },
  ];
  stats.forEach((st) => {
    ctx.fillStyle = '#9ba3bc';
    ctx.font = 'bold 21px sans-serif';
    ctx.fillText(st.label, st.x, 825, st.maxW);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(st.val, st.x, 885, st.maxW);
  });

  ctx.fillStyle = '#9ba3bc';
  ctx.font = 'bold 24px sans-serif';
  ctx.fillText('PALETA DO ANO', 72, 1025);
  (recap.topPalette || []).slice(0, 4).forEach((hex, idx) => {
    ctx.fillStyle = hex;
    ctx.beginPath();
    ctx.roundRect(72 + idx * 110, 1048, 90, 64, 16);
    ctx.fill();
  });

  const track = recap.tracks?.[0];
  const chosenTrackLabel =
    recap.customAudio?.name ||
    recap.musicLink?.resolvedTitle ||
    (track ? `${track.title} — ${track.artist}` : recap.vibeLabel);
  ctx.fillStyle = '#9ba3bc';
  ctx.font = 'bold 24px sans-serif';
  ctx.fillText('TRILHA SONORA', 72, 1180);
  ctx.fillStyle = '#82f7d8';
  ctx.font = 'bold 36px sans-serif';
  ctx.fillText(chosenTrackLabel, 72, 1235, 936);

  if (quoteLines.length > 0) {
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.beginPath();
    ctx.roundRect(72, quoteBoxTop, 936, quoteBoxH, 20);
    ctx.fill();

    // Accent bar on the left of the quote box
    ctx.fillStyle = '#ff4d8d';
    ctx.beginPath();
    ctx.roundRect(72, quoteBoxTop, 6, quoteBoxH, 4);
    ctx.fill();

    ctx.fillStyle = '#f1f5f9';
    ctx.font = quoteFont;
    quoteLines.forEach((line, idx) => {
      ctx.fillText(line, 102, quoteBoxTop + 44 + idx * quoteLineH);
    });

    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.font = '20px sans-serif';
    ctx.fillText('Memora Recap', 72, canvasHeight - 30);
  } else {
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.font = '22px sans-serif';
    ctx.fillText('Memora Recap', 72, 1300);
  }

  const link = document.createElement('a');
  link.download = `memora-recap-${recap.year}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

export class RecapPlayer {
  constructor() {
    this.overlay = document.getElementById('recap-overlay');
    this.stage = document.getElementById('recap-stage');
    this.slidesWrap = document.getElementById('recap-slides');
    this.progressRow = document.getElementById('recap-progress-row');
    this.titleEl = document.getElementById('recap-player-title');
    this.volumeSlider = document.getElementById('recap-volume');
    this.embedWrap = document.getElementById('recap-embed-wrap');
    this.themeBg = document.getElementById('recap-theme-bg');
    this.pausedPill = document.getElementById('recap-paused-pill');
    this.pauseIndicator = document.getElementById('recap-pause-indicator');

    this.lightbox = document.getElementById('recap-lightbox');
    this.lightboxImg = document.getElementById('lightbox-img');
    this.lightboxCaption = document.getElementById('lightbox-caption');
    this.lightboxPrevBtn = document.getElementById('btn-lightbox-prev');
    this.lightboxNextBtn = document.getElementById('btn-lightbox-next');

    this.music = new RealMusicPlayer();

    this.recap = null;
    this.slides = [];
    this.currentIdx = 0;
    this.rafId = null;
    this.slideStart = 0;
    this.elapsedBeforePause = 0;
    this.isPaused = false;
    this.placeExpanded = false;
    this.lightboxOpen = false;
    this.lightboxPhotos = [];
    this.lightboxIdx = 0;
    this.onShare = null;

    this._bindEvents();
  }

  setShareHandler(fn) {
    this.onShare = typeof fn === 'function' ? fn : null;
  }

  _bindEvents() {
    // Close when clicking outside the recap box
    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) {
        this.close();
      }
    });

    // Click inside recap stage to toggle pause (ignoring interactive controls, accordions and zoomable photos)
    this.stage.addEventListener('click', (e) => {
      if (e.target.closest('button, a, input, .recap-top-bar, .recap-nav, .recap-zoomable, .place-accordion')) {
        return;
      }
      this.togglePause();
    });

    document.getElementById('btn-slide-prev').addEventListener('click', (e) => {
      e.stopPropagation();
      this.prev();
    });
    document.getElementById('btn-slide-next').addEventListener('click', (e) => {
      e.stopPropagation();
      this.next();
    });

    this.volumeSlider.addEventListener('input', (e) => {
      const vol = Number(e.target.value);
      this.music.setVolume(vol / 100);
      this._setEmbedVolume(vol);
    });

    // Lightbox events
    if (this.lightbox) {
      this.lightbox.addEventListener('click', (e) => {
        if (e.target === this.lightbox) {
          this.closePhotoLightbox();
        }
      });
      document.getElementById('btn-lightbox-close')?.addEventListener('click', () => {
        this.closePhotoLightbox();
      });
      this.lightboxPrevBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        this._stepLightbox(-1);
      });
      this.lightboxNextBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        this._stepLightbox(1);
      });
    }

    document.addEventListener('keydown', (e) => {
      if (this.overlay.classList.contains('hidden')) return;
      if (this.lightboxOpen) {
        if (e.key === 'Escape') {
          this.closePhotoLightbox();
        } else if (e.key === 'ArrowRight') {
          this._stepLightbox(1);
        } else if (e.key === 'ArrowLeft') {
          this._stepLightbox(-1);
        }
        return;
      }
      if (e.key === 'Escape') {
        if (this.placeExpanded) {
          this._collapseAllPlaces();
        } else {
          this.close();
        }
        return;
      }
      if (e.key === 'ArrowRight') this.next();
      if (e.key === 'ArrowLeft') this.prev();
      if (e.key === ' ') {
        e.preventDefault();
        this.togglePause();
      }
    });
  }

  _postEmbedCommand(func, args = []) {
    const iframe = this.embedWrap?.querySelector('iframe');
    if (!iframe || !iframe.contentWindow) return;
    iframe.contentWindow.postMessage(
      JSON.stringify({ event: 'command', func, args }),
      '*'
    );
  }

  _setEmbedVolume(vol) {
    this._postEmbedCommand('setVolume', [vol]);
  }

  _isTimerFrozen() {
    return this.isPaused || this.lightboxOpen || this.placeExpanded;
  }

  togglePause() {
    if (this.isPaused) {
      this.resume();
    } else {
      this.pause();
    }
  }

  pause() {
    if (this.isPaused) return;
    if (!this._isTimerFrozen()) {
      this.elapsedBeforePause = Math.min(SLIDE_DURATION_MS, performance.now() - this.slideStart);
    }
    this.isPaused = true;
    this.stage?.classList.add('is-paused');
    this.pausedPill?.classList.remove('hidden');
    this.pauseIndicator?.classList.remove('hidden');
    this.music.pause();
    this._postEmbedCommand('pauseVideo');
  }

  resume() {
    if (!this.isPaused) return;
    this.isPaused = false;
    this.stage?.classList.remove('is-paused');
    this.pausedPill?.classList.add('hidden');
    this.pauseIndicator?.classList.add('hidden');
    if (!this._isTimerFrozen()) {
      this.slideStart = performance.now() - this.elapsedBeforePause;
    }
    this.music.resume();
    this._postEmbedCommand('playVideo');
  }

  _setPlaceExpanded(expanded) {
    if (expanded && !this.placeExpanded) {
      if (!this._isTimerFrozen()) {
        this.elapsedBeforePause = Math.min(SLIDE_DURATION_MS, performance.now() - this.slideStart);
      }
      this.placeExpanded = true;
    } else if (!expanded && this.placeExpanded) {
      this.placeExpanded = false;
      if (!this._isTimerFrozen()) {
        this.slideStart = performance.now() - this.elapsedBeforePause;
      }
    }
  }

  _collapseAllPlaces() {
    const placeSlide = this.slidesWrap?.querySelector('.slide-theme-places');
    if (placeSlide) {
      placeSlide.classList.remove('has-expanded-place');
      placeSlide.querySelectorAll('.place-accordion.is-open').forEach((acc) => {
        acc.classList.remove('is-open');
        acc.querySelector('.place-row')?.setAttribute('aria-expanded', 'false');
      });
    }
    this._setPlaceExpanded(false);
  }

  openPhotoLightbox(photo, photoList = null) {
    if (!this.lightbox || !photo?.dataUrl) return;
    const list = (photoList && photoList.length ? photoList : this.recap?.photos || [photo]).filter(
      (p) => p?.dataUrl
    );
    this.lightboxPhotos = list.length ? list : [photo];
    const foundIdx = this.lightboxPhotos.findIndex((p) => p.id === photo.id && p.dataUrl === photo.dataUrl);
    this.lightboxIdx = foundIdx >= 0 ? foundIdx : 0;

    if (!this._isTimerFrozen()) {
      this.elapsedBeforePause = Math.min(SLIDE_DURATION_MS, performance.now() - this.slideStart);
    }
    this.lightboxOpen = true;
    this._renderLightboxPhoto();
    this.lightbox.classList.remove('hidden');
  }

  _stepLightbox(delta) {
    if (!this.lightboxPhotos.length) return;
    this.lightboxIdx = (this.lightboxIdx + delta + this.lightboxPhotos.length) % this.lightboxPhotos.length;
    this._renderLightboxPhoto();
  }

  _renderLightboxPhoto() {
    const p = this.lightboxPhotos[this.lightboxIdx];
    if (!p) return;
    this.lightboxImg.src = p.dataUrl;
    this.lightboxImg.alt = p.location || 'Foto ampliada';

    const parts = [];
    if (p.location) parts.push(p.location);
    if (p.timestamp) {
      const d = new Date(p.timestamp);
      if (!Number.isNaN(d.getTime())) {
        parts.push(d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }));
      }
    }
    if (this.lightboxPhotos.length > 1) {
      parts.push(`${this.lightboxIdx + 1} / ${this.lightboxPhotos.length}`);
    }
    this.lightboxCaption.textContent = parts.join(' • ');
    this.lightboxCaption.classList.toggle('hidden', parts.length === 0);

    const showNav = this.lightboxPhotos.length > 1;
    this.lightboxPrevBtn?.classList.toggle('hidden', !showNav);
    this.lightboxNextBtn?.classList.toggle('hidden', !showNav);
  }

  closePhotoLightbox() {
    if (!this.lightboxOpen) return;
    this.lightboxOpen = false;
    this.lightbox?.classList.add('hidden');
    if (!this._isTimerFrozen()) {
      this.slideStart = performance.now() - this.elapsedBeforePause;
    }
  }

  open(recap) {
    this.recap = recap;
    this.currentIdx = 0;
    this.isPaused = false;
    this.placeExpanded = false;
    this.lightboxOpen = false;
    this.elapsedBeforePause = 0;
    this.stage?.classList.remove('is-paused');
    this.pausedPill?.classList.add('hidden');
    this.pauseIndicator?.classList.add('hidden');
    this.lightbox?.classList.add('hidden');

    this.titleEl.textContent = `${recap.title} • ${recap.year}`;

    // Apply blurred theme photo background (chosen theme photo or top-scored best photo)
    const bgPhoto = recap.themePhoto || recap.bestPhotos?.[0] || recap.photos?.[0];
    if (this.themeBg) {
      this.themeBg.style.backgroundImage = bgPhoto?.dataUrl ? `url("${bgPhoto.dataUrl}")` : 'none';
    }

    this._renderSlides(recap);
    this._renderProgressBars();

    const vol = Number(this.volumeSlider.value);
    this.music.setVolume(vol / 100);

    const vibe = detectBestVibe(recap.vibeId, recap.category, recap.photos);
    this.music.setVibe(vibe, recap.customAudio || null);
    this._clearEmbed();

    this.music.stop();
    if (recap.musicLink?.previewUrl) {
      this.music.playDirectUrl(recap.musicLink.previewUrl);
    } else if (recap.musicLink?.provider === 'youtube' && recap.musicLink.embedUrl) {
      this._renderBgEmbed(recap.musicLink, vol);
    } else if (recap.customAudio?.url) {
      this.music.start();
    } else if (recap.autoPlayVibe) {
      this.music.start();
    }

    this.overlay.classList.remove('hidden');
    this._goToSlide(0);
    this._startTicker();
  }

  _renderBgEmbed(musicLink, vol) {
    this.embedWrap.replaceChildren();
    const iframe = document.createElement('iframe');
    iframe.src = musicLink.embedUrl;
    iframe.width = '1';
    iframe.height = '1';
    iframe.allow = 'autoplay; encrypted-media';
    iframe.title = 'Audio';
    iframe.addEventListener('load', () => {
      setTimeout(() => this._setEmbedVolume(vol), 600);
    });
    this.embedWrap.appendChild(iframe);
    this.embedWrap.classList.remove('hidden');
  }

  _clearEmbed() {
    if (!this.embedWrap) return;
    this.embedWrap.replaceChildren();
    this.embedWrap.classList.add('hidden');
  }

  close() {
    this.placeExpanded = false;
    this.lightboxOpen = false;
    this.isPaused = false;
    this.lightbox?.classList.add('hidden');
    this.stage?.classList.remove('is-paused');
    this.pausedPill?.classList.add('hidden');
    this.pauseIndicator?.classList.add('hidden');
    this.overlay.classList.add('hidden');
    this.music.stop();
    this._clearEmbed();
    if (this.rafId) cancelAnimationFrame(this.rafId);
  }

  next() {
    if (this.currentIdx < this.slides.length - 1) {
      this._goToSlide(this.currentIdx + 1);
    } else {
      this.close();
    }
  }

  prev() {
    if (this.currentIdx > 0) {
      this._goToSlide(this.currentIdx - 1);
    }
  }

  _goToSlide(idx) {
    this._collapseAllPlaces();
    this.currentIdx = idx;
    this.slideStart = performance.now();
    this.elapsedBeforePause = 0;

    this.slides.forEach((s, i) => {
      s.classList.toggle('active', i === idx);
    });

    const fills = this.progressRow.querySelectorAll('.recap-prog-fill');
    fills.forEach((f, i) => {
      f.style.width = i < idx ? '100%' : '0%';
    });
  }

  _startTicker() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    const tick = (now) => {
      if (this.overlay.classList.contains('hidden')) return;
      if (!this._isTimerFrozen()) {
        const elapsed = now - this.slideStart;
        const pct = Math.min(100, (elapsed / SLIDE_DURATION_MS) * 100);
        const fills = this.progressRow.querySelectorAll('.recap-prog-fill');
        if (fills[this.currentIdx]) {
          fills[this.currentIdx].style.width = `${pct}%`;
        }
        if (elapsed >= SLIDE_DURATION_MS && this.currentIdx < this.slides.length - 1) {
          this._goToSlide(this.currentIdx + 1);
        }
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _renderProgressBars() {
    this.progressRow.replaceChildren();
    this.slides.forEach(() => {
      const seg = el('div', 'recap-prog-seg');
      seg.appendChild(el('div', 'recap-prog-fill'));
      this.progressRow.appendChild(seg);
    });
  }

  _renderSlides(r) {
    this.slidesWrap.replaceChildren();
    const slides = [];

    // Slide 1: Intro with Theme Cover Photo
    const s1 = el('div', 'recap-slide slide-theme-intro');
    s1.appendChild(el('div', 'slide-kicker', `RETROSPECTIVA ${r.year}`));
    s1.appendChild(el('h2', 'slide-big-title', r.title));
    s1.appendChild(
      el(
        'p',
        'slide-desc',
        `Separamos ${r.totalPhotos} momentos da sua galeria para reviver onde vocês estiveram, as melhores fotos e a trilha sonora desse capítulo.`
      )
    );
    const coverPhoto = r.themePhoto || r.bestPhotos?.[0] || r.photos?.[0];
    if (coverPhoto?.dataUrl) {
      const frame = el('div', 'intro-cover-frame recap-zoomable');
      frame.title = 'Clique para ampliar';
      const img = document.createElement('img');
      img.src = coverPhoto.dataUrl;
      img.alt = coverPhoto.location || 'Capa do Recap';
      applySmartPhotoFit(img, coverPhoto, frame);
      frame.appendChild(img);
      frame.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openPhotoLightbox(coverPhoto, r.photos);
      });
      s1.appendChild(frame);
    }
    slides.push(s1);

    // Chronological endpoints (computed with fallback for previously saved Recaps)
    const chronological = [...(r.photos || [])].sort(
      (a, b) => (a.timestamp || 0) - (b.timestamp || 0)
    );
    const firstPhoto = r.firstPhoto || chronological[0] || null;
    const lastPhoto =
      r.lastPhoto || (chronological.length > 1 ? chronological[chronological.length - 1] : null);

    // Slide 1b: First Photo of the Year
    if (firstPhoto?.dataUrl) {
      const sFirst = el('div', 'recap-slide slide-theme-first');
      sFirst.appendChild(el('div', 'slide-kicker', 'PRIMEIRA FOTO DO ANO'));
      sFirst.appendChild(el('h2', 'slide-big-title', formatMilestoneDate(firstPhoto.timestamp)));
      sFirst.appendChild(
        el(
          'p',
          'slide-desc',
          `Onde tudo começou em ${r.year}. O primeiro registro guardado nessa retrospectiva.`
        )
      );

      const frame = el('div', 'milestone-photo-frame recap-zoomable');
      frame.title = 'Clique para ampliar';
      const img = document.createElement('img');
      img.src = firstPhoto.dataUrl;
      img.alt = firstPhoto.location || 'Primeira foto do ano';
      applySmartPhotoFit(img, firstPhoto, frame);
      frame.appendChild(img);

      const capParts = [];
      if (firstPhoto.location && firstPhoto.location !== 'Local não informado') {
        capParts.push(firstPhoto.location);
      }
      if (firstPhoto.timestamp) {
        const d = new Date(firstPhoto.timestamp);
        if (!Number.isNaN(d.getTime())) capParts.push(d.toLocaleDateString('pt-BR'));
      }
      if (capParts.length) {
        frame.appendChild(el('div', 'milestone-photo-caption', capParts.join(' • ')));
      }

      frame.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openPhotoLightbox(firstPhoto, chronological);
      });
      sFirst.appendChild(frame);
      slides.push(sFirst);
    }

    // Slide 2: Numbers
    const s2 = el('div', 'recap-slide slide-theme-numbers');
    s2.appendChild(el('div', 'slide-kicker', 'SEU ANO EM NÚMEROS'));
    s2.appendChild(el('h2', 'slide-big-title', `${r.topMonth} foi o mês mais intenso`));
    const grid = el('div', 'stat-cards-grid');
    const addStat = (val, lbl) => {
      const box = el('div', 'stat-box');
      box.appendChild(el('strong', '', val));
      box.appendChild(el('span', '', lbl));
      grid.appendChild(box);
    };
    addStat(String(r.totalPhotos), 'Fotos no Recap');
    addStat(String(r.topMonthCount), `Registros em ${r.topMonth}`);
    addStat(String(r.topLocations.length || 1), 'Locais diferentes');
    addStat(String(r.year), 'Ano celebrado');
    s2.appendChild(grid);
    slides.push(s2);

    // Slide 3: Places (inline expandable accordion blocks showing photos for each event/location)
    const s3 = el('div', 'recap-slide slide-theme-places');
    s3.appendChild(el('div', 'slide-kicker', 'ONDE VOCÊS ESTIVERAM'));
    s3.appendChild(el('h2', 'slide-big-title', 'Os cenários das suas memórias'));
    s3.appendChild(el('p', 'slide-hint', 'Toque em um local ou evento para abrir as fotos.'));
    const placesList = el('div', 'places-list');
    const locationsToRender = r.topLocations.length
      ? r.topLocations
      : [{ name: 'Momentos Especiais', count: r.totalPhotos, isFallback: true }];

    locationsToRender.forEach((loc) => {
      const locKey = loc.name.trim().toLowerCase();
      const matchedPhotos = loc.isFallback
        ? r.photos || []
        : (r.photos || []).filter(
            (p) => (p.location || 'Local não informado').trim().toLowerCase() === locKey
          );
      const photosToShow = matchedPhotos.length ? matchedPhotos : r.photos || [];

      const accordion = el('div', 'place-accordion');

      const row = el('button', 'place-row place-row-interactive');
      row.type = 'button';
      row.setAttribute('aria-expanded', 'false');
      row.appendChild(el('span', 'place-name', loc.name));

      const right = el('span', 'place-row-right');
      right.appendChild(el('span', 'place-count', `${loc.count} foto${loc.count > 1 ? 's' : ''}`));
      right.appendChild(el('span', 'place-arrow', '›'));
      row.appendChild(right);

      const body = el('div', 'place-accordion-body');
      const inner = el('div', 'place-accordion-inner');
      const photosGrid = el(
        'div',
        `place-inline-grid${photosToShow.length === 1 ? ' single-item' : ''}`
      );

      photosToShow.forEach((p) => {
        const tile = el('div', 'place-photo-tile recap-zoomable');
        tile.title = 'Clique para ampliar';
        const img = document.createElement('img');
        img.src = p.dataUrl;
        img.alt = p.location || loc.name;
        applySmartPhotoFit(img, p, tile);
        tile.appendChild(img);

        if (p.timestamp) {
          const d = new Date(p.timestamp);
          if (!Number.isNaN(d.getTime())) {
            tile.appendChild(
              el(
                'span',
                'place-photo-date',
                d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })
              )
            );
          }
        }

        tile.addEventListener('click', (e) => {
          e.stopPropagation();
          this.openPhotoLightbox(p, photosToShow);
        });
        photosGrid.appendChild(tile);
      });

      inner.appendChild(photosGrid);
      body.appendChild(inner);
      accordion.appendChild(row);
      accordion.appendChild(body);

      row.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = !accordion.classList.contains('is-open');

        placesList.querySelectorAll('.place-accordion.is-open').forEach((other) => {
          other.classList.remove('is-open');
          other.querySelector('.place-row')?.setAttribute('aria-expanded', 'false');
        });

        if (willOpen) {
          accordion.classList.add('is-open');
          row.setAttribute('aria-expanded', 'true');
          s3.classList.add('has-expanded-place');
          this._setPlaceExpanded(true);
          setTimeout(() => {
            accordion.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }, 120);
        } else {
          s3.classList.remove('has-expanded-place');
          this._setPlaceExpanded(false);
        }
      });

      placesList.appendChild(accordion);
    });
    s3.appendChild(placesList);
    slides.push(s3);

    // Slide 4: Color Palette
    const s4 = el('div', 'recap-slide slide-theme-palette');
    s4.appendChild(el('div', 'slide-kicker', 'IDENTIDADE VISUAL'));
    s4.appendChild(el('h2', 'slide-big-title', 'As cores do seu ano'));
    s4.appendChild(el('p', 'slide-desc', 'Tons predominantes extraídos diretamente das suas fotos.'));
    const swatches = el('div', 'palette-swatches');
    r.topPalette.forEach((hex) => {
      const sw = el('div', 'swatch', hex.toUpperCase());
      sw.style.backgroundColor = hex;
      swatches.appendChild(sw);
    });
    s4.appendChild(swatches);
    slides.push(s4);

    // Slide 5: Best Photos
    const s5 = el('div', 'recap-slide slide-theme-photos');
    s5.appendChild(el('div', 'slide-kicker', 'MELHORES MOMENTOS'));
    s5.appendChild(el('h2', 'slide-big-title', 'As fotos que definiram o ano'));
    const collage = el(
      'div',
      `best-photos-collage${r.bestPhotos.length === 1 ? ' single-photo' : ''}`
    );
    r.bestPhotos.forEach((p) => {
      const card = el('div', 'best-photo-card recap-zoomable');
      card.title = 'Clique para ampliar';
      const img = document.createElement('img');
      img.src = p.dataUrl;
      img.alt = p.location || 'Foto destaque';
      applySmartPhotoFit(img, p, card);
      card.appendChild(img);
      card.appendChild(el('div', 'best-photo-caption', p.location));
      card.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openPhotoLightbox(p, r.bestPhotos);
      });
      collage.appendChild(card);
    });
    s5.appendChild(collage);
    slides.push(s5);

    // Slide 5b: Photo Gallery (all photos showcase)
    if (r.photos && r.photos.length > 0) {
      const sGal = el('div', 'recap-slide slide-theme-gallery');
      sGal.appendChild(el('div', 'slide-kicker', 'GALERIA DE MEMÓRIAS'));
      sGal.appendChild(el('h2', 'slide-big-title', 'Momentos que ficaram'));
      const galGrid = el('div', 'gallery-grid');
      r.photos.slice(0, 9).forEach((p) => {
        const tile = el('div', 'gallery-tile recap-zoomable');
        tile.title = 'Clique para ampliar';
        const img = document.createElement('img');
        img.src = p.dataUrl;
        img.alt = p.location || 'Foto da galeria';
        applySmartPhotoFit(img, p);
        tile.appendChild(img);
        tile.addEventListener('click', (e) => {
          e.stopPropagation();
          this.openPhotoLightbox(p, r.photos);
        });
        galGrid.appendChild(tile);
      });
      sGal.appendChild(galGrid);
      slides.push(sGal);
    }

    // Slide 5c: Last Photo of the Year
    if (lastPhoto?.dataUrl) {
      const sLast = el('div', 'recap-slide slide-theme-last');
      sLast.appendChild(el('div', 'slide-kicker', 'ÚLTIMA FOTO DO ANO'));
      sLast.appendChild(el('h2', 'slide-big-title', formatMilestoneDate(lastPhoto.timestamp)));

      const diffDays =
        firstPhoto?.timestamp && lastPhoto?.timestamp
          ? Math.round(Math.abs(lastPhoto.timestamp - firstPhoto.timestamp) / (1000 * 60 * 60 * 24))
          : 0;
      const lastDesc =
        diffDays >= 2
          ? `${diffDays} dias depois da primeira foto — o registro mais recente desse capítulo.`
          : diffDays === 1
            ? '1 dia depois da primeira foto — o registro mais recente desse capítulo.'
            : 'O registro mais recente para fechar essa retrospectiva.';
      sLast.appendChild(el('p', 'slide-desc', lastDesc));

      const frame = el('div', 'milestone-photo-frame recap-zoomable');
      frame.title = 'Clique para ampliar';
      const img = document.createElement('img');
      img.src = lastPhoto.dataUrl;
      img.alt = lastPhoto.location || 'Última foto do ano';
      applySmartPhotoFit(img, lastPhoto, frame);
      frame.appendChild(img);

      const capParts = [];
      if (lastPhoto.location && lastPhoto.location !== 'Local não informado') {
        capParts.push(lastPhoto.location);
      }
      if (lastPhoto.timestamp) {
        const d = new Date(lastPhoto.timestamp);
        if (!Number.isNaN(d.getTime())) capParts.push(d.toLocaleDateString('pt-BR'));
      }
      if (capParts.length) {
        frame.appendChild(el('div', 'milestone-photo-caption', capParts.join(' • ')));
      }

      frame.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openPhotoLightbox(lastPhoto, chronological);
      });
      sLast.appendChild(frame);
      slides.push(sLast);
    }

    // Slide 6: Soundtrack
    const s6 = el('div', 'recap-slide slide-theme-music');
    s6.appendChild(el('div', 'slide-kicker', 'MÚSICAS RECOMENDADAS'));
    s6.appendChild(el('h2', 'slide-big-title', r.vibeLabel));
    s6.appendChild(el('p', 'slide-desc', r.vibeDescription));
    const trackList = el('div', 'track-list');
    let activePreviewBtn = null;
    r.tracks.forEach((t) => {
      const tc = el('div', 'track-card');
      const left = el('div');
      left.appendChild(el('strong', '', t.title));
      left.appendChild(el('small', '', `${t.artist} • ${t.mood}`));
      tc.appendChild(left);

      const right = el('div', 'track-card-actions');
      const prevBtn = el('button', 'track-preview-btn', 'Ouvir');
      prevBtn.type = 'button';
      prevBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (activePreviewBtn === prevBtn) {
          this.music.stop();
          prevBtn.textContent = 'Ouvir';
          prevBtn.classList.remove('playing');
          activePreviewBtn = null;
          return;
        }
        if (activePreviewBtn) {
          activePreviewBtn.textContent = 'Ouvir';
          activePreviewBtn.classList.remove('playing');
        }
        this._clearEmbed();
        prevBtn.textContent = '...';
        const ok = await this.music.playQuery(t.query || `${t.title} ${t.artist}`);
        if (ok) {
          prevBtn.textContent = 'Parar';
          prevBtn.classList.add('playing');
          activePreviewBtn = prevBtn;
        } else {
          prevBtn.textContent = 'Ouvir';
          activePreviewBtn = null;
        }
      });
      right.appendChild(prevBtn);

      const q = encodeURIComponent(`${t.title} ${t.artist}`);
      const link = el('a', '', 'Spotify');
      link.href = `https://open.spotify.com/search/${q}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      right.appendChild(link);

      tc.appendChild(right);
      trackList.appendChild(tc);
    });
    s6.appendChild(trackList);
    slides.push(s6);

    // Slide 7: Final Summary & Export
    const s7 = el('div', 'recap-slide slide-theme-summary');
    s7.appendChild(el('div', 'slide-kicker', 'SEU CARD PRONTO'));
    s7.appendChild(el('h2', 'slide-big-title', 'Guarde ou compartilhe'));

    if (r.closingMessage) {
      const quote = el('blockquote', 'closing-quote-card', `"${r.closingMessage}"`);
      s7.appendChild(quote);
    }

    const box = el('div', 'summary-card-preview');
    box.appendChild(el('strong', '', `${r.title} (${r.year})`));
    box.appendChild(
      el(
        'p',
        'muted small',
        `${r.totalPhotos} fotos • Mês top: ${r.topMonth} • Local: ${
          r.topLocations[0]?.name || 'Vários'
        }`
      )
    );
    box.appendChild(el('p', 'small', `Estilo: ${r.vibeLabel}`));
    s7.appendChild(box);

    const actionsWrap = el('div', 'summary-actions');

    const dlBtn = el('button', 'btn btn-primary btn-full', 'Baixar Card do Recap (PNG)');
    dlBtn.type = 'button';
    dlBtn.addEventListener('click', () => downloadSummaryCard(r));
    actionsWrap.appendChild(dlBtn);

    if (this.onShare && r.ownerEmail !== 'demo' && (r.id || r.shareToken)) {
      const shareBtn = el('button', 'btn btn-glass btn-full', 'Compartilhar Recap');
      shareBtn.type = 'button';
      shareBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onShare(r);
      });
      actionsWrap.appendChild(shareBtn);
    }

    s7.appendChild(actionsWrap);
    slides.push(s7);

    slides.forEach((s) => this.slidesWrap.appendChild(s));
    this.slides = slides;
  }
}
