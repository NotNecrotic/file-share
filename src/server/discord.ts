// Sign in with Discord (OAuth2, "identify" scope only).
//
// Only people who already have access can use it: an existing account that linked Discord,
// someone holding a valid invite link, or the very first user during setup.
// Each Discord sign-in refreshes the user's avatar and avatar decoration.
import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { config } from './config.js';
import { get, run, tx, getSettings, secret, type UserRow } from './db.js';
import { HttpError, parseCookies } from './util.js';
import { createSession, userCount } from './auth.js';

export const discordEnabled = () => !!(config.discordClientId && config.discordClientSecret);

const API = 'https://discord.com/api/v10';
const STATE_COOKIE = 'discord_oauth';

type Mode = 'login' | 'link' | 'invite' | 'setup';
interface OAuthState { nonce: string; mode: Mode; invite?: string; exp: number }

function baseUrl(req: Request) {
  return getSettings().publicUrl || `${req.protocol}://${req.get('host')}`;
}
const redirectUri = (req: Request) => `${baseUrl(req)}/api/auth/discord/callback`;

const sign = (data: string) => crypto.createHmac('sha256', secret).update(data).digest('base64url');

function writeState(req: Request, res: Response, s: OAuthState) {
  const data = Buffer.from(JSON.stringify(s)).toString('base64url');
  res.cookie(STATE_COOKIE, `${data}.${sign(data)}`, { httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/api/auth/discord', maxAge: 10 * 60_000 });
}

function readState(req: Request): OAuthState | null {
  const raw = parseCookies(req)[STATE_COOKIE];
  if (!raw) return null;
  const [data, sig] = raw.split('.');
  if (!data || !sig || sig.length !== sign(data).length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sign(data)))) return null;
  const s = JSON.parse(Buffer.from(data, 'base64url').toString()) as OAuthState;
  return s.exp > Date.now() ? s : null;
}

interface DiscordUser {
  id: string; username: string; global_name: string | null; avatar: string | null;
  avatar_decoration_data?: { asset: string } | null;
}

function avatarUrl(u: DiscordUser): string | null {
  if (!u.avatar) return null;
  const ext = u.avatar.startsWith('a_') ? 'gif' : 'png';
  return `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.${ext}?size=256`;
}
function decorationUrl(u: DiscordUser): string | null {
  const asset = u.avatar_decoration_data?.asset;
  // passthrough=true keeps animated decorations animated.
  return asset ? `https://cdn.discordapp.com/avatar-decoration-presets/${asset}.png?size=240&passthrough=true` : null;
}

