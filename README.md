# file-share

A small self-hosted file share. Upload files, preview them in the browser (video, images, GIFs, audio, PDF, text), download anything, and share files with a link.

- The first account you create is the admin.
- The admin adds people from **profile icon → Admin dashboard**, either directly (username and temporary password) or with a single-use invite link.
- Share links can have an expiry, a password, and can be view-only.
- Black and white UI, light and dark theme.

Built with Node.js + TypeScript, Express and the built-in SQLite in Node (no native modules). It's meant to run behind a reverse proxy that handles HTTPS.

## Install (Linux with systemd)

```bash
curl -fsSL https://raw.githubusercontent.com/NotNecrotic/file-share/master/install.sh | sudo bash
```

The installer:
1. Installs git and Node.js 22 if needed.
2. Asks for the **data path** (database), **storage path** (uploaded files), listen address and port, and writes them to `/etc/file-share/file-share.env`.
3. Clones the repo to `/opt/file-share` and builds it.
4. Creates a `file-share` system user and a `file-share.service` systemd unit that starts at boot and restarts if it crashes.
5. Adds a `file-share` command for admin tasks.

Then point your proxy at it and open the site. The first visit shows **Create account**.

To skip the questions, pass the values as variables and set `NONINTERACTIVE=1`:

```bash
curl -fsSL https://raw.githubusercontent.com/NotNecrotic/file-share/master/install.sh | sudo NONINTERACTIVE=1 DATA_PATH=/var/lib/file-share STORAGE_PATH=/mnt/big-disk/files PORT=3000 bash
```

To install from a fork, pass `REPO_URL=https://github.com/<user>/file-share.git` (and `BRANCH=...` if it isn't `master`).

### Commands

```bash
file-share update                    # pull latest from GitHub, rebuild, restart
file-share reset-password <username> # prints a temporary password (if you're locked out)
file-share list-users
file-share logs                      # follow the service log
file-share restart
```

### Configuration

`/etc/file-share/file-share.env`:

| Variable | Default | |
|---|---|---|
| `HOST` | `127.0.0.1` | Listen address. Use `0.0.0.0` if the proxy is on another machine. |
| `PORT` | `3000` | |
| `DATA_PATH` | `/var/lib/file-share` | SQLite database and other core files |
| `STORAGE_PATH` | `$DATA_PATH/files` | Uploaded files |
| `TRUST_PROXY` | `true` | Trust `X-Forwarded-*` headers from the proxy |
| `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | empty | Turns on Sign in with Discord (see below) |

Restart after changing it: `sudo systemctl restart file-share`. If you move `DATA_PATH` or `STORAGE_PATH`, also re-run the installer (or update `ReadWritePaths` in the service file) so the service is allowed to write there.

Everything else (public URL, upload limit, default link expiry, storage limits, turning sharing off) is in **Admin dashboard → Settings**.

### Sign in with Discord

1. Go to <https://discord.com/developers/applications> → **New Application**.
2. Open **OAuth2**, copy the **Client ID** and **Client Secret**, and under **Redirects** add
   `https://share.example.com/api/auth/discord/callback` (your domain, exactly).
3. Put them in `/etc/file-share/file-share.env`:
   ```
   DISCORD_CLIENT_ID=123456789012345678
   DISCORD_CLIENT_SECRET=your-secret
   ```
4. Set **Public URL** in Admin dashboard → Settings to the same domain, then `sudo systemctl restart file-share`.

Discord sign-in doesn't let strangers in. It works for:
- **Existing users** who link Discord from **Settings** (profile menu), then sign in with it.
- **Invited people**: the invite page has **Sign up with Discord**, which creates the account from their Discord profile.
- **First launch**: the admin account can be created with Discord.

Each Discord sign-in refreshes the user's avatar and avatar decoration. Accounts made with Discord have no password until the user sets one in Settings.

### Friends, profiles and notifications

- **Profiles** live at `/u/<username>` and show the user's avatar (with Discord decoration), their clips you're allowed to see, and clips they're tagged in.
- **Friends**: send a request from someone's profile or the Friends page; once they accept, you're friends both ways.
- **Who sees a clip**: pick **Only me** or **My friends** when uploading (change it later from the file menu or the clip page). Tagged friends can always see a clip, even if you unfriend them later. Share links still work as before for anyone.
- **Tags**: tag friends when uploading or later. They get a notification and the clip shows on their profile under "Tagged in".
- **Mentions**: `@username` in a caption becomes a link to that profile.
- **Notifications** (bell icon): friend requests, accepted requests, being tagged, and friends sharing a clip with friends.

### Discord embeds

Paste a share link (`https://your-site/s/<slug>`) in Discord and it shows a preview. Videos play right in the chat, and images show full size. The server adds Open Graph tags to share pages, and there's also a direct file link at `/v/<slug>.<ext>`.

- **Set the Public URL** in Admin dashboard → Settings (or make sure the proxy passes `Host` and `X-Forwarded-Proto`), and serve the site over **HTTPS**. Discord needs absolute HTTPS URLs.
- **ffmpeg** (installed by the installer) makes the thumbnail Discord shows before the video plays. Without it the video still plays, but there's no preview image.
- **Codecs:** H.264 or VP9 video with AAC or Opus audio plays in Discord. HEVC/H.265 and AV1 recordings usually don't. Set your recorder (ShadowPlay, ReLive, OBS) to H.264 for clips you'll share.
- **Password-protected links** show a plain "Password-protected file" card, with no name or preview.
- Discord caches embeds, so a revoked link can keep showing in old messages for a while.

### Reverse proxy

The proxy needs to allow large request bodies and long uploads, and pass `X-Forwarded-Proto` so cookies are marked secure.

**Caddy**

```
files.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

**nginx**

```nginx
server {
    server_name files.example.com;
    client_max_body_size 0;          # no limit; the app enforces its own
    proxy_request_buffering off;     # stream uploads straight through
    proxy_read_timeout 1h;
    proxy_send_timeout 1h;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Cloudflare's proxy limits uploads to 100 MB on the free plan.

### Backups

Back up `DATA_PATH` (the database) and `STORAGE_PATH` (the files). For a consistent database copy while running: `sqlite3 /var/lib/file-share/file-share.db ".backup /path/to/backup.db"`.

## Development

Needs Node 22.13+.

```bash
npm install
npm run dev        # builds, then serves on http://127.0.0.1:3000 with data in ./data
npm run typecheck
```

Code layout:

```
src/server/   index.ts (app), config.ts (env), db.ts (schema, settings), auth.ts (setup, login, sessions, invites),
              discord.ts (Discord sign-in), social.ts (profiles, friends, feed, tags, notifications),
              files.ts (upload, list, serve), shares.ts (share links + public access), admin.ts, cli.ts
src/web/      index.html, styles.css, app.ts (the whole single-page UI)
install.sh    installer / updater
```

### Security notes

- Passwords are hashed with scrypt. Sessions are random tokens in an HttpOnly, SameSite=Lax cookie (secure behind HTTPS). Only a hash of each token is stored.
- Login and share-password attempts are rate limited.
- API calls that change things require an `X-Requested-With` header, which blocks cross-site form posts.
- Uploaded files are stored under random IDs, never by their original name. Previews are served with `Content-Security-Policy: sandbox` and `nosniff`, and HTML and other unknown types are always downloaded, never rendered, so an uploaded file can't run scripts on the site.
