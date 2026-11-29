import crypto from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { get, run, tx, getSettings, type UserRow } from './db.js';
import { config } from './config.js';
import { HttpError, hashPassword, verifyPassword, parseCookies, sha256, validUsername, validPassword, str, rateLimiter } from './util.js';

const SESSION_DAYS = 30;
const COOKIE = 'sid';

declare global {
  namespace Express {
    interface Request { user?: UserRow }
  }
}

export function publicUser(u: UserRow) {
  return {
    id: u.id, username: u.username, displayName: u.display_name, role: u.role,
    mustChangePassword: !!u.must_change_pw,
    avatar: u.avatar_url, decoration: u.decoration_url,
    hasPassword: !!u.password_hash, hasDiscord: !!u.discord_id,
  };
}

function setSessionCookie(req: Request, res: Response, token: string, maxAgeMs: number) {
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/', maxAge: maxAgeMs });
}

export function createSession(req: Request, res: Response, userId: number) {
  const token = crypto.randomBytes(32).toString('base64url');
  const ms = SESSION_DAYS * 864e5;
  run(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)`, sha256(token), userId, Date.now() + ms);
  setSessionCookie(req, res, token, ms);
}

/** Attaches req.user when a valid session cookie is present. */
export function loadUser(req: Request, _res: Response, next: NextFunction) {
  const token = parseCookies(req)[COOKIE];
  if (token) {
    const u = get<UserRow>(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0`, sha256(token), Date.now());
    if (u) req.user = u;
  }
  next();
}

export function requireUser(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) throw new HttpError(401, 'Not signed in');
  if (req.user.must_change_pw) throw new HttpError(403, 'Password change required');
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  requireUser(req, res, () => {
    if (req.user!.role !== 'admin') throw new HttpError(403, 'Admins only');
    next();
  });
}

export function userCount(): number {
  return get<{ n: number }>(`SELECT COUNT(*) AS n FROM users`)!.n;
}

const loginLimit = rateLimiter(10, 15 * 60 * 1000);

export const authRouter = Router();

/** Everything the client needs on load. */
authRouter.get('/state', (req, res) => {
  const s = getSettings();
  res.json({
    needsSetup: userCount() === 0,
    user: req.user ? publicUser(req.user) : null,
    publicUrl: s.publicUrl,
    allowSharing: s.allowSharing,
    defaultExpiryDays: s.defaultExpiryDays,
    maxUploadBytes: s.maxUploadBytes,
    discord: !!(config.discordClientId && config.discordClientSecret),
    unread: req.user ? get<{ n: number }>(`SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0`, req.user.id)!.n : 0,
  });
});

/** First launch: the first account created becomes the admin. */
authRouter.post('/setup', async (req, res) => {
  const username = validUsername(req.body?.username);
  const password = validPassword(req.body?.password);
  const hash = await hashPassword(password);
  const id = tx(() => {
    if (userCount() > 0) throw new HttpError(409, 'Setup is already done');
    return Number(run(
      `INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES (?, ?, ?, 'admin', ?)`,
      username, username, hash, Date.now()).lastInsertRowid);
  });
  createSession(req, res, id);
  res.json({ ok: true });
});

authRouter.post('/auth/login', async (req, res) => {
  loginLimit(req.ip ?? 'unknown');
  const username = str(req.body?.username, 'Username');
  const password = str(req.body?.password, 'Password', { max: 200 });
  const u = get<UserRow>(`SELECT * FROM users WHERE username = ?`, username);
  // Always run a hash so response time doesn't reveal whether the user exists.
  const ok = u ? await verifyPassword(password, u.password_hash) : (await hashPassword(password), false);
  if (!u || !ok) throw new HttpError(401, 'Wrong username or password');
  if (u.disabled) throw new HttpError(403, 'This account is disabled');
  createSession(req, res, u.id);
  res.json({ user: publicUser(u) });
});

authRouter.post('/auth/logout', (req, res) => {
  const token = parseCookies(req)[COOKIE];
  if (token) run(`DELETE FROM sessions WHERE token_hash = ?`, sha256(token));
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
});

authRouter.post('/auth/password', async (req, res) => {
  const u = req.user;
  if (!u) throw new HttpError(401, 'Not signed in');
  const next = validPassword(req.body?.password);
  // Accounts made with Discord have no password yet; they can set one without a current password.
  if (u.password_hash) {
    const current = str(req.body?.current, 'Current password', { max: 200 });
    if (!(await verifyPassword(current, u.password_hash))) throw new HttpError(400, 'Current password is wrong');
  }
  run(`UPDATE users SET password_hash = ?, must_change_pw = 0 WHERE id = ?`, await hashPassword(next), u.id);
  // Sign out other sessions, keep this one.
  const token = parseCookies(req)[COOKIE];
  run(`DELETE FROM sessions WHERE user_id = ? AND token_hash != ?`, u.id, sha256(token ?? ''));
  res.json({ ok: true });
});

/* ---------- invites (public side) ---------- */
interface InviteRow { token: string; role: 'admin' | 'user'; expires_at: number; used_by: number | null }

function validInvite(token: string): InviteRow {
  const inv = get<InviteRow>(`SELECT * FROM invites WHERE token = ?`, token);
  if (!inv || inv.used_by !== null || inv.expires_at < Date.now()) throw new HttpError(404, 'This invite link is invalid or has expired');
  return inv;
}

authRouter.get('/invites/:token', (req, res) => {
  validInvite(req.params.token);
  res.json({ ok: true });
});

authRouter.post('/invites/:token/accept', async (req, res) => {
  const username = validUsername(req.body?.username);
  const password = validPassword(req.body?.password);
  const displayName = typeof req.body?.displayName === 'string' && req.body.displayName.trim() ? str(req.body.displayName, 'Name', { max: 80 }) : username;
  const hash = await hashPassword(password);
  const quota = getSettings().defaultQuotaBytes || null;
  const id = tx(() => {
    const inv = validInvite(req.params.token);
    if (get(`SELECT 1 FROM users WHERE username = ?`, username)) throw new HttpError(409, 'That username is taken');
    const id = Number(run(
      `INSERT INTO users (username, display_name, password_hash, role, quota_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      username, displayName, hash, inv.role, quota, Date.now()).lastInsertRowid);
    run(`UPDATE invites SET used_by = ?, used_at = ? WHERE token = ?`, id, Date.now(), inv.token);
    return id;
  });
  createSession(req, res, id);
  res.json({ ok: true });
});
