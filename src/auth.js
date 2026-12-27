/**
 * KV-Dumper — Secret comparison helpers
 *
 * Secrets are only ever accepted via request headers, never via the
 * URL query string (URLs end up in logs and browser history).
 * Comparison hashes both sides first, so it is constant-time with
 * respect to the secret content and length.
 */

const encoder = new TextEncoder();

async function sha256(value) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(String(value))));
}

/** Constant-time string equality (via fixed-length SHA-256 digests). */
export async function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const [da, db] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < da.length; i++) diff |= da[i] ^ db[i];
  return diff === 0;
}

/**
 * Extract the caller-supplied secret from headers only:
 * `x-webhook-secret: <secret>` or `Authorization: Bearer <secret>`.
 */
export function headerSecret(request) {
  const direct = request.headers.get('x-webhook-secret');
  if (direct) return direct;
  const auth = request.headers.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(auth);
  return match ? match[1] : null;
}
