/**
 * Room tokens: opaque, server-signed room identifiers.
 *
 * A token looks like `<id>.<sig>`:
 * - `id` is 16 bytes derived from the room's IP group with HMAC, so it
 *   reveals nothing about the IP behind it and can't be computed without the
 *   secret.
 * - `sig` is an HMAC over `id`, so the server can tell a token it issued
 *   from one somebody made up, without keeping any state.
 *
 * Only someone who connected from a network (or was sent its link) holds that
 * network's token, so knowing or guessing a public IP no longer gets you into
 * its room.
 */

const ID_BYTES = 16;
const SIG_BYTES = 16;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/;

const encoder = new TextEncoder();
const keyCache = new Map<string, Promise<CryptoKey>>();

function getKey(secret: string): Promise<CryptoKey> {
  let key = keyCache.get(secret);
  if (!key) {
    key = crypto.subtle.importKey(
      'raw',
      encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    keyCache.set(secret, key);
  }
  return key;
}

async function hmac(secret: string, message: string, bytes: number): Promise<Uint8Array> {
  const sig = await crypto.subtle.sign('HMAC', await getKey(secret), encoder.encode(message));
  return new Uint8Array(sig, 0, bytes);
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function sign(secret: string, id: string): Promise<string> {
  return toBase64Url(await hmac(secret, `room-sig\0${id}`, SIG_BYTES));
}

/** The token for the room shared by everyone behind the given IP group. */
export async function ipRoomToken(secret: string, ipGroup: string): Promise<string> {
  const id = toBase64Url(await hmac(secret, `room-id\0ip:${ipGroup}`, ID_BYTES));
  return `${id}.${await sign(secret, id)}`;
}

/**
 * Checks a token from a client. Returns the room's id (the stable name to
 * route it by) if this server issued the token, or null otherwise.
 */
export async function verifyRoomToken(secret: string, token: string): Promise<string | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const [id, sig] = token.split('.');
  return timingSafeEqual(sig, await sign(secret, id)) ? id : null;
}

/** The room id inside a token this server issued (call verifyRoomToken first for untrusted input). */
export function roomIdOf(token: string): string {
  return token.split('.')[0];
}
