import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Router, type Request, type Response } from 'express';
import mime from 'mime-types';
import { config } from './config.js';
import { all, get, run, getSettings, type FileRow, type UserRow } from './db.js';
import { HttpError, randomId, str } from './util.js';
import { requireUser } from './auth.js';
import { thumbPath, videoInfo } from './media.js';

export type Kind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'other';

const TEXT_TYPES = new Set([
  'application/json', 'application/xml', 'application/javascript', 'application/x-sh',
  'application/toml', 'application/yaml', 'application/x-yaml', 'application/sql', 'application/x-httpd-php',
]);

export function kindOf(type: string): Kind {
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('video/')) return 'video';
  if (type.startsWith('audio/')) return 'audio';
  if (type === 'application/pdf') return 'pdf';
  if ((type.startsWith('text/') && type !== 'text/html') || TEXT_TYPES.has(type)) return 'text';
  return 'other';
}

export function storagePathFor(id: string): string {
  return path.join(config.storagePath, id.slice(0, 2), id);
}

/**
 * Sends a stored file. Supports Range requests (video seeking).
 * Previewable types are sent inline inside a CSP sandbox so uploaded content can't run scripts
 * on this origin; everything else is forced to download.
 */
export function serveFile(res: Response, f: FileRow, download: boolean) {
  const kind = kindOf(f.mime);
  const inline = !download && kind !== 'other';
  const type = kind === 'text' ? 'text/plain; charset=utf-8' : f.mime;
  const headers: Record<string, string> = {
    'Content-Type': inline ? type : 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-cache',
  };
  // Chrome's PDF viewer refuses to render inside a sandboxed document.
  if (kind !== 'pdf') headers['Content-Security-Policy'] = "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'";
  res.sendFile(storagePathFor(f.id), { headers, dotfiles: 'allow', cacheControl: false, lastModified: false });
}

export function deleteStoredFile(id: string) {
  fs.rm(storagePathFor(id), { force: true }, () => {});
  fs.rm(thumbPath(storagePathFor(id)), { force: true }, () => {});
}

function canAccess(u: UserRow, f: FileRow): boolean {
  return f.owner_id === u.id || (u.role === 'admin' && getSettings().adminSeesAll);
}

function loadFile(req: Request): FileRow {
  const f = get<FileRow>(`SELECT * FROM files WHERE id = ?`, String(req.params.id));
  if (!f || !canAccess(req.user!, f)) throw new HttpError(404, 'File not found');
  return f;
}

export function usedBytes(userId: number): number {
  return get<{ n: number }>(`SELECT COALESCE(SUM(size), 0) AS n FROM files WHERE owner_id = ?`, userId)!.n;
}

export const filesRouter = Router();
filesRouter.use(requireUser);

filesRouter.get('/', (req, res) => {
  const u = req.user!;
  const seeAll = u.role === 'admin' && getSettings().adminSeesAll;
  const rows = all<FileRow & { owner: string; shares: number }>(`
    SELECT f.*, u.username AS owner,
      (SELECT COUNT(*) FROM shares s WHERE s.file_id = f.id AND (s.expires_at IS NULL OR s.expires_at > ?)) AS shares
    FROM files f JOIN users u ON u.id = f.owner_id
    ${seeAll ? '' : 'WHERE f.owner_id = ?'}
    ORDER BY f.created_at DESC`, ...(seeAll ? [Date.now()] : [Date.now(), u.id]));
  res.json(rows.map(f => ({
    id: f.id, name: f.name, size: f.size, mime: f.mime, kind: kindOf(f.mime),
    createdAt: f.created_at, owner: f.owner, mine: f.owner_id === u.id, shared: f.shares > 0,
  })));
});

/** Upload: raw request body is the file. Name comes from ?name=. */
filesRouter.post('/', async (req, res) => {
  const u = req.user!;
  const name = str(req.query.name, 'File name', { max: 255 }).replace(/[\/\\\0]/g, '_');
  const settings = getSettings();
  const limits: number[] = [];
  if (settings.maxUploadBytes > 0) limits.push(settings.maxUploadBytes);
  if (u.quota_bytes) limits.push(Math.max(0, u.quota_bytes - usedBytes(u.id)));
  const limit = limits.length ? Math.min(...limits) : Infinity;
  const tooBig = () => new HttpError(413, u.quota_bytes && limit < settings.maxUploadBytes ? 'Not enough storage quota left' : 'File is larger than the upload limit');

  const declared = Number(req.headers['content-length'] ?? NaN);
  if (declared > limit) { req.resume(); throw tooBig(); }

  const id = randomId(16);
  const dest = storagePathFor(id);
  const tmp = dest + '.part';
  fs.mkdirSync(path.dirname(dest), { recursive: true });

  let size = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length;
      cb(size > limit ? tooBig() : null, chunk);
    },
  });
  try {
    await pipeline(req, counter, fs.createWriteStream(tmp));
    fs.renameSync(tmp, dest);
  } catch (e) {
    fs.rm(tmp, { force: true }, () => {});
    throw e instanceof HttpError ? e : new HttpError(400, 'Upload failed');
  }

  const type = mime.lookup(name) || 'application/octet-stream';
  const created = Date.now();
  run(`INSERT INTO files (id, owner_id, name, size, mime, created_at) VALUES (?, ?, ?, ?, ?, ?)`, id, u.id, name, size, type, created);
  // Make the thumbnail now so the first Discord embed is fast.
  if (kindOf(type) === 'video') {
    videoInfo({ id, owner_id: u.id, name, size, mime: type, created_at: created, width: null, height: null }, dest).catch(() => {});
  }
  res.json({ id, name, size, mime: type, kind: kindOf(type) });
});

filesRouter.get('/:id/raw', (req, res) => {
  serveFile(res, loadFile(req), req.query.download === '1');
});

filesRouter.patch('/:id', (req, res) => {
  const f = loadFile(req);
  const name = str(req.body?.name, 'Name', { max: 255 }).replace(/[\/\\\0]/g, '_');
  run(`UPDATE files SET name = ?, mime = ? WHERE id = ?`, name, mime.lookup(name) || f.mime, f.id);
  res.json({ ok: true });
});

filesRouter.delete('/:id', (req, res) => {
  const f = loadFile(req);
  run(`DELETE FROM files WHERE id = ?`, f.id);
  deleteStoredFile(f.id);
  res.json({ ok: true });
});

export { loadFile };
