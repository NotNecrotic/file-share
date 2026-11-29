import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { all, get, run, getSettings, secret, type FileRow, type ShareRow } from './db.js';
import { HttpError, hashPassword, verifyPassword, parseCookies, randomId, rateLimiter } from './util.js';
import { requireUser } from './auth.js';
import { kindOf, loadFile, serveFile, storagePathFor } from './files.js';
import { videoInfo } from './media.js';

const unlockLimit = rateLimiter(20, 15 * 60 * 1000);

function shareJson(s: ShareRow) {
  return {
    slug: s.slug, expiresAt: s.expires_at, hasPassword: !!s.password_hash,
    allowDownload: !!s.allow_download, views: s.view_count, downloads: s.download_count, createdAt: s.created_at,
  };
}

/* ---------- signed-in: manage shares ---------- */
export const sharesRouter = Router();
sharesRouter.use(requireUser);

sharesRouter.get('/files/:id/shares', (req, res) => {
  const f = loadFile(req);
  res.json(all<ShareRow>(`SELECT * FROM shares WHERE file_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC`, f.id, Date.now()).map(shareJson));
});

sharesRouter.post('/files/:id/shares', async (req, res) => {
  if (!getSettings().allowSharing) throw new HttpError(403, 'Share links are turned off');
  const f = loadFile(req);
  const days = Number(req.body?.expiresDays ?? 0);
  if (![0, 1, 7, 30].includes(days)) throw new HttpError(400, 'Invalid expiry');
  const pw = typeof req.body?.password === 'string' && req.body.password !== '' ? req.body.password as string : null;
  if (pw && pw.length > 200) throw new HttpError(400, 'Password is too long');
  const slug = randomId(10);
  run(`INSERT INTO shares (slug, file_id, created_by, password_hash, expires_at, allow_download, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    slug, f.id, req.user!.id, pw ? await hashPassword(pw) : null, days ? Date.now() + days * 864e5 : null,
    req.body?.allowDownload === false ? 0 : 1, Date.now());
  res.json(shareJson(get<ShareRow>(`SELECT * FROM shares WHERE slug = ?`, slug)!));
});

/** All active links the current user created. */
sharesRouter.get('/shares', (req, res) => {
  const rows = all<ShareRow & { name: string; mime: string }>(`
    SELECT s.*, f.name, f.mime FROM shares s JOIN files f ON f.id = s.file_id
    WHERE s.created_by = ? AND (s.expires_at IS NULL OR s.expires_at > ?) ORDER BY s.created_at DESC`, req.user!.id, Date.now());
  res.json(rows.map(s => ({ ...shareJson(s), fileId: s.file_id, name: s.name, kind: kindOf(s.mime) })));
});

sharesRouter.delete('/shares/:slug', (req, res) => {
  const s = get<ShareRow>(`SELECT * FROM shares WHERE slug = ?`, req.params.slug);
  if (!s || (s.created_by !== req.user!.id && req.user!.role !== 'admin')) throw new HttpError(404, 'Link not found');
  run(`DELETE FROM shares WHERE slug = ?`, s.slug);
  res.json({ ok: true });
});

/* ---------- public: open a share link ---------- */
const unlockToken = (s: ShareRow) => crypto.createHmac('sha256', secret).update(`${s.slug}:${s.password_hash}`).digest('base64url');
const cookieName = (slug: string) => `sa_${slug}`;

export function loadShare(req: Request, slug = String(req.params.slug)): { share: ShareRow; file: FileRow; unlocked: boolean } {
  if (!getSettings().allowSharing) throw new HttpError(404, 'This link does not exist or has expired');
  const share = get<ShareRow>(`SELECT * FROM shares WHERE slug = ?`, slug);
  if (!share || (share.expires_at && share.expires_at < Date.now())) throw new HttpError(404, 'This link does not exist or has expired');
  const file = get<FileRow>(`SELECT * FROM files WHERE id = ?`, share.file_id)!;
  const cookie = parseCookies(req)[cookieName(share.slug)];
  const unlocked = !share.password_hash || (!!cookie && cookie === unlockToken(share));
  return { share, file, unlocked };
}

export const publicShareRouter = Router();

publicShareRouter.get('/:slug', (req, res) => {
  const { share, file, unlocked } = loadShare(req);
  if (!unlocked) return res.json({ locked: true });
  run(`UPDATE shares SET view_count = view_count + 1 WHERE slug = ?`, share.slug);
  const by = get<{ username: string }>(`SELECT username FROM users WHERE id = ?`, share.created_by);
  res.json({
    locked: false, name: file.name, size: file.size, mime: file.mime, kind: kindOf(file.mime),
    allowDownload: !!share.allow_download, expiresAt: share.expires_at, sharedBy: by?.username ?? null,
  });
});

publicShareRouter.post('/:slug/unlock', async (req: Request, res: Response) => {
  unlockLimit(`${req.ip}:${req.params.slug}`);
  const { share } = loadShare(req);
  if (!share.password_hash) return res.json({ ok: true });
  if (typeof req.body?.password !== 'string' || !(await verifyPassword(req.body.password, share.password_hash))) {
    throw new HttpError(401, 'Wrong password');
  }
  res.cookie(cookieName(share.slug), unlockToken(share), { httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/', maxAge: 864e5 });
  res.json({ ok: true });
});

publicShareRouter.get('/:slug/raw', (req, res) => {
  const { file, unlocked } = loadShare(req);
  if (!unlocked) throw new HttpError(401, 'Password required');
  serveFile(res, file, false);
});

publicShareRouter.get('/:slug/download', (req, res) => {
  const { share, file, unlocked } = loadShare(req);
  if (!unlocked) throw new HttpError(401, 'Password required');
  if (!share.allow_download) throw new HttpError(403, 'Downloads are turned off for this link');
  // Count once per download, not per Range chunk.
  if (!req.headers.range || /^bytes=0-/.test(req.headers.range)) {
    run(`UPDATE shares SET download_count = download_count + 1 WHERE slug = ?`, share.slug);
  }
  serveFile(res, file, true);
});

/** Video thumbnail (used as the embed preview image). */
publicShareRouter.get('/:slug/thumb.jpg', async (req, res) => {
  const { file, unlocked } = loadShare(req);
  if (!unlocked) throw new HttpError(401, 'Password required');
  if (kindOf(file.mime) !== 'video') throw new HttpError(404, 'No thumbnail');
  const info = await videoInfo(file, storagePathFor(file.id));
  if (!info.thumb) throw new HttpError(404, 'No thumbnail');
  res.sendFile(info.thumb, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' }, dotfiles: 'allow' });
});
