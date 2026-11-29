// Video thumbnails and dimensions, used for Discord/social embeds. Needs ffmpeg + ffprobe on PATH;
// without them embeds still play, just with no preview image and a default 16:9 size.
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { run, type FileRow } from './db.js';

const exec = promisify(execFile);
const TIMEOUT = 30_000;

let ffmpegOk: Promise<boolean> | null = null;
function hasFfmpeg(): Promise<boolean> {
  ffmpegOk ??= Promise.all([exec('ffmpeg', ['-version']), exec('ffprobe', ['-version'])])
    .then(() => true)
    .catch(() => { console.warn('ffmpeg/ffprobe not found: video embeds will have no thumbnail'); return false; });
  return ffmpegOk;
}

export interface VideoInfo { width: number; height: number; thumb: string | null }

/** Thumbnail lives next to the stored file. */
export const thumbPath = (storedPath: string) => `${storedPath}.jpg`;

const pending = new Map<string, Promise<VideoInfo>>();

/** Size and thumbnail for a video. Probed once, then cached (DB + jpg on disk). */
export function videoInfo(f: FileRow, storedPath: string): Promise<VideoInfo> {
  const thumb = thumbPath(storedPath);
  if (f.width !== null && f.height !== null) {
    return Promise.resolve({ width: f.width || 1280, height: f.height || 720, thumb: fs.existsSync(thumb) ? thumb : null });
  }
  let p = pending.get(f.id);
  if (!p) {
    p = probe(f, storedPath, thumb).finally(() => pending.delete(f.id));
    pending.set(f.id, p);
  }
  return p;
}

async function probe(f: FileRow, src: string, thumb: string): Promise<VideoInfo> {
  let width = 0, height = 0;
  if (await hasFfmpeg()) {
    try {
      const { stdout } = await exec('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height:stream_tags=rotate:stream_side_data=rotation', '-of', 'json', src], { timeout: TIMEOUT });
      const s = JSON.parse(stdout).streams?.[0] ?? {};
      width = Number(s.width) || 0;
      height = Number(s.height) || 0;
      // Phone videos are often stored sideways with a rotation flag.
      const rot = Math.abs(Number(s.tags?.rotate ?? s.side_data_list?.find((d: any) => 'rotation' in d)?.rotation ?? 0));
      if (rot === 90 || rot === 270) [width, height] = [height, width];
    } catch { /* unreadable video */ }

    // Grab a frame 1s in (or the first frame for very short clips).
    for (const at of ['1', '0']) {
      try {
        await exec('ffmpeg', ['-v', 'error', '-y', '-ss', at, '-i', src, '-frames:v', '1',
          '-vf', "scale='min(1280,iw)':-2", '-q:v', '4', thumb], { timeout: TIMEOUT });
        if (fs.existsSync(thumb)) break;
      } catch { /* try the next position */ }
    }
    // Only cache when ffmpeg ran, so installing it later still fills in older videos.
    run(`UPDATE files SET width = ?, height = ? WHERE id = ?`, width, height, f.id);
  }
  return { width: width || 1280, height: height || 720, thumb: fs.existsSync(thumb) ? thumb : null };
}
