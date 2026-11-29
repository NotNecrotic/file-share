// Link previews for Discord (and anything else that reads Open Graph tags).
//
//   /s/<slug>          the share page. Crawlers don't run JS, so the server puts og:* tags
//                      into the HTML. For videos Discord shows an inline player.
//   /v/<slug>.<ext>    the file itself. Discord plays direct video links inline too.
import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request } from 'express';
import { get, getSettings } from './db.js';
import { HttpError } from './util.js';
import { kindOf, serveFile, storagePathFor } from './files.js';
import { loadShare } from './shares.js';
import { videoInfo } from './media.js';

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function fmtSize(n: number): string {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${i && n < 10 ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
}

const baseUrl = (req: Request) => getSettings().publicUrl || `${req.protocol}://${req.get('host')}`;

/** Builds the <meta> tags for a share. Returns '' if the link is invalid (the page shows the error). */
async function metaTags(req: Request, slug: string): Promise<string> {
  let share;
  try { share = loadShare(req, slug); } catch { return ''; }
  const tag = (prop: string, content: string | number) => `<meta property="${prop}" content="${esc(String(content))}">`;
  const name = (n: string, content: string) => `<meta name="${n}" content="${esc(content)}">`;
  const site = new URL(baseUrl(req)).host;
  const common = [tag('og:site_name', site), name('theme-color', '#000000')];

  // Password-protected: the crawler can't unlock it, so don't reveal anything.
  if (share.share.password_hash) {
    return [...common, tag('og:title', 'Password-protected file'), tag('og:description', 'Open the link and enter the password to view it.')].join('\n');
  }

  const { file } = share;
  const kind = kindOf(file.mime);
  const by = get<{ username: string }>(`SELECT username FROM users WHERE id = ?`, share.share.created_by)?.username;
  const base = baseUrl(req);
  const direct = `${base}/v/${slug}${path.extname(file.name).toLowerCase()}`;
  const tags = [
    ...common,
    `<title>${esc(file.name)}</title>`,
    tag('og:title', file.name),
    tag('og:description', [fmtSize(file.size), by ? `shared by @${by}` : ''].filter(Boolean).join(' · ')),
    tag('og:url', `${base}/s/${slug}`),
  ];

  if (kind === 'video') {
    const info = await videoInfo(file, storagePathFor(file.id));
    tags.push(
      tag('og:type', 'video.other'),
      tag('og:video', direct),
      tag('og:video:url', direct),
      tag('og:video:secure_url', direct),
      tag('og:video:type', file.mime),
      tag('og:video:width', info.width),
      tag('og:video:height', info.height),
      name('twitter:card', 'player'),
    );
    if (info.thumb) {
      tags.push(tag('og:image', `${base}/api/s/${slug}/thumb.jpg`), tag('og:image:width', info.width), tag('og:image:height', info.height));
    }
  } else if (kind === 'image') {
    tags.push(tag('og:type', 'website'), tag('og:image', direct), tag('og:image:type', file.mime), name('twitter:card', 'summary_large_image'));
  } else {
    tags.push(tag('og:type', 'website'), name('twitter:card', 'summary'));
  }
  return tags.join('\n');
}

export function embedRouter(webDir: string) {
  const router = Router();
  const indexHtml = () => fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');

  router.get('/s/:slug', async (req, res) => {
    const meta = await metaTags(req, req.params.slug);
    let html = indexHtml();
    if (meta) html = html.replace('<title>Files</title>', '').replace('</head>', `${meta}\n</head>`);
    res.type('html').set('Cache-Control', 'no-cache').send(html);
  });

  // Direct file link. The extension is only there so apps recognise the type.
  router.get('/v/:file', (req, res) => {
    const slug = req.params.file.replace(/\.[^.]*$/, '');
    const { file, unlocked } = loadShare(req, slug);
    if (!unlocked) throw new HttpError(401, 'This file is password protected. Open the share link instead.');
    serveFile(res, file, false);
  });

  return router;
}
