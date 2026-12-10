// Small helpers: random IDs, PIN hashing, signed staff sessions. Uses Web Crypto only.

const enc = new TextEncoder();

export function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(str) {
  const s = atob(str.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

/** 128-bit random ID, URL-safe (22 chars). Unguessable, so it can act as a secret. */
export function randomId() {
  return b64url(crypto.getRandomValues(new Uint8Array(16)));
}

// No 0/O, 1/I/L: easy to read aloud and write on a paper card.
const SHORT_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

export function randomShortCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let s = "";
  for (const b of bytes) s += SHORT_ALPHABET[b % SHORT_ALPHABET.length];
  return s;
}

export function normaliseShortCode(input) {
  const s = String(input || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (s.length !== 8) return null;
  for (const c of s) if (!SHORT_ALPHABET.includes(c)) return null;
  return s;
}

export function formatShortCode(s) {
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/**
 * PBKDF2-SHA256, 10,000 rounds (about 2 ms). Kept low on purpose: the Workers free plan allows
 * 10 ms of CPU per request. A 6-12 digit PIN can't be made safe by slow hashing alone (there are
 * only a million 6-digit PINs), so the real protection is the login lockout and keeping the
 * database private. Use a longer PIN if you want more margin.
 */
export const PIN_ITERATIONS = 10000;
export async function hashPin(pin, saltB64) {
  const salt = saltB64 ? fromB64url(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PIN_ITERATIONS }, key, 256);
  return { salt: b64url(salt), hash: b64url(new Uint8Array(bits)) };
}

export function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacKey(secretB64) {
  return crypto.subtle.importKey("raw", fromB64url(secretB64), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function hmac(secretB64, message) {
  const key = await hmacKey(secretB64);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message))));
}

/** Staff session token: base64url(payload).signature */
export async function signSession(secretB64, payload) {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  return `${body}.${await hmac(secretB64, body)}`;
}

export async function verifySession(secretB64, token, now) {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  const expected = await hmac(secretB64, body);
  if (!timingSafeEqual(sig, expected)) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (typeof payload.exp !== "number" || payload.exp < now) return null;
    return payload;
  } catch {
    return null;
  }
}
