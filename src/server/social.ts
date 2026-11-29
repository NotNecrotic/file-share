// Profiles, friends, the friends feed and in-app notifications.
import { Router } from 'express';
import { all, get, run, getSettings, type FileRow, type UserRow } from './db.js';
import { HttpError, str } from './util.js';
import { requireUser } from './auth.js';

/* ---------- shared helpers ---------- */

export interface UserCard { id: number; username: string; displayName: string; avatar: string | null; decoration: string | null }

export function userCard(u: Pick<UserRow, 'id' | 'username' | 'display_name' | 'avatar_url' | 'decoration_url'>): UserCard {
  return { id: u.id, username: u.username, displayName: u.display_name, avatar: u.avatar_url, decoration: u.decoration_url };
}

/** SQL for "ids of :me's friends". Bind the user id twice. */
export const FRIEND_IDS_SQL = `
  SELECT CASE WHEN requester_id = ? THEN addressee_id ELSE requester_id END
  FROM friendships WHERE status = 'accepted' AND (requester_id = ? OR addressee_id = ?)`;

export function friendIds(userId: number): number[] {
  return all<{ id: number }>(`SELECT CASE WHEN requester_id = ? THEN addressee_id ELSE requester_id END AS id
    FROM friendships WHERE status = 'accepted' AND (requester_id = ? OR addressee_id = ?)`, userId, userId, userId).map(r => r.id);
}

export function areFriends(a: number, b: number): boolean {
  return !!get(`SELECT 1 FROM friendships WHERE status = 'accepted'
    AND ((requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?))`, a, b, b, a);
}

/** Can `u` see file `f`? Owner, admins (if allowed), friends for friends-only clips, and tagged users. */
export function canView(u: UserRow, f: FileRow): boolean {
  if (f.owner_id === u.id) return true;
  if (u.role === 'admin' && getSettings().adminSeesAll) return true;
  if (f.visibility === 'friends' && areFriends(f.owner_id, u.id)) return true;
  return !!get(`SELECT 1 FROM file_tags WHERE file_id = ? AND user_id = ?`, f.id, u.id);
}

export function canEdit(u: UserRow, f: FileRow): boolean {
  return f.owner_id === u.id || (u.role === 'admin' && getSettings().adminSeesAll);
}

export function notify(userId: number, type: string, actorId: number | null, fileId: string | null = null) {
  if (userId === actorId) return;
  run(`INSERT INTO notifications (user_id, type, actor_id, file_id, created_at) VALUES (?, ?, ?, ?, ?)`,
    userId, type, actorId, fileId, Date.now());
}

export function unreadCount(userId: number): number {
  return get<{ n: number }>(`SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0`, userId)!.n;
}

/** Sets a clip's tags (owner's friends only) and notifies newly tagged people. */
export function setTags(f: FileRow, actorId: number, ids: unknown) {
  if (!Array.isArray(ids)) return;
  const friends = new Set(friendIds(f.owner_id));
  const wanted = new Set(ids.map(Number).filter(id => friends.has(id)));
  const current = new Set(all<{ user_id: number }>(`SELECT user_id FROM file_tags WHERE file_id = ?`, f.id).map(r => r.user_id));
  for (const id of current) if (!wanted.has(id)) run(`DELETE FROM file_tags WHERE file_id = ? AND user_id = ?`, f.id, id);
  for (const id of wanted) {
    if (current.has(id)) continue;
    run(`INSERT INTO file_tags (file_id, user_id) VALUES (?, ?)`, f.id, id);
    notify(id, 'tag', actorId, f.id);
  }
}

/** First time a clip becomes friends-visible, tell the owner's friends (once). */
export function announceIfNeeded(f: FileRow) {
  if (f.visibility !== 'friends' || f.announced) return;
  run(`UPDATE files SET announced = 1 WHERE id = ?`, f.id);
  const tagged = new Set(all<{ user_id: number }>(`SELECT user_id FROM file_tags WHERE file_id = ?`, f.id).map(r => r.user_id));
  for (const id of friendIds(f.owner_id)) if (!tagged.has(id)) notify(id, 'friend_clip', f.owner_id, f.id);
}

