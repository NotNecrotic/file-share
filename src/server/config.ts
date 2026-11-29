import path from 'node:path';
import fs from 'node:fs';

function env(name: string, fallback: string): string {
  const v = process.env[name];
  return v && v.trim() !== '' ? v.trim() : fallback;
}

export const config = {
  host: env('HOST', '127.0.0.1'),
  port: Number(env('PORT', '3000')),
  /** Database and other core files. */
  dataPath: path.resolve(env('DATA_PATH', './data')),
  /** Where uploaded files are stored. */
  storagePath: path.resolve(env('STORAGE_PATH', './data/files')),
  /** Trust X-Forwarded-* headers from the reverse proxy. */
  trustProxy: env('TRUST_PROXY', 'true') === 'true',
  /** Discord OAuth app (https://discord.com/developers/applications). Both empty = Discord sign-in off. */
  discordClientId: env('DISCORD_CLIENT_ID', ''),
  discordClientSecret: env('DISCORD_CLIENT_SECRET', ''),
};

fs.mkdirSync(config.dataPath, { recursive: true });
fs.mkdirSync(config.storagePath, { recursive: true });
