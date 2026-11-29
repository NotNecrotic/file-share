import fs from 'node:fs';
import { Router } from 'express';
import { config } from './config.js';
import { all, get, run, tx, getSettings, saveSettings, type Settings, type UserRow } from './db.js';
import { HttpError, hashPassword, randomId, str, tempPassword, validUsername, validPassword } from './util.js';
import { requireAdmin } from './auth.js';
import { deleteStoredFile } from './files.js';

export const adminRouter = Router();
adminRouter.use(requireAdmin);

adminRouter.get('/stats', async (_req, res) => {
  const n = (sql: string, ...p: number[]) => get<{ n: number }>(sql, ...p)!.n;
  let disk: { free: number; total: number } | null = null;
  try {
    const s = await fs.promises.statfs(config.storagePath);
    disk = { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch { /* not supported on this platform */ }
  res.json({
    users: n(`SELECT COUNT(*) AS n FROM users`),
    files: n(`SELECT COUNT(*) AS n FROM files`),
    usedBytes: n(`SELECT COALESCE(SUM(size), 0) AS n FROM files`),
    activeShares: n(`SELECT COUNT(*) AS n FROM shares WHERE expires_at IS NULL OR expires_at > ?`, Date.now()),
    disk,
  });
});

/* ---------- users ---------- */
adminRouter.get('/users', (_req, res) => {
  const rows = all<UserRow & { used: number }>(`
    SELECT u.*, (SELECT COALESCE(SUM(size), 0) FROM files f WHERE f.owner_id = u.id) AS used
    FROM users u ORDER BY u.created_at`);
  res.json(rows.map(u => ({
    id: u.id, username: u.username, displayName: u.display_name, role: u.role,
    mustChangePassword: !!u.must_change_pw, disabled: !!u.disabled, quotaBytes: u.quota_bytes,
    usedBytes: u.used, createdAt: u.created_at, avatar: u.avatar_url, decoration: u.decoration_url,
  })));
});

const role = (v: unknown) => (v === 'admin' ? 'admin' : 'user');

adminRouter.post('/users', async (req, res) => {
  const username = validUsername(req.body?.username);
  const displayName = typeof req.body?.displayName === 'string' && req.body.displayName.trim() ? str(req.body.displayName, 'Name', { max: 80 }) : username;
  const password = validPassword(req.body?.password);
  if (get(`SELECT 1 FROM users WHERE username = ?`, username)) throw new HttpError(409, 'That username is taken');
  run(`INSERT INTO users (username, display_name, password_hash, role, must_change_pw, quota_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    username, displayName, await hashPassword(password), role(req.body?.role), req.body?.mustChangePassword === false ? 0 : 1,
    getSettings().defaultQuotaBytes || null, Date.now());
  res.json({ ok: true });
});

function loadTarget(id: string, selfId: number, action: string): UserRow {
  const u = get<UserRow>(`SELECT * FROM users WHERE id = ?`, Number(id));
  if (!u) throw new HttpError(404, 'User not found');
  if (u.id === selfId) throw new HttpError(400, `You can't ${action} your own account here`);
  return u;
}

adminRouter.patch('/users/:id', async (req, res) => {
  const b = req.body ?? {};
  const isSelf = Number(req.params.id) === req.user!.id;
  // Quota is the only thing you may change on yourself.
  const u = isSelf && Object.keys(b).every(k => k === 'quotaBytes') ? req.user! : loadTarget(req.params.id, req.user!.id, 'change');
  if (b.role !== undefined) run(`UPDATE users SET role = ? WHERE id = ?`, role(b.role), u.id);
  if (b.disabled !== undefined) {
    run(`UPDATE users SET disabled = ? WHERE id = ?`, b.disabled ? 1 : 0, u.id);
    if (b.disabled) run(`DELETE FROM sessions WHERE user_id = ?`, u.id);
  }
  if (b.quotaBytes !== undefined) {
    const q = Number(b.quotaBytes);
    run(`UPDATE users SET quota_bytes = ? WHERE id = ?`, q > 0 ? q : null, u.id);
  }
  if (b.resetPassword) {
    const pw = tempPassword();
    run(`UPDATE users SET password_hash = ?, must_change_pw = 1 WHERE id = ?`, await hashPassword(pw), u.id);
    run(`DELETE FROM sessions WHERE user_id = ?`, u.id);
    return res.json({ ok: true, tempPassword: pw });
  }
  res.json({ ok: true });
});

/** Deletes the user and all of their files. */
adminRouter.delete('/users/:id', (req, res) => {
  const u = loadTarget(req.params.id, req.user!.id, 'delete');
  const ids = all<{ id: string }>(`SELECT id FROM files WHERE owner_id = ?`, u.id).map(f => f.id);
  run(`DELETE FROM users WHERE id = ?`, u.id); // cascades to files, shares, sessions
  ids.forEach(deleteStoredFile);
  res.json({ ok: true });
});

/* ---------- invites ---------- */
adminRouter.get('/invites', (_req, res) => {
  const rows = all<{ token: string; role: string; expires_at: number; used_at: number | null; used_by_name: string | null; created_at: number }>(`
    SELECT i.*, u.username AS used_by_name FROM invites i LEFT JOIN users u ON u.id = i.used_by
    ORDER BY i.created_at DESC LIMIT 50`);
  res.json(rows.map(i => ({
    token: i.token, role: i.role, expiresAt: i.expires_at, usedAt: i.used_at, usedBy: i.used_by_name, createdAt: i.created_at,
  })));
});

adminRouter.post('/invites', (req, res) => {
  const days = Number(req.body?.expiresDays ?? 7);
  if (![1, 7, 30].includes(days)) throw new HttpError(400, 'Invalid expiry');
  const token = randomId(16);
  run(`INSERT INTO invites (token, role, created_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?)`,
    token, role(req.body?.role), req.user!.id, Date.now() + days * 864e5, Date.now());
  res.json({ token });
});

adminRouter.delete('/invites/:token', (req, res) => {
  run(`DELETE FROM invites WHERE token = ?`, req.params.token);
  res.json({ ok: true });
});

/* ---------- settings ---------- */
adminRouter.get('/settings', (_req, res) => res.json(getSettings()));

adminRouter.put('/settings', (req, res) => {
  const b = req.body ?? {};
  const cur = getSettings();
  const num = (v: unknown, d: number) => (v === undefined ? d : Math.max(0, Math.floor(Number(v)) || 0));
  let publicUrl = typeof b.publicUrl === 'string' ? b.publicUrl.trim().replace(/\/+$/, '') : cur.publicUrl;
  if (publicUrl && !/^https?:\/\/[^\s]+$/.test(publicUrl)) throw new HttpError(400, 'Public URL must start with http:// or https://');
  const next: Settings = {
    publicUrl,
    maxUploadBytes: num(b.maxUploadBytes, cur.maxUploadBytes),
    defaultExpiryDays: num(b.defaultExpiryDays, cur.defaultExpiryDays),
    defaultQuotaBytes: num(b.defaultQuotaBytes, cur.defaultQuotaBytes),
    allowSharing: typeof b.allowSharing === 'boolean' ? b.allowSharing : cur.allowSharing,
    adminSeesAll: typeof b.adminSeesAll === 'boolean' ? b.adminSeesAll : cur.adminSeesAll,
  };
  tx(() => saveSettings(next));
  res.json(next);
});