type FileWithOwner = FileRow & { o_username: string; o_display: string; o_avatar: string | null; o_deco: string | null };
const FILE_WITH_OWNER = `SELECT f.*, u.username AS o_username, u.display_name AS o_display, u.avatar_url AS o_avatar, u.decoration_url AS o_deco
  FROM files f JOIN users u ON u.id = f.owner_id`;

/** Card for a clip in a feed or on a profile. */
export function clipJson(f: FileWithOwner, kind: string) {
  return {
    id: f.id, name: f.name, size: f.size, mime: f.mime, kind, createdAt: f.created_at,
    visibility: f.visibility, description: f.description,
    owner: { id: f.owner_id, username: f.o_username, displayName: f.o_display, avatar: f.o_avatar, decoration: f.o_deco },
  };
}

function findUser(username: string): UserRow {
  const u = get<UserRow>(`SELECT * FROM users WHERE username = ? AND disabled = 0`, username);
  if (!u) throw new HttpError(404, 'No user with that name');
  return u;
}

type Relation = 'self' | 'friends' | 'outgoing' | 'incoming' | 'none';
function relation(me: number, other: number): Relation {
  if (me === other) return 'self';
  const r = get<{ requester_id: number; status: string }>(`SELECT requester_id, status FROM friendships
    WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`, me, other, other, me);
  if (!r) return 'none';
  if (r.status === 'accepted') return 'friends';
  return r.requester_id === me ? 'outgoing' : 'incoming';
}

