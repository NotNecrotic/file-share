# File Share — Plan

A small, self-hosted file share. One admin, invited users, shareable links, in-browser previews for common files. Every file can also be downloaded.

## Goals
- **Simple UI.** One main screen (your files), one preview panel, one share dialog. Everything admin-only lives in one Admin dashboard, opened from the profile menu.
- **Black and white.** No accent color, no logo, no branding anywhere (including the public share page).
- **Private by default.** Nothing is public until someone makes a share link.
- **Easy to host.** One Docker container, one data folder, nothing else needed.

## Stack (as built)
| Layer | Choice |
|---|---|
| Backend | Node.js 22.13+ with TypeScript and Express 5 |
| DB | Node's built-in SQLite (`node:sqlite`), so there are no native modules |
| Storage | Local disk at `STORAGE_PATH`. The database lives in `DATA_PATH`. |
| Frontend | A single-page app in plain TypeScript, bundled with esbuild, using lucide icons |
| Uploads | Streamed request body with progress (XHR). Size and quota are enforced while streaming. |
| Deploy | `install.sh` sets up a systemd service. Runs behind your HTTPS reverse proxy. |

## Users & auth
- **First run:** while there are no users, every route redirects to a **Create account** screen. The first account made is the admin. Once it exists, that screen is gone for good.
- **Roles:** `admin`, `user`. Admins manage users, see all files, and see storage use.
- **Adding users** (admin only, in Admin dashboard → Users / Invites):
  1. **Create with credentials:** the admin sets a username and a temporary password. The user must change it on first login.
  2. **Invite link:** `/invite/<token>`, single use, expires after 1, 7 or 30 days, and has its role preset. The person picks their own username and password.
- Passwords are hashed with **argon2id**. Sessions use an HttpOnly + SameSite=Lax cookie stored in SQLite. Logins are rate limited.
- Admins can disable a user, reset a password, or delete a user (their files go to the admin or get deleted).

## Admin dashboard
Opened from **profile icon → Admin dashboard**. Regular users don't see this menu item. It contains:
- **Overview:** user count, file count, storage used vs. free disk, active share links.
- **Users:** table, Add user, reset password, disable.
- **Invites:** create, copy and revoke invite links, and see who used each one.
- **Settings:** public URL, max upload size, default link expiry, default per-user quota, allow share links on/off, whether admins can see all files.

## Files
- Drag-and-drop anywhere, or use the Upload button. Multiple files, with a progress tray.
- Files are stored on disk under a random ID, so the original filename is never used as a path. The name, size, MIME type (sniffed, not trusted from the client), and a sha256 hash are kept in the DB.
- Views: grid and list. Search by name. Filter by type (All / Media / Docs / Other). Sort by date, name or size.
- Optional folders in v2. v1 is a flat list per user to keep it simple.
- Optional per-user storage quota.

## Previews (in browser)
| Type | Rendering |
|---|---|
| Image (jpg, png, webp, avif, svg*) | `<img>`, click to zoom. *SVG is served with a sandbox CSP |
| GIF | `<img>` (it animates) |
| Video (mp4, webm, mov/h264) | `<video controls>` with range requests, so seeking works |
| Audio (mp3, ogg, wav, flac, m4a) | `<audio controls>` |
| PDF | the browser's built-in viewer in an `<iframe>` |
| Text / code / md / json / csv | fetch the first 1 MB, render as plain text (markdown rendered), syntax highlighting with Shiki |
| Everything else | file icon, details, and a Download button |

User-uploaded content is served from `/raw/...` with `Content-Security-Policy: sandbox`, `X-Content-Type-Options: nosniff`, and `Content-Disposition: attachment` for anything that isn't a safe preview type. This stops uploaded HTML from running.

## Share links
- From any file, choose **Share** to create a link `https://host/s/<slug>`. The slug is 10+ random base62 characters.
- Options: **expiry** (never, 1 day, 7 days, 30 days), **password** (optional), **allow download** (on by default), and an optional **max downloads**.
- The public page is minimal: filename, size, inline preview, and a Download button. No login needed.
- A file can have several links. Each one can be revoked on its own. The **Shared** tab lists all your active links with view and download counts.

## Data model (SQLite)
```
users        id, username, password_hash, role, must_change_pw, disabled, quota_bytes, created_at
sessions     id, user_id, expires_at, created_at, ip, user_agent
invites      token, role, created_by, expires_at, used_by, used_at
files        id, owner_id, name, size, mime, sha256, storage_key, has_thumb, created_at
shares       slug, file_id, created_by, password_hash, expires_at, allow_download, max_downloads,
             download_count, view_count, revoked, created_at
```

## API (JSON, under `/api`)
```
POST /auth/login | /auth/logout      GET /auth/me
GET  /setup/status                   POST /setup  (first run only; creates the admin)
GET  /invites/:token                 POST /invites/:token/accept
GET  /files?q=&type=&sort=           DELETE /files/:id    PATCH /files/:id (rename)
POST /uploads (tus)                  GET /files/:id/raw   GET /files/:id/thumb
GET  /files/:id/shares               POST /files/:id/shares
DELETE /shares/:slug
admin: GET /admin/stats  GET/PUT /admin/settings
       GET/POST /users  PATCH/DELETE /users/:id  POST /invites  GET /invites  DELETE /invites/:token
public: GET /s/:slug (page)  POST /s/:slug/unlock  GET /s/:slug/raw  GET /s/:slug/download
```

## UI screens
1. **Create account** (first launch only, creates the admin), **Login**, and **Accept invite**. All three use the same centered card.
2. **Files.** Top bar: tabs Files / Shared, search, Upload, theme toggle, profile icon. Grid or list of files.
3. **Preview panel.** A modal with the media, the file details, and Share / Download / Delete buttons.
4. **Share dialog.** Copy the link, set expiry, password and download options, and see existing links.
5. **Admin dashboard** (profile icon → Admin dashboard). Stats, Users, Invites, Settings.
6. **Public share page.** The file preview and a Download button.

Theme: black and white only, light and dark through CSS variables. It follows the system setting by default, has a manual toggle, and the choice is saved in localStorage.

## Milestones
1. **Core.** Go server, SQLite migrations, first-launch create account and login, upload (simple multipart), file list, download.
2. **Previews.** Range streaming, thumbnails, the preview modal for every type in the table above.
3. **Sharing.** Share links with expiry, password and revoke, the public page, and the Shared tab.
4. **Admin.** Admin dashboard: users, invite links, forced password change, settings, stats.
5. **Polish.** tus resumable uploads, drag-and-drop, search, sort and filter, quotas, Docker image, docs.
6. **Later.** Folders, S3 backend, upload-only "drop" links (for receiving files), 2FA (TOTP).

## Mockup
See `mockup.html`. Open it in a browser. The switcher in the bottom-left moves between First launch / App / Login / Public share.
