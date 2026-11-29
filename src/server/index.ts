import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { config } from './config.js';
import { db } from './db.js';
import { HttpError } from './util.js';
import { authRouter, loadUser } from './auth.js';
import { filesRouter } from './files.js';
import { sharesRouter, publicShareRouter } from './shares.js';
import { adminRouter } from './admin.js';
import { embedRouter } from './embed.js';
import { discordRouter } from './discord.js';
import { socialRouter } from './social.js';
import { kindOf } from './files.js';

const webDir = fileURLToPath(new URL('../web', import.meta.url));
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);

app.use((_req, res, next) => {
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

app.use('/api', express.json({ limit: '100kb' }));
app.use('/api', loadUser);

// Basic CSRF guard: state-changing API calls must come from our own JS (custom header can't be sent cross-site without CORS).
app.use('/api', (req, _res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.get('X-Requested-With') !== 'fetch') {
    throw new HttpError(403, 'Missing X-Requested-With header');
  }
  next();
});

app.use('/api', authRouter);
app.use('/api', discordRouter);
app.use('/api/s', publicShareRouter);
app.use('/api/admin', adminRouter);
app.use('/api/files', filesRouter);
app.use('/api', socialRouter(kindOf));
app.use('/api', sharesRouter);
app.use('/api', () => { throw new HttpError(404, 'Not found'); });

// Share pages with Discord/Open Graph embed tags, and direct /v/ media links.
app.use(embedRouter(webDir));

// Web app (single page). Every other GET returns index.html.
// maxAge 0 = browser revalidates with ETag, so updates show up immediately.
app.use(express.static(webDir, { index: false, maxAge: 0 }));
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  res.sendFile(path.join(webDir, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } });
});

app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  let status = err instanceof HttpError ? err.status : Number(err?.status || err?.statusCode) || 500;
  let message = err instanceof HttpError ? err.message : 'Something went wrong';
  if (err?.type === 'entity.parse.failed') message = 'Invalid JSON';
  else if (err?.code === 'ENOENT') { status = 404; message = 'File is missing from storage'; }
  else if (status < 500 && !(err instanceof HttpError)) message = err.message || message;
  if (status >= 500) console.error(`${req.method} ${req.originalUrl}`, err);
  if (res.headersSent) return res.destroy();
  res.status(status).json({ error: message });
});

const server = app.listen(config.port, config.host, () => {
  console.log(`file-share listening on http://${config.host}:${config.port}`);
  console.log(`  data:    ${config.dataPath}`);
  console.log(`  storage: ${config.storagePath}`);
});
server.requestTimeout = 0; // large uploads can take a long time

function shutdown() {
  server.close(() => { db.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
