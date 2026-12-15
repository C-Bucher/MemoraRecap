/**
 * Pure JS photo metadata parser (JPEG/PNG/WebP EXIF, XMP, and filename dates + GPS),
 * offline city/region reverse geocoder, smart face/subject focal-point detector,
 * and Canvas image quality & palette analyzer.
 */

const KNOWN_PLACES = [
  { name: 'São Paulo, SP', lat: -23.5505, lon: -46.6333 },
  { name: 'Rio de Janeiro, RJ', lat: -22.9068, lon: -43.1729 },
  { name: 'Belo Horizonte, MG', lat: -19.9167, lon: -43.9345 },
  { name: 'Brasília, DF', lat: -15.7975, lon: -47.8919 },
  { name: 'Salvador, BA', lat: -12.9714, lon: -38.5014 },
  { name: 'Praia do Forte, BA', lat: -12.5762, lon: -38.0044 },
  { name: 'Fortaleza, CE', lat: -3.7319, lon: -38.5267 },
  { name: 'Jericoacoara, CE', lat: -2.7966, lon: -40.5141 },
  { name: 'Recife, PE', lat: -8.0476, lon: -34.877 },
  { name: 'Porto de Galinhas, PE', lat: -8.5082, lon: -35.0028 },
  { name: 'Fernando de Noronha, PE', lat: -3.8549, lon: -32.4237 },
  { name: 'Curitiba, PR', lat: -25.4284, lon: -49.2733 },
  { name: 'Foz do Iguaçu, PR', lat: -25.5163, lon: -54.5854 },
  { name: 'Florianópolis, SC', lat: -27.5954, lon: -48.548 },
  { name: 'Balneário Camboriú, SC', lat: -26.9906, lon: -48.6352 },
  { name: 'Porto Alegre, RS', lat: -30.0346, lon: -51.2177 },
  { name: 'Gramado, RS', lat: -29.3746, lon: -50.8764 },
  { name: 'Campinas, SP', lat: -22.9099, lon: -47.0626 },
  { name: 'Campos do Jordão, SP', lat: -22.739, lon: -45.5913 },
  { name: 'Santos / Litoral, SP', lat: -23.9608, lon: -46.3336 },
  { name: 'Ubatuba, SP', lat: -23.4339, lon: -45.0838 },
  { name: 'Ilhabela, SP', lat: -23.7781, lon: -45.3581 },
  { name: 'Búzios, RJ', lat: -22.7469, lon: -41.8817 },
  { name: 'Paraty, RJ', lat: -23.2178, lon: -44.7131 },
  { name: 'Arraial do Cabo, RJ', lat: -22.9661, lon: -42.0278 },
  { name: 'Ouro Preto, MG', lat: -20.3856, lon: -43.5036 },
  { name: 'Manaus, AM', lat: -3.119, lon: -60.0217 },
  { name: 'Goiânia, GO', lat: -16.6869, lon: -49.2648 },
  { name: 'Vitória, ES', lat: -20.3155, lon: -40.3128 },
  { name: 'Maceió, AL', lat: -9.6658, lon: -35.7353 },
  { name: 'Natal, RN', lat: -5.7945, lon: -35.211 },
  { name: 'João Pessoa, PB', lat: -7.1195, lon: -34.845 },
  { name: 'Buenos Aires, AR', lat: -34.6037, lon: -58.3816 },
  { name: 'Santiago, CL', lat: -33.4489, lon: -70.6693 },
  { name: 'Bariloche, AR', lat: -41.1335, lon: -71.3103 },
  { name: 'Lisboa, PT', lat: 38.7223, lon: -9.1393 },
  { name: 'Porto, PT', lat: 41.1579, lon: -8.6291 },
  { name: 'Paris, FR', lat: 48.8566, lon: 2.3522 },
  { name: 'Londres, UK', lat: 51.5072, lon: -0.1276 },
  { name: 'Roma, IT', lat: 41.9028, lon: 12.4964 },
  { name: 'Madri, ES', lat: 40.4168, lon: -3.7038 },
  { name: 'Nova York, US', lat: 40.7128, lon: -74.006 },
  { name: 'Orlando, US', lat: 28.5383, lon: -81.3792 },
  { name: 'Miami, US', lat: 25.7617, lon: -80.1918 },
  { name: 'Tóquio, JP', lat: 35.6762, lon: 139.6503 },
];

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function resolveLocationName(lat, lon) {
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  let best = null;
  let bestDist = Infinity;
  for (const place of KNOWN_PLACES) {
    const dist = haversineKm(lat, lon, place.lat, place.lon);
    if (dist < bestDist) {
      bestDist = dist;
      best = place;
    }
  }
  if (best && bestDist <= 85) {
    return best.name;
  }
  return `${lat.toFixed(2)}°, ${lon.toFixed(2)}°`;
}

