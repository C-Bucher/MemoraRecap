/**
 * Security utilities: PBKDF2-SHA256 password hashing, constant-time verification,
 * brute-force rate limiting, magic-byte file validation, and text sanitization.
 */

const PBKDF2_ITERATIONS = 120000;
const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 60 * 1000; // 1 minute lockout
const RATE_LIMIT_KEY = 'memora_auth_ratelimit_v1';

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function hashPassword(password, existingSaltHex = null) {
  const encoder = new TextEncoder();
  const salt = existingSaltHex
    ? hexToBytes(existingSaltHex)
    : crypto.getRandomValues(new Uint8Array(16));

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return {
    saltHex: bytesToHex(salt),
    hashHex: bytesToHex(new Uint8Array(derivedBits)),
  };
}

export async function verifyPassword(password, saltHex, expectedHashHex) {
  const { hashHex } = await hashPassword(password, saltHex);
  return timingSafeEqual(hashHex, expectedHashHex);
}

export function generateSessionToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return bytesToHex(bytes);
}

export function sanitizeText(input, maxLen = 80) {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export function evaluatePasswordStrength(password) {
  if (!password) {
    return { score: 0, pct: 0, label: 'Use letras maiúsculas, minúsculas, números e símbolos.', color: '#64748b' };
  }
  let score = 0;
  if (password.length >= 8) score++;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++;
  if (/\d/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;

  const levels = [
    { pct: 20, label: 'Muito fraca — mínimo 8 caracteres.', color: '#ff5964' },
    { pct: 40, label: 'Fraca — adicione números e maiúsculas.', color: '#fb923c' },
    { pct: 65, label: 'Razoável — adicione um símbolo (!@#).', color: '#facc15' },
    { pct: 85, label: 'Boa senha!', color: '#34d399' },
    { pct: 100, label: 'Senha forte e segura!', color: '#06d6a0' },
  ];
  return { score, ...levels[score] };
}

function loadRateLimits() {
  try {
    return JSON.parse(localStorage.getItem(RATE_LIMIT_KEY) || '{}');
  } catch {
    return {};
  }
}

function saveRateLimits(data) {
  localStorage.setItem(RATE_LIMIT_KEY, JSON.stringify(data));
}

export function checkLoginRateLimit(identifier) {
  const key = identifier.toLowerCase();
  const data = loadRateLimits();
  const entry = data[key];
  if (!entry) return { blocked: false, remainingMs: 0 };

  const now = Date.now();
  if (entry.lockedUntil && now < entry.lockedUntil) {
    return { blocked: true, remainingMs: entry.lockedUntil - now };
  }
  return { blocked: false, remainingMs: 0 };
}

export function recordFailedLogin(identifier) {
  const key = identifier.toLowerCase();
  const data = loadRateLimits();
  const now = Date.now();
  const entry = data[key] || { attempts: 0, lockedUntil: 0 };

  if (entry.lockedUntil && now >= entry.lockedUntil) {
    entry.attempts = 0;
    entry.lockedUntil = 0;
  }

  entry.attempts += 1;
  if (entry.attempts >= MAX_LOGIN_ATTEMPTS) {
    entry.lockedUntil = now + LOCKOUT_DURATION_MS;
  }
  data[key] = entry;
  saveRateLimits(data);
  return entry;
}

export function clearFailedLogins(identifier) {
  const key = identifier.toLowerCase();
  const data = loadRateLimits();
  delete data[key];
  saveRateLimits(data);
}

/**
 * Validates image file by size and real magic bytes (JPEG, PNG, WebP).
 */
export async function validateImageFile(file) {
  if (!file || !(file instanceof File)) {
    return { valid: false, reason: 'Arquivo inválido.' };
  }
  if (file.size === 0 || file.size > MAX_FILE_SIZE_BYTES) {
    return { valid: false, reason: `"${file.name}" excede o limite de 15 MB.` };
  }

  const headerBuf = await file.slice(0, 12).arrayBuffer();
  const bytes = new Uint8Array(headerBuf);

  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng =
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47;
  const isWebp =
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50;

  if (!isJpeg && !isPng && !isWebp) {
    return {
      valid: false,
      reason: `"${file.name}" não é uma imagem JPG, PNG ou WebP válida.`,
    };
  }

  return { valid: true, mime: isJpeg ? 'image/jpeg' : isPng ? 'image/png' : 'image/webp' };
}