/* ---------- routes ---------- */
export function socialRouter(kindOf: (mime: string) => string) {
  const router = Router();
  router.use(requireUser);

  /* --- me --- */
  router.patch('/me', (req, res) => {
    const displayName = str(req.body?.displayName, 'Display name', { max: 40 });
    run(`UPDATE users SET display_name = ? WHERE id = ?`, displayName, req.user!.id);
    res.json({ ok: true });
  });

  /* --- users and profiles --- */
  router.get('/users', (req, res) => {
    const q = String(req.query.q ?? '').trim().toLowerCase().replace(/[%_]/g, '');
    const rows = all<UserRow>(`SELECT * FROM users WHERE disabled = 0 AND id != ?
      AND (lower(username) LIKE ? OR lower(display_name) LIKE ?) ORDER BY username LIMIT 20`, req.user!.id, `%${q}%`, `%${q}%`);
    res.json(rows.map(userCard));
  });

  router.get('/users/:username', (req, res) => {
    const me = req.user!;
    const u = findUser(req.params.username);
    const rel = relation(me.id, u.id);
    const seeAll = u.id === me.id || (me.role === 'admin' && getSettings().adminSeesAll);
    const clips = all<FileWithOwner>(`${FILE_WITH_OWNER} WHERE f.owner_id = ? AND (
        ? OR (f.visibility = 'friends' AND ?) OR f.id IN (SELECT file_id FROM file_tags WHERE user_id = ?)
      ) ORDER BY f.created_at DESC LIMIT 200`, u.id, seeAll ? 1 : 0, rel === 'friends' ? 1 : 0, me.id);
    const tagged = all<FileWithOwner>(`${FILE_WITH_OWNER} JOIN file_tags t ON t.file_id = f.id WHERE t.user_id = ? AND f.owner_id != ?
      ORDER BY f.created_at DESC LIMIT 200`, u.id, u.id).filter(f => canView(me, f));
    res.json({
      user: userCard(u), joinedAt: u.created_at, relation: rel, hasDiscord: !!u.discord_id,
      friendCount: friendIds(u.id).length,
      clips: clips.map(f => clipJson(f, kindOf(f.mime))),
      tagged: tagged.map(f => clipJson(f, kindOf(f.mime))),
    });
  });

  /* --- friends --- */
  router.get('/friends', (req, res) => {
    const me = req.user!.id;
    const cards = (sql: string, ...p: number[]) => all<UserRow>(sql, ...p).map(userCard);
    res.json({
      friends: cards(`SELECT * FROM users WHERE id IN (${FRIEND_IDS_SQL}) ORDER BY display_name COLLATE NOCASE`, me, me, me),
      incoming: cards(`SELECT u.* FROM friendships f JOIN users u ON u.id = f.requester_id WHERE f.addressee_id = ? AND f.status = 'pending' ORDER BY f.created_at DESC`, me),
      outgoing: cards(`SELECT u.* FROM friendships f JOIN users u ON u.id = f.addressee_id WHERE f.requester_id = ? AND f.status = 'pending' ORDER BY f.created_at DESC`, me),
    });
  });

  /** Send a request, or accept theirs if they already asked. */
  router.post('/friends/:username', (req, res) => {
    const me = req.user!;
    const other = findUser(req.params.username);
    const rel = relation(me.id, other.id);
    if (rel === 'self') throw new HttpError(400, "You can't add yourself");
    if (rel === 'incoming') {
      run(`UPDATE friendships SET status = 'accepted' WHERE requester_id = ? AND addressee_id = ?`, other.id, me.id);
      notify(other.id, 'friend_accept', me.id);
    } else if (rel === 'none') {
      run(`INSERT INTO friendships (requester_id, addressee_id, status, created_at) VALUES (?, ?, 'pending', ?)`, me.id, other.id, Date.now());
      notify(other.id, 'friend_request', me.id);
    }
    res.json({ relation: relation(me.id, other.id) });
  });

  /** Unfriend, decline, or cancel a request. */
  router.delete('/friends/:username', (req, res) => {
    const me = req.user!;
    const other = findUser(req.params.username);
    run(`DELETE FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`, me.id, other.id, other.id, me.id);
    run(`DELETE FROM notifications WHERE type = 'friend_request' AND ((user_id = ? AND actor_id = ?) OR (user_id = ? AND actor_id = ?))`, me.id, other.id, other.id, me.id);
    res.json({ relation: 'none' });
  });

  /* --- feed: friends' clips and clips you're tagged in --- */
  router.get('/feed', (req, res) => {
    const me = req.user!.id;
    const rows = all<FileWithOwner>(`${FILE_WITH_OWNER} WHERE f.owner_id != ? AND (
        (f.visibility = 'friends' AND f.owner_id IN (${FRIEND_IDS_SQL}))
        OR f.id IN (SELECT file_id FROM file_tags WHERE user_id = ?)
      ) ORDER BY f.created_at DESC LIMIT 200`, me, me, me, me, me);
    res.json(rows.map(f => clipJson(f, kindOf(f.mime))));
  });

  /* --- notifications --- */
  router.get('/notifications', (req, res) => {
    const rows = all<{ id: number; type: string; read: number; created_at: number; file_id: string | null; file_name: string | null } & UserRow>(`
      SELECT n.id, n.type, n.read, n.created_at, n.file_id, f.name AS file_name,
        u.id AS uid, u.username, u.display_name, u.avatar_url, u.decoration_url
      FROM notifications n LEFT JOIN users u ON u.id = n.actor_id LEFT JOIN files f ON f.id = n.file_id
      WHERE n.user_id = ? ORDER BY n.created_at DESC LIMIT 40`, req.user!.id);
    res.json(rows.map(n => ({
      id: n.id, type: n.type, read: !!n.read, createdAt: n.created_at,
      file: n.file_id ? { id: n.file_id, name: n.file_name } : null,
      actor: n.username ? userCard({ ...n, id: (n as any).uid }) : null,
    })));
  });

  router.get('/notifications/count', (req, res) => res.json({ unread: unreadCount(req.user!.id) }));

  router.post('/notifications/read', (req, res) => {
    run(`UPDATE notifications SET read = 1 WHERE user_id = ?`, req.user!.id);
    res.json({ ok: true });
  });

  return router;
}