const geoClientCache = new Map();

export async function reverseGeocodeOnline(lat, lon) {
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  if (geoClientCache.has(key)) return geoClientCache.get(key);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const res = await fetch(
      `/api/reverse-geocode?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      if (data?.location) {
        geoClientCache.set(key, data.location);
        return data.location;
      }
    }
  } catch {
    // Offline or timeout: fall back to local database
  }

  return resolveLocationName(lat, lon);
}

function getAscii(view, offset, length) {
  let out = '';
  for (let i = 0; i < length; i++) {
    if (offset + i >= view.byteLength) break;
    const c = view.getUint8(offset + i);
    if (c === 0) break;
    out += String.fromCharCode(c);
  }
  return out;
}

function readRational(view, offset, littleEndian) {
  if (offset + 8 > view.byteLength) return 0;
  const num = view.getUint32(offset, littleEndian);
  const den = view.getUint32(offset + 4, littleEndian);
  return den ? num / den : 0;
}

function readTagString(view, tiffStart, entryOffset, littleEndian) {
  const count = view.getUint32(entryOffset + 4, littleEndian);
  const valOffset =
    count > 4 ? tiffStart + view.getUint32(entryOffset + 8, littleEndian) : entryOffset + 8;
  return getAscii(view, valOffset, count);
}

function parseIFD(view, tiffStart, ifdOffset, littleEndian) {
  const tags = {};
  if (ifdOffset < 0 || ifdOffset + 2 > view.byteLength) return tags;
  const entries = view.getUint16(ifdOffset, littleEndian);
  for (let i = 0; i < entries; i++) {
    const entryOffset = ifdOffset + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) break;
    const tag = view.getUint16(entryOffset, littleEndian);
    const type = view.getUint16(entryOffset + 2, littleEndian);
    const count = view.getUint32(entryOffset + 4, littleEndian);
    tags[tag] = { tag, type, count, entryOffset };
  }
  return tags;
}

function makeValidatedDate(year, month, day, hour = 12, minute = 0, second = 0) {
  const maxYear = new Date().getFullYear() + 1;
  if (year < 1995 || year > maxYear || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const d = new Date(year, month - 1, day, hour, minute, second);
  if (Number.isNaN(d.getTime())) return null;
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return null;
  }
  return d;
}

function parseExifDate(str) {
  if (!str) return null;
  const m = str.match(/^(\d{4})[:\-](\d{2})[:\-](\d{2})(?:[T\s]+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  return makeValidatedDate(
    Number(m[1]),
    Number(m[2]),
    Number(m[3]),
    m[4] ? Number(m[4]) : 12,
    m[5] ? Number(m[5]) : 0,
    m[6] ? Number(m[6]) : 0
  );
}

function parseTiffExif(view, tiffStart, result) {
  if (tiffStart < 0 || tiffStart + 8 > view.byteLength) return;
  const byteOrder = view.getUint16(tiffStart, false);
  if (byteOrder !== 0x4949 && byteOrder !== 0x4d4d) return;
  const littleEndian = byteOrder === 0x4949;
  const firstIfdOffset = tiffStart + view.getUint32(tiffStart + 4, littleEndian);
  const ifd0 = parseIFD(view, tiffStart, firstIfdOffset, littleEndian);

  let fallbackDate = null;
  if (ifd0[0x0132]) {
    const dt = readTagString(view, tiffStart, ifd0[0x0132].entryOffset, littleEndian);
    fallbackDate = parseExifDate(dt);
  }

  if (ifd0[0x8769]) {
    const exifIfdOffset = tiffStart + view.getUint32(ifd0[0x8769].entryOffset + 8, littleEndian);
    const exifIfd = parseIFD(view, tiffStart, exifIfdOffset, littleEndian);
    // Prefer DateTimeOriginal (0x9003), then DateTimeDigitized (0x9004)
    const origTag = exifIfd[0x9003] || exifIfd[0x9004];
    if (origTag) {
      const dtOrig = readTagString(view, tiffStart, origTag.entryOffset, littleEndian);
      const parsed = parseExifDate(dtOrig);
      if (parsed) {
        result.dateTaken = parsed;
        result.dateSource = 'exif';
      }
    }
  }

  if (!result.dateTaken && fallbackDate) {
    result.dateTaken = fallbackDate;
    result.dateSource = 'exif';
  }

  if (ifd0[0x8825]) {
    const gpsOffset = tiffStart + view.getUint32(ifd0[0x8825].entryOffset + 8, littleEndian);
    const gps = parseIFD(view, tiffStart, gpsOffset, littleEndian);
    if (gps[0x0001] && gps[0x0002] && gps[0x0003] && gps[0x0004]) {
      const latRef = readTagString(view, tiffStart, gps[0x0001].entryOffset, littleEndian);
      const lonRef = readTagString(view, tiffStart, gps[0x0003].entryOffset, littleEndian);

      const latPtr = tiffStart + view.getUint32(gps[0x0002].entryOffset + 8, littleEndian);
      const lonPtr = tiffStart + view.getUint32(gps[0x0004].entryOffset + 8, littleEndian);

      const latD = readRational(view, latPtr, littleEndian);
      const latM = readRational(view, latPtr + 8, littleEndian);
      const latS = readRational(view, latPtr + 16, littleEndian);

      const lonD = readRational(view, lonPtr, littleEndian);
      const lonM = readRational(view, lonPtr + 8, littleEndian);
      const lonS = readRational(view, lonPtr + 16, littleEndian);

      let lat = latD + latM / 60 + latS / 3600;
      let lon = lonD + lonM / 60 + lonS / 3600;
      if (latRef.startsWith('S')) lat = -lat;
      if (lonRef.startsWith('W')) lon = -lon;

      if (!Number.isNaN(lat) && !Number.isNaN(lon) && (lat !== 0 || lon !== 0)) {
        result.lat = lat;
        result.lon = lon;
        result.locationName = resolveLocationName(lat, lon);
      }
    }
  }
}

function extractXmpDate(buffer) {
  try {
    const scanLen = Math.min(buffer.byteLength, 256 * 1024);
    const text = new TextDecoder('latin1').decode(new Uint8Array(buffer, 0, scanLen));
    const patterns = [
      /exif:DateTimeOriginal\s*=\s*["'](\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?)?)/i,
      /<exif:DateTimeOriginal>\s*(\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?)?)/i,
      /photoshop:DateCreated\s*=\s*["'](\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?)?)/i,
      /<photoshop:DateCreated>\s*(\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?)?)/i,
      /xmp:CreateDate\s*=\s*["'](\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?)?)/i,
      /<xmp:CreateDate>\s*(\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?)?)/i,
    ];
    for (const re of patterns) {
      const m = text.match(re);
      if (m) {
        const d = parseExifDate(m[1]);
        if (d) return d;
      }
    }
  } catch {
    // Ignore decode errors
  }
  return null;
}

/**
 * Extracts real capture date from common phone, WhatsApp, Telegram, and camera filenames:
 * e.g. "WhatsApp Image 2026-06-14 at 18.22.10.jpeg", "IMG-20260614-WA0012.jpg",
 * "IMG_20260614_153022.jpg", "PXL_20260614_123456.jpg", "photo_2026-06-14_12-30-00.jpg"
 */
export function parseDateFromFilename(filename) {
  if (!filename || typeof filename !== 'string') return null;

  // 1. YYYY-MM-DD or YYYY_MM_DD or YYYY.MM.DD
  let m = filename.match(/(?:^|[^\d])(20\d{2}|19\d{2})[-_.](\d{2})[-_.](\d{2})(?:[^\d]|$)/);
  if (m) {
    const d = makeValidatedDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (d) return d;
  }

  // 2. Compact YYYYMMDD (WhatsApp IMG-20260614-WA0001, Android IMG_20260614_123456, etc.)
  m = filename.match(/(?:^|[^\d])(20\d{2}|19\d{2})(\d{2})(\d{2})(?:[^\d]|$)/);
  if (m) {
    const d = makeValidatedDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (d) return d;
  }

  // 3. Brazilian DD-MM-YYYY or DD_MM_YYYY
  m = filename.match(/(?:^|[^\d])(\d{2})[-_.](\d{2})[-_.](20\d{2}|19\d{2})(?:[^\d]|$)/);
  if (m) {
    const d = makeValidatedDate(Number(m[3]), Number(m[2]), Number(m[1]));
    if (d) return d;
  }

  return null;
}

export async function extractExifMetadata(file) {
  const result = {
    dateTaken: null,
    dateSource: null,
    lat: null,
    lon: null,
    locationName: null,
  };

  try {
    const buffer = await file.slice(0, 512 * 1024).arrayBuffer();
    const view = new DataView(buffer);
    if (view.byteLength < 12) return result;

    // 1. JPEG (FF D8)
    if (view.getUint16(0, false) === 0xffd8) {
      let offset = 2;
      while (offset + 4 < view.byteLength) {
        const marker = view.getUint16(offset, false);
        offset += 2;
        if (marker === 0xffda || marker === 0xffd9) break; // Start of scan / EOI
        if ((marker & 0xff00) !== 0xff00) break;

        const size = view.getUint16(offset, false);
        if (size < 2) break;

        if (marker === 0xffe1 && getAscii(view, offset + 2, 4) === 'Exif') {
          parseTiffExif(view, offset + 8, result);
          if (result.dateTaken && result.locationName) break;
        }
        offset += size;
      }
    }
    // 2. PNG (89 50 4E 47)
    else if (view.getUint32(0, false) === 0x89504e47) {
      let offset = 8;
      while (offset + 12 <= view.byteLength) {
        const length = view.getUint32(offset, false);
        const type = getAscii(view, offset + 4, 4);
        if (type === 'eXIf' && offset + 8 + length <= view.byteLength) {
          parseTiffExif(view, offset + 8, result);
          break;
        }
        if (type === 'IEND') break;
        offset += 12 + length;
      }
    }
    // 3. WebP (RIFF .... WEBP)
    else if (getAscii(view, 0, 4) === 'RIFF' && getAscii(view, 8, 4) === 'WEBP') {
      let offset = 12;
      while (offset + 8 <= view.byteLength) {
        const fourcc = getAscii(view, offset, 4);
        const size = view.getUint32(offset + 4, true);
        if (fourcc === 'EXIF') {
          const start = offset + 8;
          const tiffStart = getAscii(view, start, 4) === 'Exif' ? start + 6 : start;
          parseTiffExif(view, tiffStart, result);
          break;
        }
        offset += 8 + size + (size % 2);
      }
    }

    // 4. Fallback to XMP metadata inside header if EXIF date was absent
    if (!result.dateTaken) {
      const xmpDate = extractXmpDate(buffer);
      if (xmpDate) {
        result.dateTaken = xmpDate;
        result.dateSource = 'xmp';
      }
    }
  } catch {
    // Graceful fallback if metadata is malformed or absent
  }

  // 5. Fallback to capture date embedded in filename (WhatsApp, Android, Telegram, etc.)
  if (!result.dateTaken) {
    const nameDate = parseDateFromFilename(file.name);
    if (nameDate) {
      result.dateTaken = nameDate;
      result.dateSource = 'filename';
    }
  }

  // 6. Upgrade GPS coordinates to real city/neighborhood via OpenStreetMap (Nominatim)
  if (typeof result.lat === 'number' && typeof result.lon === 'number') {
    const preciseName = await reverseGeocodeOnline(result.lat, result.lon);
    if (preciseName) {
      result.locationName = preciseName;
    }
  }

  return result;
}

function rgbToHex(r, g, b) {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
  );
}

/**
 * Automatically detects the optimal framing focal point (focalX, focalY in 0..100%)
 * so portraits and people's faces are never cut off inside cropped containers.
 */
async function detectSmartFocalPoint(img, sampleData, sw, sh) {
  const isPortrait = img.height > img.width * 1.05;

  // 1. Native FaceDetector API (when available in Chromium browsers)
  if (typeof window !== 'undefined' && 'FaceDetector' in window) {
    try {
      const detector = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 5 });
      const faces = await detector.detect(img);
      if (faces && faces.length > 0) {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const f of faces) {
          const b = f.boundingBox;
          minX = Math.min(minX, b.x);
          maxX = Math.max(maxX, b.x + b.width);
          minY = Math.min(minY, b.y);
          maxY = Math.max(maxY, b.y + b.height);
        }
        const cx = ((minX + maxX) / 2 / img.width) * 100;
        // Bias toward top of detected face box so foreheads/hair keep comfortable headroom
        const topFacePct = (minY / img.height) * 100;
        const midFacePct = ((minY + (maxY - minY) * 0.35) / img.height) * 100;
        const fy = Math.max(0, Math.min(75, Math.min(midFacePct, topFacePct + 6)));
        return {
          focalX: Math.round(Math.max(15, Math.min(85, cx))),
          focalY: Math.round(fy),
        };
      }
    } catch {
      // Fall through to deterministic pixel analyzer
    }
  }

  // 2. Sliding-window face-cluster & saliency detector (avoids beige walls/curtains)
  const gridW = 16;
  const gridH = 16;
  const cellW = sw / gridW;
  const cellH = sh / gridH;
  const cellSkin = new Float32Array(gridW * gridH);
  const cellEdge = new Float32Array(gridW * gridH);
  const cellDark = new Float32Array(gridW * gridH);
  const rowSkinCount = new Uint16Array(sh);
  const rowEdgeSum = new Float32Array(sh);
  const skinMask = new Uint8Array(sw * sh);

  let salWeightSum = 0;
  let salXSum = 0;
  let salYSum = 0;

  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const idx = (y * sw + x) * 4;
      const r = sampleData[idx];
      const g = sampleData[idx + 1];
      const b = sampleData[idx + 2];

      const Y = 0.299 * r + 0.587 * g + 0.114 * b;
      const Cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const Cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

      // Human skin-tone check (supports warm/amber indoor lighting while rejecting neutral/gray walls)
      const isSkin =
        Y > 42 &&
        Y < 232 &&
        r > g &&
        g > b &&
        r - b >= 18 &&
        r - g >= 10 &&
        Cb >= 55 &&
        Cb <= 128 &&
        Cr >= 134 &&
        Cr <= 188;

      let edge = 0;
      if (x + 1 < sw && y + 1 < sh) {
        const rightIdx = idx + 4;
        const downIdx = idx + sw * 4;
        const dx =
          Math.abs(r - sampleData[rightIdx]) +
          Math.abs(g - sampleData[rightIdx + 1]) +
          Math.abs(b - sampleData[rightIdx + 2]);
        const dy =
          Math.abs(r - sampleData[downIdx]) +
          Math.abs(g - sampleData[downIdx + 1]) +
          Math.abs(b - sampleData[downIdx + 2]);
        // Require 2D texture (both horizontal & vertical contrast) to ignore vertical curtain folds
        const minGrad = Math.min(dx, dy);
        edge = (dx + dy) / 6 + minGrad / 6;
      }

      if (isSkin) {
        skinMask[y * sw + x] = 1;
        rowSkinCount[y]++;
      }
      rowEdgeSum[y] += edge;

      const gx = Math.min(gridW - 1, Math.floor(x / cellW));
      const gy = Math.min(gridH - 1, Math.floor(y / cellH));
      const gi = gy * gridW + gx;
      cellEdge[gi] += edge;
      if (Y < 85) cellDark[gi] += 1;

      if (edge > 14) {
        const yPrior = y >= sh * 0.12 && y <= sh * 0.72 ? 1.25 : 0.75;
        const w = edge * yPrior;
        salWeightSum += w;
        salXSum += x * w;
        salYSum += y * w;
      }
    }
  }

  // Populate cellSkin while rejecting uniform full-width background rows (walls/curtains/sand)
  for (let y = 0; y < sh; y++) {
    const rowSkinRatio = rowSkinCount[y] / sw;
    const avgRowEdge = rowEdgeSum[y] / sw;
    const isUniformBackdropRow = rowSkinRatio > 0.58 && avgRowEdge < 14;
    if (isUniformBackdropRow) continue;

    for (let x = 0; x < sw; x++) {
      if (skinMask[y * sw + x]) {
        const gx = Math.min(gridW - 1, Math.floor(x / cellW));
        const gy = Math.min(gridH - 1, Math.floor(y / cellH));
        cellSkin[gy * gridW + gx] += 1;
      }
    }
  }

  // Find best 3x3 cell face-like window (skin + facial detail + nearby hair/eye dark pixels)
  const pixelsPerCell = cellW * cellH;
  let bestScore = 0;
  let bestCx = gridW / 2;
  let bestCy = gridH * 0.35;

  for (let wy = 0; wy <= gridH - 3; wy++) {
    const centerYNorm = (wy + 1.5) / gridH;
    if (centerYNorm > 0.78) continue;
    for (let wx = 0; wx <= gridW - 3; wx++) {
      const centerXNorm = (wx + 1.5) / gridW;
      let winSkin = 0;
      let winEdge = 0;
      let winDark = 0;

      for (let dy = 0; dy < 3; dy++) {
        for (let dx = 0; dx < 3; dx++) {
          const gi = (wy + dy) * gridW + (wx + dx);
          winSkin += cellSkin[gi];
          winEdge += cellEdge[gi];
          winDark += cellDark[gi];
        }
      }

      // Check dark hair/eyebrow presence in row just above the window too
      let topDark = 0;
      if (wy > 0) {
        for (let dx = 0; dx < 3; dx++) {
          topDark += cellDark[(wy - 1) * gridW + (wx + dx)];
        }
      }

      const skinFrac = winSkin / (9 * pixelsPerCell);
      const avgEdge = winEdge / (9 * pixelsPerCell);
      if (avgEdge < 6) continue; // Reject smooth flat walls/curtains

      const darkFrac = (winDark + topDark * 1.4) / (6 * pixelsPerCell);
      // Require either skin presence OR strong localized dark-hair/eye contrast cluster
      if (skinFrac < 0.06 && darkFrac < 0.22) continue;

      const skinBonus = skinFrac >= 0.06 ? 0.6 + Math.min(1.6, skinFrac * 3.2) : 0.45;
      const darkBonus = 1 + Math.min(1.1, darkFrac * 1.2);
      const xCenterPrior = 1 - Math.abs(centerXNorm - 0.5) * 0.7;
      const yPrior = centerYNorm >= 0.16 && centerYNorm <= 0.62 ? 1.2 : 0.8;
      const score = skinBonus * Math.min(28, avgEdge) * darkBonus * xCenterPrior * yPrior;

      if (score > bestScore) {
        bestScore = score;
        bestCx = wx + 1.5;
        bestCy = wy + 1.5;
      }
    }
  }

  if (bestScore >= 6) {
    const rawX = (bestCx / gridW) * 100;
    const rawY = (bestCy / gridH) * 100;
    return {
      focalX: Math.max(20, Math.min(80, Math.round(rawX))),
      focalY: Math.max(12, Math.min(68, Math.round(rawY))),
    };
  }

  // Fallback for non-portrait / scenic photos
  let focalX = 50;
  let focalY = isPortrait ? 32 : 45;
  if (salWeightSum > 0) {
    focalX = Math.max(20, Math.min(80, Math.round((salXSum / salWeightSum / sw) * 100)));
    const salYPct = (salYSum / salWeightSum / sh) * 100;
    focalY = isPortrait
      ? Math.max(14, Math.min(62, Math.round(salYPct * 0.82)))
      : Math.max(18, Math.min(72, Math.round(salYPct)));
  }

  return { focalX, focalY };
}

export async function detectImageFocalPoint(img) {
  const sw = 64;
  const sh = 64;
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = sw;
  sampleCanvas.height = sh;
  const sCtx = sampleCanvas.getContext('2d');
  sCtx.drawImage(img, 0, 0, sw, sh);
  const { data } = sCtx.getImageData(0, 0, sw, sh);
  return detectSmartFocalPoint(img, data, sw, sh);
}

/**
 * Resizes photo to <= 960px for smooth storage & playback, detects optimal framing
 * focal point, and computes quality score (brightness, saturation, contrast) + palette.
 */
export async function analyzeAndOptimizePhoto(file, defaultLocation = '') {
  const exif = await extractExifMetadata(file);
  const dateObj = exif.dateTaken || new Date(file.lastModified || Date.now());
  const dateSource = exif.dateSource || 'file';

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao carregar imagem.'));
      el.src = objectUrl;
    });

    // 1. Optimized display DataURL
    const maxDim = 960;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.84);

    // 2. Sample 64x64 for color, quality metrics & smart focal-point detection
    const sw = 64;
    const sh = 64;
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = sw;
    sampleCanvas.height = sh;
    const sCtx = sampleCanvas.getContext('2d');
    sCtx.drawImage(img, 0, 0, sw, sh);
    const { data } = sCtx.getImageData(0, 0, sw, sh);

    const { focalX, focalY } = await detectSmartFocalPoint(img, data, sw, sh);

    let totalLum = 0;
    let totalSat = 0;
    let lumSq = 0;
    const buckets = new Map();
    const pixelCount = data.length / 4;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const sat = max === 0 ? 0 : (max - min) / max;

      totalLum += lum;
      lumSq += lum * lum;
      totalSat += sat;

      // Quantize colors into 32-step buckets
      const qr = Math.round(r / 32) * 32;
      const qg = Math.round(g / 32) * 32;
      const qb = Math.round(b / 32) * 32;
      const key = `${qr},${qg},${qb}`;
      buckets.set(key, (buckets.get(key) || 0) + 1);
    }

    const avgLum = totalLum / pixelCount;
    const avgSat = totalSat / pixelCount;
    const contrast = Math.sqrt(Math.max(0, lumSq / pixelCount - avgLum * avgLum));

    // Score prefers well-lit (not pitch black or blown out), vibrant, high-contrast photos
    const lumScore = 1 - Math.min(1, Math.abs(avgLum - 0.52) * 2);
    const satScore = Math.min(1, avgSat * 1.6);
    const contrastScore = Math.min(1, contrast * 3.2);
    const resScore = Math.min(1, (img.width * img.height) / (1280 * 960));

    const qualityScore = Math.round(
      (lumScore * 0.35 + satScore * 0.25 + contrastScore * 0.25 + resScore * 0.15) * 100
    );

    const palette = Array.from(buckets.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([k]) => {
        const [r, g, b] = k.split(',').map(Number);
        return rgbToHex(r, g, b);
      });

    return {
      id: crypto.randomUUID(),
      name: file.name,
      dataUrl,
      width: w,
      height: h,
      focalX,
      focalY,
      timestamp: dateObj.getTime(),
      dateIso: dateObj.toISOString(),
      dateSource,
      monthIndex: dateObj.getMonth(),
      year: dateObj.getFullYear(),
      location: exif.locationName || defaultLocation || 'Local não informado',
      hasGps: Boolean(exif.locationName),
      qualityScore,
      avgSat,
      avgLum,
      palette,
      starred: false,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
