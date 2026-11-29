import crypto from 'node:crypto';
import { promisify } from 'node:util';
import type { Request } from 'express';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export async function hashPassword(pw: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [algo, saltB64, hashB64] = stored.split('$');
  if (algo !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(pw, Buffer.from(saltB64, 'base64'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

/** URL-safe random id, base62. */
export function randomId(len = 12): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.randomBytes(len * 2);
  let out = '';
  for (let i = 0; i < bytes.length && out.length < len; i++) {
    if (bytes[i] < 248) out += chars[bytes[i] % 62]; // 248 = 4*62, avoids modulo bias
  }
  return out.length === len ? out : randomId(len);
}

/** Readable temporary password, e.g. "plum-orbit-7392". */
export function tempPassword(): string {
  const words = ['amber', 'birch', 'cedar', 'delta', 'ember', 'flint', 'grove', 'harbor', 'iris', 'juniper',
    'kelp', 'lumen', 'maple', 'north', 'orbit', 'pebble', 'quartz', 'river', 'slate', 'tidal', 'umber', 'vale', 'willow', 'zephyr'];
  const pick = () => words[crypto.randomInt(words.length)];
  return `${pick()}-${pick()}-${crypto.randomInt(1000, 10000)}`;
}

export function sha256(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

export function parseCookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore bad cookie */ }
  }
  return out;
}

export function str(v: unknown, field: string, { min = 1, max = 200 } = {}): string {
  if (typeof v !== 'string') throw new HttpError(400, `${field} is required`);
  const s = v.trim();
  if (s.length < min) throw new HttpError(400, min > 1 ? `${field} must be at least ${min} characters` : `${field} is required`);
  if (s.length > max) throw new HttpError(400, `${field} is too long`);
  return s;
}

export function validUsername(v: unknown): string {
  const s = str(v, 'Username', { max: 32 });
  if (!/^[a-zA-Z0-9_.-]+$/.test(s)) throw new HttpError(400, 'Username can only use letters, numbers, . _ and -');
  return s;
}

export function validPassword(v: unknown): string {
  if (typeof v !== 'string' || v.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
  if (v.length > 200) throw new HttpError(400, 'Password is too long');
  return v;
}

/** Simple in-memory limiter: max `limit` hits per key per window. */
export function rateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (key: string) => {
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) { hits.set(key, { n: 1, reset: now + windowMs }); return; }
    if (++h.n > limit) throw new HttpError(429, 'Too many attempts. Try again later.');
  };
}