async function fetchDiscordUser(req: Request, code: string): Promise<DiscordUser> {
  const tokenRes = await fetch(`${API}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.discordClientId, client_secret: config.discordClientSecret,
      grant_type: 'authorization_code', code, redirect_uri: redirectUri(req),
    }),
  });
  if (!tokenRes.ok) throw new HttpError(400, 'Discord sign-in failed. Try again.');
  const { access_token } = await tokenRes.json() as { access_token: string };
  const meRes = await fetch(`${API}/users/@me`, { headers: { Authorization: `Bearer ${access_token}` } });
  if (!meRes.ok) throw new HttpError(400, 'Could not read your Discord profile');
  return await meRes.json() as DiscordUser;
}

/** A free local username based on the Discord one. */
function pickUsername(base: string): string {
  const clean = base.toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 28) || 'user';
  let name = clean;
  for (let i = 2; get(`SELECT 1 FROM users WHERE username = ?`, name); i++) name = `${clean}${i}`;
  return name;
}

function saveDiscord(userId: number, d: DiscordUser) {
  run(`UPDATE users SET discord_id = ?, avatar_url = ?, decoration_url = ? WHERE id = ?`, d.id, avatarUrl(d), decorationUrl(d), userId);
}

function createUser(d: DiscordUser, role: 'admin' | 'user'): number {
  const quota = role === 'admin' ? null : getSettings().defaultQuotaBytes || null;
  const id = Number(run(`INSERT INTO users (username, display_name, password_hash, role, quota_bytes, created_at) VALUES (?, ?, '', ?, ?, ?)`,
    pickUsername(d.username), (d.global_name || d.username).slice(0, 40), role, quota, Date.now()).lastInsertRowid);
  saveDiscord(id, d);
  return id;
}

export const discordRouter = Router();

/** Starts the Discord flow. ?mode=login|link|invite|setup, &invite=<token> for invite mode. */
discordRouter.get('/auth/discord', (req, res) => {
  if (!discordEnabled()) throw new HttpError(404, 'Discord sign-in is not set up');
  const mode = (['login', 'link', 'invite', 'setup'] as Mode[]).find(m => m === req.query.mode) ?? 'login';
  if (mode === 'link' && !req.user) throw new HttpError(401, 'Sign in first');
  const state: OAuthState = { nonce: crypto.randomBytes(16).toString('base64url'), mode, exp: Date.now() + 10 * 60_000 };
  if (mode === 'invite') state.invite = String(req.query.invite ?? '');
  writeState(req, res, state);
  const url = new URL('https://discord.com/oauth2/authorize');
  url.search = new URLSearchParams({
    client_id: config.discordClientId, response_type: 'code', scope: 'identify',
    redirect_uri: redirectUri(req), state: state.nonce, prompt: 'none',
  }).toString();
  res.redirect(url.toString());
});

discordRouter.get('/auth/discord/callback', async (req, res) => {
  const back = (path: string, error?: string) => res.redirect(error ? `${path}?error=${encodeURIComponent(error)}` : path);
  const state = readState(req);
  res.clearCookie(STATE_COOKIE, { path: '/api/auth/discord' });
  if (!state || state.nonce !== req.query.state) return back('/', 'Discord sign-in expired. Try again.');
  if (typeof req.query.code !== 'string') return back('/', 'Discord sign-in was cancelled');

  let d: DiscordUser;
  try { d = await fetchDiscordUser(req, req.query.code); } catch (e) { return back('/', e instanceof Error ? e.message : 'Discord sign-in failed'); }
  const linked = get<UserRow>(`SELECT * FROM users WHERE discord_id = ?`, d.id);

  if (state.mode === 'link') {
    if (!req.user) return back('/', 'Sign in first');
    if (linked && linked.id !== req.user.id) return back('/', 'That Discord account is already linked to another user');
    saveDiscord(req.user.id, d);
    return back('/?linked=1');
  }

  if (linked) {
    if (linked.disabled) return back('/', 'This account is disabled');
    saveDiscord(linked.id, d); // refresh avatar and decoration
    createSession(req, res, linked.id);
    return back('/');
  }

  try {
    if (state.mode === 'setup') {
      const id = tx(() => {
        if (userCount() > 0) throw new HttpError(409, 'Setup is already done');
        return createUser(d, 'admin');
      });
      createSession(req, res, id);
      return back('/');
    }
    if (state.mode === 'invite' && state.invite) {
      const token = state.invite;
      const id = tx(() => {
        const inv = get<{ role: 'admin' | 'user'; expires_at: number; used_by: number | null }>(`SELECT * FROM invites WHERE token = ?`, token);
        if (!inv || inv.used_by !== null || inv.expires_at < Date.now()) throw new HttpError(404, 'This invite link is invalid or has expired');
        const id = createUser(d, inv.role);
        run(`UPDATE invites SET used_by = ?, used_at = ? WHERE token = ?`, id, Date.now(), token);
        return id;
      });
      createSession(req, res, id);
      return back('/');
    }
  } catch (e) {
    return back(state.mode === 'invite' ? `/invite/${state.invite}` : '/', e instanceof Error ? e.message : 'Sign-in failed');
  }
  back('/', "That Discord account isn't linked to anyone here. Sign in and link it from Settings, or ask for an invite.");
});

/** Removes the Discord link. Needs a password, or you'd be locked out. */
discordRouter.post('/auth/discord/unlink', (req, res) => {
  if (!req.user) throw new HttpError(401, 'Not signed in');
  if (!req.user.password_hash) throw new HttpError(400, 'Set a password first, or you could not sign in any more');
  run(`UPDATE users SET discord_id = NULL, avatar_url = NULL, decoration_url = NULL WHERE id = ?`, req.user.id);
  res.json({ ok: true });
});
