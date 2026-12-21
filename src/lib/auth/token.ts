/**
 * Cryptographic session token signing/verification and safe cookie JSON decoding.
 * Uses pure Web Crypto (`crypto.subtle`) so it is compatible with both
 * Next.js Edge Runtime (`src/middleware.ts`) and Node.js server routes.
 */

export const TIUS_AUTH_COOKIE = 'tius_auth';
export const TIUS_SESSION_COOKIE = 'tius_session';
export const TIUS_SIM_USER_COOKIE = 'tius_simulated_user';
export const TIUS_SIM_ROLE_COOKIE = 'simulated_role';
export const TIUS_SIM_USER_ID_COOKIE = 'simulated_user_id';

export const AUTH_COOKIE_MAX_AGE = 604800; // 7 days in seconds

export const AUTH_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax' as const,
  path: '/',
  maxAge: AUTH_COOKIE_MAX_AGE,
  secure: process.env.NODE_ENV === 'production',
};

export interface VerifiedAuthTokenPayload {
  uid: string;
  exp: number;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Safe parse-first JSON cookie decoder:
 * 1. Attempt `JSON.parse(raw)` directly first (if already decoded or unencoded).
 * 2. If parse fails and `raw` contains `%`, run one `decodeURIComponent(raw)` and parse.
 * 3. If parse still fails and decoded string still looks percent-encoded
 *    (`/^%[0-9a-fA-F]{2}|%22|%7B/i`), run at most one second `decodeURIComponent`
 *    (supporting legacy double-encoded `%257B...` cookies) and parse.
 * 4. Never runs `decodeURIComponent` on an already-parsed JSON string, preventing
 *    corruption of `%20` inside URL fields such as `avatarUrl`.
 */
export function decodeSessionCookieJson(raw?: string | null): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'string') return null;

  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 1. Parse-first
  try {
    const parsed = JSON.parse(trimmed);
    if (isPlainObject(parsed)) return parsed;
  } catch {
    // Fall through to URL decoding
  }

  // 2. Single decodeURIComponent pass
  if (!trimmed.includes('%')) return null;

  let decodedOnce: string;
  try {
    decodedOnce = decodeURIComponent(trimmed);
  } catch {
    return null;
  }

  try {
    const parsed = JSON.parse(decodedOnce);
    if (isPlainObject(parsed)) return parsed;
  } catch {
    // Fall through to check for double-encoding
  }

  // 3. At most one second decodeURIComponent pass ONLY if still percent-encoded
  if (/^%[0-9a-fA-F]{2}|%22|%7B/i.test(decodedOnce)) {
    try {
      const decodedTwice = decodeURIComponent(decodedOnce);
      const parsed = JSON.parse(decodedTwice);
      if (isPlainObject(parsed)) return parsed;
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Constant-time string comparison (UTF-8 byte-level, no early exit on mismatch).
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const bytesA = textEncoder.encode(a);
  const bytesB = textEncoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i++) {
    const byteA = i < bytesA.length ? bytesA[i] : 0;
    const byteB = i < bytesB.length ? bytesB[i] : 0;
    diff |= byteA ^ byteB;
  }
  return diff === 0;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64u: string): Uint8Array | null {
  if (!b64u || !/^[A-Za-z0-9_-]+$/.test(b64u)) return null;
  const padLength = (4 - (b64u.length % 4)) % 4;
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLength);
  try {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function getSigningSecretOrNull(): string | null {
  const secret = process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  return secret.length > 0 ? secret : null;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
}

/**
 * Signs an auth token for `uid` with HMAC-SHA256.
 * Fails closed (throws) if neither `SESSION_SECRET` nor `SUPABASE_SERVICE_ROLE_KEY` is configured.
 */
export async function signAuthToken(uid: string, ttlSeconds = AUTH_COOKIE_MAX_AGE): Promise<string> {
  if (!uid || typeof uid !== 'string' || !uid.trim()) {
    throw new Error('Cannot sign auth token: uid is required');
  }
  const secret = getSigningSecretOrNull();
  if (!secret) {
    throw new Error('Cannot sign auth token: SESSION_SECRET or SUPABASE_SERVICE_ROLE_KEY is not configured');
  }

  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payloadBytes = textEncoder.encode(JSON.stringify({ uid: uid.trim(), exp }));
  const payloadB64 = toBase64Url(payloadBytes);

  const key = await importHmacKey(secret);
  const sigBuffer = await crypto.subtle.sign('HMAC', key, textEncoder.encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuffer));

  return `${payloadB64}.${sigB64}`;
}

/**
 * Verifies an HMAC-SHA256 signed `tius_auth` token in constant time and checks expiration.
 * Fails closed (returns `null`) if secret is missing, signature mismatches, payload is malformed, or token is expired.
 */
export async function verifyAuthToken(token?: string | null): Promise<VerifiedAuthTokenPayload | null> {
  if (!token || typeof token !== 'string') return null;

  const secret = getSigningSecretOrNull();
  if (!secret) return null;

  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;

  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const providedSig = fromBase64Url(sigB64);
  if (!providedSig || providedSig.length !== 32) return null;

  try {
    const key = await importHmacKey(secret);
    const expectedSigBuffer = await crypto.subtle.sign('HMAC', key, textEncoder.encode(payloadB64));
    const expectedSig = new Uint8Array(expectedSigBuffer);

    if (expectedSig.length !== providedSig.length) return null;
    let diff = 0;
    for (let i = 0; i < expectedSig.length; i++) {
      diff |= expectedSig[i] ^ providedSig[i];
    }
    if (diff !== 0) return null;

    const payloadBytes = fromBase64Url(payloadB64);
    if (!payloadBytes) return null;

    const parsed = JSON.parse(textDecoder.decode(payloadBytes));
    if (!isPlainObject(parsed)) return null;

    const uid = typeof parsed.uid === 'string' ? parsed.uid.trim() : '';
    const exp = typeof parsed.exp === 'number' ? parsed.exp : NaN;
    if (!uid || !Number.isFinite(exp)) return null;

    const nowSec = Math.floor(Date.now() / 1000);
    if (exp <= nowSec) return null;

    return { uid, exp };
  } catch {
    return null;
  }
}
