/**
 * Transition clip cache — downloads, normalizes, and caches the branded
 * A47 transition clip at startup. Mirrors the bundle-cache.ts pattern.
 */

import { existsSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { normalizeVideo, probe } from './pipeline/video.js';
import { downloadFile } from './pipeline/downloader.js';
import { logger } from './logger.js';

const TRANSITION_CLIP_URL =
  process.env.TRANSITION_CLIP_URL ||
  'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/videos/A47%20news%20video%20transition1.mp4';

const TRANSITION_CLIP_DIR = '/opt/a47-video-worker/assets';
const RAW_PATH = resolve(TRANSITION_CLIP_DIR, 'transition_raw.mp4');
const NORM_PATH = resolve(TRANSITION_CLIP_DIR, 'transition.mp4');

let cachedPath: string | null = null;
let cachedDuration = 0;

export function getTransitionClipPath(): string | null {
  return cachedPath;
}

export function getTransitionDuration(): number {
  return cachedDuration;
}

/**
 * Download and normalize the transition clip at startup.
 * Non-blocking — caller should `.catch()` and log a warning.
 */
export async function warmupTransitionClip(): Promise<void> {
  // Already cached and file exists
  if (cachedPath && existsSync(cachedPath)) {
    logger.info({ path: cachedPath, duration: cachedDuration }, 'Transition clip already cached');
    return;
  }

  // Ensure assets directory exists
  if (!existsSync(TRANSITION_CLIP_DIR)) {
    mkdirSync(TRANSITION_CLIP_DIR, { recursive: true });
  }

  // If normalized file already exists from previous boot, just probe it
  if (existsSync(NORM_PATH)) {
    const meta = await probe(NORM_PATH);
    cachedPath = NORM_PATH;
    cachedDuration = meta.duration;
    logger.info(
      { path: NORM_PATH, duration: cachedDuration, width: meta.width, height: meta.height },
      'Transition clip loaded from disk cache',
    );
    return;
  }

  // Download raw clip
  logger.info({ url: TRANSITION_CLIP_URL }, 'Downloading transition clip');
  await downloadFile(TRANSITION_CLIP_URL, RAW_PATH);

  // Normalize to 720x1280/30fps/h264/aac (same as scene clips)
  logger.info('Normalizing transition clip');
  await normalizeVideo(RAW_PATH, NORM_PATH);

  // Probe and cache
  const meta = await probe(NORM_PATH);
  cachedPath = NORM_PATH;
  cachedDuration = meta.duration;

  logger.info(
    { path: NORM_PATH, duration: cachedDuration, width: meta.width, height: meta.height, fps: meta.fps },
    'Transition clip cached and ready',
  );
}
