/** Auth + signing primitives on Web Crypto only (Node 26 + CF Workers). */

const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64urlEncode(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function hexEncode(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time byte compare: returns false on length mismatch. */
function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(salt), iterations },
    key,
    256,
  );
  return new Uint8Array(bits);
}

async function hmacBytes(secret: string, payload: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(payload)));
}

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 32;

type NodeCryptoMod = typeof import("node:crypto");

let nodeCryptoMod: NodeCryptoMod | null | undefined;

/** Node's crypto when running under Node; null on Workers (dynamic import keeps Workers working). */
async function getNodeCrypto(): Promise<NodeCryptoMod | null> {
  if (nodeCryptoMod !== undefined) return nodeCryptoMod;
  try {
    nodeCryptoMod = await import("node:crypto");
  } catch {
    nodeCryptoMod = null;
  }
  return nodeCryptoMod;
}

function scryptDerive(
  mod: NodeCryptoMod,
  password: string,
  salt: Uint8Array,
  keylen: number,
  opts: { N: number; r: number; p: number },
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    mod.scrypt(password, salt, keylen, opts, (err, derived) => {
      if (err) reject(err);
      else resolve(new Uint8Array(derived));
    });
  });
}

/**
 * Hash a password. Prefers `scrypt$N$r$p$salt$hash` via node:crypto,
 * falls back to WebCrypto PBKDF2 (`pbkdf2-sha256$...`) on Workers.
 */
export async function hashPassword(password: string, salt?: string): Promise<string> {
  const nc = await getNodeCrypto();
  if (nc) {
    const saltBytes = salt !== undefined ? enc.encode(salt) : crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    const hash = await scryptDerive(nc, password, saltBytes, SCRYPT_KEYLEN, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
    });
    return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${b64urlEncode(saltBytes)}$${b64urlEncode(hash)}`;
  }
  const saltBytes = salt !== undefined ? enc.encode(salt) : crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await pbkdf2(password, saltBytes, PBKDF2_ITERATIONS);
  return `pbkdf2-sha256$${PBKDF2_ITERATIONS}$${b64urlEncode(saltBytes)}$${b64urlEncode(hash)}`;
}

/** Verify a password against a stored scrypt or PBKDF2 hash. Returns false on malformed input. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  const [p0] = parts;
  if (p0 === "scrypt") {
    const [, sN, sR, sP, sSalt, sHash] = parts;
    if (!sN || !sR || !sP || !sSalt || !sHash) return false;
    if (parts.length !== 6) return false;
    const N = Number(sN);
    const r = Number(sR);
    const p = Number(sP);
    if (![N, r, p].every((n) => Number.isInteger(n) && n > 0)) return false;
    const nc = await getNodeCrypto();
    if (!nc) return false;
    let salt: Uint8Array;
    let expected: Uint8Array;
    try {
      salt = b64urlDecode(sSalt);
      expected = b64urlDecode(sHash);
    } catch {
      return false;
    }
    const actual = await scryptDerive(nc, password, salt, expected.length, { N, r, p });
    if (actual.length !== expected.length) return false;
    return nc.timingSafeEqual(actual, expected);
  }
  const [, p1, p2, p3] = parts;
  if (!p1 || !p2 || !p3) return false;
  if (parts.length !== 4 || p0 !== "pbkdf2-sha256") return false;
  const iterations = Number(p1);
  if (!Number.isInteger(iterations) || iterations <= 0) return false;
  let salt: Uint8Array;
  let expected: Uint8Array;
  try {
    salt = b64urlDecode(p2);
    expected = b64urlDecode(p3);
  } catch {
    return false;
  }
  const actual = await pbkdf2(password, salt, iterations);
  return constantTimeEqual(actual, expected);
}

/** HMAC-SHA256 of payload, lowercase hex. */
export async function signHmac(secret: string, payload: string): Promise<string> {
  return hexEncode(await hmacBytes(secret, payload));
}

/** Constant-time HMAC verification. */
export async function verifyHmac(secret: string, payload: string, sig: string): Promise<boolean> {
  const expected = await signHmac(secret, payload);
  return constantTimeEqual(enc.encode(expected), enc.encode(sig));
}

function nowSecDefault(nowSec?: number): number {
  return nowSec ?? Math.floor(Date.now() / 1000);
}

/** Sign an m3u8 URL with an expiry. Returns `{ exp, sig }`. */
export async function signM3u8Url(
  secret: string,
  url: string,
  ttlSec = 300,
  nowSec?: number,
): Promise<{ exp: number; sig: string }> {
  const exp = nowSecDefault(nowSec) + ttlSec;
  const sig = hexEncode(await hmacBytes(secret, `${url}\n${exp}`));
  return { exp, sig };
}

/** Verify an m3u8 signature and its expiry. */
export async function verifyM3u8Signature(
  secret: string,
  url: string,
  exp: number,
  sig: string,
  nowSec?: number,
): Promise<boolean> {
  if (!Number.isFinite(exp) || exp <= nowSecDefault(nowSec)) return false;
  const expected = hexEncode(await hmacBytes(secret, `${url}\n${exp}`));
  return constantTimeEqual(enc.encode(expected), enc.encode(sig));
}

export interface SessionPayload {
  uid: string;
  role: string;
  exp: number;
}

/** Create an HMAC-signed session token (`body.sig`, base64url). */
export async function createSessionToken(secret: string, payload: SessionPayload): Promise<string> {
  const body = b64urlEncode(enc.encode(JSON.stringify(payload)));
  return `${body}.${b64urlEncode(await hmacBytes(secret, body))}`;
}

/** Verify a session token. Returns the payload, or null when invalid/expired. */
export async function verifySessionToken(
  secret: string,
  token: string,
  nowSec?: number,
): Promise<SessionPayload | null> {
  const parts = token.split(".");
  const [p0, p1] = parts;
  if (!p0 || !p1) return null;
  if (parts.length !== 2) return null;
  let sig: Uint8Array;
  try {
    sig = b64urlDecode(p1);
  } catch {
    return null;
  }
  if (!constantTimeEqual(await hmacBytes(secret, p0), sig)) return null;
  let payload: SessionPayload;
  try {
    payload = JSON.parse(dec.decode(b64urlDecode(p0))) as SessionPayload;
  } catch {
    return null;
  }
  if (typeof payload.uid !== "string" || typeof payload.exp !== "number") return null;
  if (payload.exp <= nowSecDefault(nowSec)) return null;
  return payload;
}

/** Bounded in-memory per-key token bucket. Oldest key evicted when full. */
export class TokenBucketLimiter {
  private buckets = new Map<string, { tokens: number; last: number }>();

  constructor(
    private maxKeys = 1000,
    private capacity = 10,
    private refillPerSec = 1,
  ) {}

  allow(key: string, nowMs: number = Date.now()): boolean {
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxKeys) {
        const oldest = this.buckets.keys().next();
        if (!oldest.done) this.buckets.delete(oldest.value);
      }
      b = { tokens: this.capacity, last: nowMs };
      this.buckets.set(key, b);
    }
    const elapsed = Math.max(0, nowMs - b.last) / 1000;
    b.tokens = Math.min(this.capacity, b.tokens + elapsed * this.refillPerSec);
    b.last = nowMs;
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }
}
