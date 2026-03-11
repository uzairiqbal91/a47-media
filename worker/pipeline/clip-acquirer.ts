/**
 * B-Roll Clip Acquisition Module
 *
 * Downloads real video clips from YouTube (yt-dlp) and Pexels,
 * with T2I + Ken Burns as per-clip fallback.
 * Always returns video file paths — callers never need to branch.
 */

import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { unlink, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { logger } from '../logger.js';
import type { DashScopeClient } from './dashscope-client.js';
import type { SceneVisualBrief } from '../types.js';
import type { HighlightSnippet } from './highlight-finder.js';
import { generateImage } from './text-to-image.js';
import * as video from './video.js';
import { scoreClips, extractThumbnail, type VisualCategory } from './clip-scorer.js';
import {
  searchStoryblocksVertical,
  searchStoryblocksHorizontal,
  downloadStoryblocks,
  STORYBLOCKS_AVAILABLE,
} from './storyblocks.js';
import {
  detectBurnedInCaptions,
  validateHorizontalCrop,
  VisionCostTracker,
} from './clip-validator.js';
import { selectTimestamp, type TimestampResult } from './smart-timestamp.js';

const SMART_TIMESTAMPS_ENABLED = process.env.ENABLE_SMART_TIMESTAMPS === 'true';

const FPS = 30;
const WIDTH = 720;
const HEIGHT = 1280;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_CLIP_DURATION_SEC = 5;
const PEXELS_API_URL = 'https://api.pexels.com/videos/search';
const PEXELS_MAX_FILE_BYTES = 100 * 1024 * 1024; // 100MB
const PEXELS_ALLOWED_HOSTS = ['videos.pexels.com', 'player.vimeo.com'];
const COOKIES_PATH = process.env.YOUTUBE_COOKIES_PATH || '/opt/a47-video-worker/cookies.txt';
const COOKIES_AVAILABLE = existsSync(COOKIES_PATH);
const YT_PROXY_URL = process.env.YT_PROXY_URL || '';
const YT_PROXY_SECRET = process.env.YT_PROXY_SECRET || '';
const YT_PROXY_AVAILABLE = Boolean(YT_PROXY_URL && YT_PROXY_SECRET);
const MULTI_ORIENTATION_ENABLED = process.env.ENABLE_MULTI_ORIENTATION_BROLL === 'true';

// Fast-fail flag — reset once per job via resetYtBotBlocked(), NOT per scene
let ytBotBlocked = false;

/** Call once per job (before the scene loop) to allow fresh YouTube attempts. */
export function resetYtBotBlocked(): void {
  ytBotBlocked = false;
}

// ── Pexels Response Validation ──────────────────────────────────────

const PexelsVideoFileSchema = z.object({
  quality: z.string().nullable(),
  file_type: z.string(),
  link: z.string().url(),
});

const PexelsVideoSchema = z.object({
  id: z.number(),
  url: z.string(),
  video_files: z.array(PexelsVideoFileSchema),
});

const PexelsResponseSchema = z.object({
  videos: z.array(PexelsVideoSchema).default([]),
});

// ── Types ───────────────────────────────────────────────────────────

export interface ClipAcquireOptions {
  workDir: string;
  prefix: string;
  targetDurationSec?: number;
  timeoutMs?: number;
}

export interface AcquiredClip {
  localPath: string;
  source: 'youtube' | 'pexels' | 'storyblocks' | 'ai-generated';
  durationSec: number;
  videoId?: string;
  videoTitle?: string;
  query?: string;
  acquisitionElapsedMs?: number; // Time taken to download this clip
  timestampSource?: 'gemini' | 'transcript' | 'vision' | 'fixed';
  startSec?: number;
}

type DownloadResult =
  | { ok: true; videoUrl: string; videoId: string; videoTitle?: string }
  | { ok: false; error: string };

// ── Security ────────────────────────────────────────────────────────

function sanitizeQuery(query: string): string {
  // Allowlist: Unicode letters, numbers, spaces, basic punctuation
  return query
    .replace(/[^\p{L}\p{N}\s\-.,!?']/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

// ── yt-dlp Availability (cached per process) ────────────────────────

let ytDlpAvailable: boolean | null = null;

async function isYtDlpAvailable(): Promise<boolean> {
  if (ytDlpAvailable !== null) return ytDlpAvailable;
  try {
    await execFilePromise('yt-dlp', ['--version'], 5000);
    ytDlpAvailable = true;
  } catch {
    ytDlpAvailable = false;
  }
  return ytDlpAvailable;
}

// ── GCP Proxy Search + Download ──────────────────────────────────────

async function downloadViaProxySearch(
  query: string,
  outputPath: string,
  durationSec: number,
  startSec: number,
  requestId: string,
): Promise<{ ok: true; videoId: string; videoTitle: string } | { ok: false; error: string; retryable: boolean }> {
  if (!YT_PROXY_AVAILABLE) {
    return { ok: false, error: 'Proxy not configured', retryable: false };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120_000);

  try {
    const res = await fetch(`${YT_PROXY_URL}/search-download`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${YT_PROXY_SECRET}`,
        'X-Request-ID': requestId,
      },
      body: JSON.stringify({ query, durationSec, startSec }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as {
        error?: string; code?: string; retryable?: boolean;
      };
      if (body.code === 'BOT_BLOCKED') {
        ytBotBlocked = true;
        logger.warn('GCP proxy reports bot detection — skipping YouTube for remaining clips');
      }
      return {
        ok: false,
        error: body.error || `Proxy HTTP ${res.status}`,
        retryable: body.retryable ?? (res.status >= 500),
      };
    }

    if (!res.body) {
      return { ok: false, error: 'Empty response body', retryable: true };
    }

    // Extract video metadata from response headers
    const videoId = res.headers.get('X-Video-Id') || '';
    let videoTitle = '';
    try {
      videoTitle = decodeURIComponent(res.headers.get('X-Video-Title') || '');
    } catch {
      videoTitle = res.headers.get('X-Video-Title') || '';
    }

    const fileStream = createWriteStream(outputPath);
    await pipeline(Readable.fromWeb(res.body as ReadableStream<Uint8Array>), fileStream);

    const stats = await stat(outputPath);
    if (stats.size < 10_000) {
      await unlink(outputPath).catch(() => {});
      return { ok: false, error: `File too small: ${stats.size}`, retryable: false };
    }

    return { ok: true, videoId, videoTitle };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, error: 'Proxy request timed out', retryable: true };
    }
    return { ok: false, error: String(err), retryable: true };
  } finally {
    clearTimeout(timeout);
  }
}

// ── GCP Proxy Search (metadata only, no download) ────────────────────

async function searchYouTubeViaProxy(
  query: string,
  maxResults: number = 3,
): Promise<Array<{ videoId: string; title: string }>> {
  if (!YT_PROXY_AVAILABLE) return [];

  const sanitized = sanitizeQuery(query);
  if (!sanitized) return [];

  try {
    const response = await fetch(`${YT_PROXY_URL}/search`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${YT_PROXY_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query: sanitized, maxResults }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!response.ok) {
      logger.warn({ status: response.status, query: sanitized }, 'YouTube search via proxy failed');
      return [];
    }

    const data = await response.json() as { results?: Array<{ videoId: string; title: string }> };
    return data.results || [];
  } catch (err) {
    logger.warn({ error: (err as Error).message, query: sanitized }, 'YouTube search via proxy error');
    return [];
  }
}

// ── GCP Proxy Download by Video ID ───────────────────────────────────

async function downloadByVideoId(
  videoId: string,
  outputPath: string,
  durationSec: number,
  startSec: number,
  requestId: string,
): Promise<{ ok: true; videoId: string } | { ok: false; error: string }> {
  if (!YT_PROXY_AVAILABLE) {
    return { ok: false, error: 'Proxy not configured' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120_000);

  try {
    const res = await fetch(`${YT_PROXY_URL}/download`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${YT_PROXY_SECRET}`,
        'X-Request-ID': requestId,
      },
      body: JSON.stringify({ videoId, durationSec, startSec }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string; code?: string };
      if (body.code === 'BOT_BLOCKED') {
        ytBotBlocked = true;
      }
      return { ok: false, error: body.error || `Proxy HTTP ${res.status}` };
    }

    if (!res.body) {
      return { ok: false, error: 'Empty response body' };
    }

    const fileStream = createWriteStream(outputPath);
    await pipeline(Readable.fromWeb(res.body as ReadableStream<Uint8Array>), fileStream);

    const stats = await stat(outputPath);
    if (stats.size < 10_000) {
      await unlink(outputPath).catch(() => {});
      return { ok: false, error: `File too small: ${stats.size}` };
    }

    return { ok: true, videoId };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, error: 'Download timed out' };
    }
    return { ok: false, error: String(err) };
  } finally {
    clearTimeout(timeout);
  }
}

// ── YouTube Download (GCP proxy search or local yt-dlp ytsearch) ─────

async function downloadYouTube(
  query: string,
  outputPath: string,
  timeoutMs: number,
): Promise<DownloadResult> {
  const sanitized = sanitizeQuery(query);
  if (!sanitized) return { ok: false, error: 'Empty query after sanitization' };

  if (ytBotBlocked) {
    return { ok: false, error: 'YouTube blocked (bot detection active for this run)' };
  }

  const requestId = randomUUID().slice(0, 8);

  // Step 1: Try GCP proxy search+download (single call — search and download in one)
  if (YT_PROXY_AVAILABLE) {
    const proxyResult = await downloadViaProxySearch(sanitized, outputPath, 5, 5, requestId);
    if (proxyResult.ok) {
      const videoUrl = proxyResult.videoId
        ? `https://www.youtube.com/watch?v=${proxyResult.videoId}`
        : '';
      logger.info(
        { videoId: proxyResult.videoId, videoTitle: proxyResult.videoTitle, via: 'gcp-proxy-search' },
        'YouTube clip downloaded via GCP proxy search',
      );
      return { ok: true, videoUrl, videoId: proxyResult.videoId, videoTitle: proxyResult.videoTitle };
    }
    logger.info(
      { error: proxyResult.error, retryable: proxyResult.retryable },
      'GCP proxy search-download failed',
    );
    // If bot blocked, don't try local fallback either
    if (!proxyResult.retryable) {
      return { ok: false, error: proxyResult.error };
    }
  }

  // Local yt-dlp ytsearch is bot-blocked from Hostinger datacenter IP.
  // Fall through to Pexels/T2I via the caller.
  return { ok: false, error: 'GCP proxy failed and local yt-dlp not available from this IP' };
}

// ── Pexels Download ─────────────────────────────────────────────────

async function downloadPexels(
  query: string,
  outputPath: string,
  timeoutMs: number,
  orientation: 'portrait' | 'landscape' = 'portrait',
): Promise<DownloadResult> {
  const key = process.env.PEXELS_API_KEY;
  if (!key) return { ok: false, error: 'PEXELS_API_KEY not set' };

  const sanitized = sanitizeQuery(query);
  if (!sanitized) return { ok: false, error: 'Empty query after sanitization' };

  try {
    const searchUrl = `${PEXELS_API_URL}?query=${encodeURIComponent(sanitized)}&per_page=3&size=small&orientation=${orientation}`;
    const res = await fetch(searchUrl, {
      headers: { Authorization: key },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status === 429) return { ok: false, error: 'Pexels rate limited' };
    if (!res.ok) return { ok: false, error: `Pexels ${res.status}` };

    const json = await res.json();
    const parsed = PexelsResponseSchema.safeParse(json);
    if (!parsed.success) {
      return { ok: false, error: `Invalid Pexels response: ${parsed.error.message}` };
    }

    const pexelsVideo = parsed.data.videos[0];
    if (!pexelsVideo) return { ok: false, error: 'No Pexels results' };

    const file = pexelsVideo.video_files.find(
      (f) => f.quality === 'sd' && f.file_type === 'video/mp4',
    ) || pexelsVideo.video_files.find(
      (f) => f.file_type === 'video/mp4',
    ) || pexelsVideo.video_files[0];

    if (!file?.link) return { ok: false, error: 'No suitable video file found' };

    // Validate download URL against known Pexels hosts
    const downloadUrl = new URL(file.link);
    if (downloadUrl.protocol !== 'https:' || !PEXELS_ALLOWED_HOSTS.some((h) => downloadUrl.host === h || downloadUrl.host.endsWith('.' + h))) {
      return { ok: false, error: `Unexpected download host: ${downloadUrl.host}` };
    }

    const videoRes = await fetch(file.link, {
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
    });

    // Block redirects — re-validating the redirect target is complex, just reject
    if (videoRes.status >= 300 && videoRes.status < 400) {
      return { ok: false, error: 'Unexpected redirect from Pexels CDN' };
    }

    if (!videoRes.ok) return { ok: false, error: `Video download failed: ${videoRes.status}` };

    // Check Content-Length before streaming
    const contentLength = Number(videoRes.headers.get('content-length') || 0);
    if (contentLength > PEXELS_MAX_FILE_BYTES) {
      return { ok: false, error: `File too large: ${Math.round(contentLength / 1024 / 1024)}MB` };
    }

    // Stream to disk with byte-counting limit (defends against chunked transfer without Content-Length)
    if (!videoRes.body) return { ok: false, error: 'Empty response body' };
    let bytesWritten = 0;
    const limiter = new Transform({
      transform(chunk, _encoding, callback) {
        bytesWritten += chunk.length;
        if (bytesWritten > PEXELS_MAX_FILE_BYTES) {
          callback(new Error(`Download exceeded max file size (${Math.round(PEXELS_MAX_FILE_BYTES / 1024 / 1024)}MB)`));
        } else {
          callback(null, chunk);
        }
      },
    });
    const fileStream = createWriteStream(outputPath);
    await pipeline(Readable.fromWeb(videoRes.body as ReadableStream<Uint8Array>), limiter, fileStream);

    return { ok: true, videoUrl: pexelsVideo.url, videoId: String(pexelsVideo.id) };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

// ── Clip Validation (ffprobe via execFile) ──────────────────────────

async function validateClip(clipPath: string): Promise<boolean> {
  if (!existsSync(clipPath)) return false;

  try {
    const stats = await stat(clipPath);
    if (stats.size < 10_000) return false; // min 10KB

    const { stdout } = await execFilePromise('ffprobe', [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=duration,codec_type',
      '-of', 'json',
      clipPath,
    ], 10_000);

    const probe = JSON.parse(stdout) as {
      streams?: Array<{ codec_type?: string; duration?: string }>;
    };

    const videoStream = probe.streams?.find((s) => s.codec_type === 'video');
    if (!videoStream) return false;

    const duration = parseFloat(videoStream.duration || '0');
    return duration >= 1.0; // min 1 second
  } catch {
    return false;
  }
}

// ── Normalize Only (force 720x1280 for consistent xfade transitions) ──

async function normalizeOnly(
  inputPath: string,
  outputPath: string,
): Promise<void> {
  // Feature flag: ultrafast preset for intermediate encodes (output gets re-encoded downstream)
  const preset = process.env.USE_ULTRAFAST_PRESET !== 'false' ? 'ultrafast' : 'fast';
  await execFilePromise('ffmpeg', [
    '-i', inputPath,
    '-vf', 'fps=30,setpts=PTS-STARTPTS,scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black,setsar=1:1',
    '-c:v', 'libx264', '-crf', '23', '-preset', preset,
    '-an', // strip audio (TTS baked separately via replaceAudio)
    '-y', outputPath,
  ], 60_000);
}

// ── Horizontal Crop Thumbnail Extraction ────────────────────────────

/**
 * Extract dual thumbnails from horizontal (16:9) clip for vision validation:
 * 1. Full 16:9 frame thumbnail
 * 2. Center-cropped 9:16 frame thumbnail
 *
 * Used to validate that center-cropping preserves the main subject.
 *
 * @param inputPath - Path to horizontal video clip (16:9)
 * @param workDir - Working directory for output files
 * @param prefix - Filename prefix for generated thumbnails
 * @returns Object with paths to both thumbnails, or null if extraction fails
 */
async function extractDualThumbnails(
  inputPath: string,
  workDir: string,
  prefix: string,
): Promise<{ fullPath: string; cropPath: string } | null> {
  try {
    const fullPath = resolve(workDir, `${prefix}_full.jpg`);
    const cropPath = resolve(workDir, `${prefix}_crop.jpg`);

    // Extract full 16:9 frame from middle of video
    await execFilePromise('ffmpeg', [
      '-ss', '00:00:01', // 1 second in (skip intro)
      '-i', inputPath,
      '-frames:v', '1',
      '-q:v', '2', // High quality JPEG
      '-y', fullPath,
    ], 15_000);

    // Extract center-cropped 9:16 frame from same timestamp
    await execFilePromise('ffmpeg', [
      '-ss', '00:00:01',
      '-i', inputPath,
      '-vf', 'crop=ih*9/16:ih', // Center crop to 9:16 aspect ratio
      '-frames:v', '1',
      '-q:v', '2',
      '-y', cropPath,
    ], 15_000);

    // Validate both files exist
    if (!existsSync(fullPath) || !existsSync(cropPath)) {
      return null;
    }

    return { fullPath, cropPath };
  } catch (err) {
    logger.warn({ err: (err as Error).message, inputPath }, 'Dual thumbnail extraction failed');
    return null;
  }
}

// ── T2I + Ken Burns Fallback ────────────────────────────────────────

async function generateT2IFallback(
  imagePrompt: string,
  targetDurationSec: number,
  workDir: string,
  prefix: string,
  clipIndex: number,
  client: DashScopeClient,
  runId: string,
): Promise<string | null> {
  try {
    const filename = `${prefix}_broll_t2i_${clipIndex}.jpg`;
    const result = await generateImage(client, imagePrompt, workDir, filename, runId);

    const kbPath = resolve(workDir, `${prefix}_broll_kb_${clipIndex}.mp4`);
    await video.kenBurns(result.localPath, kbPath, targetDurationSec, {
      fps: FPS,
      width: WIDTH,
      height: HEIGHT,
      motion: video.selectMotion(clipIndex),
    });

    return kbPath;
  } catch (err) {
    logger.warn({ err: (err as Error).message, clipIndex }, 'T2I + Ken Burns fallback failed');
    return null;
  }
}

// ── Multi-Candidate Types ────────────────────────────────────────────

interface ClipCandidate {
  localPath: string;
  thumbnailPath: string | null;
  thumbnailCropPath: string | null; // For horizontal crop validation (full vs cropped frame)
  orientation: 'vertical' | 'horizontal'; // Native aspect ratio of the source clip
  source: 'youtube' | 'pexels' | 'storyblocks' | 'ai-generated';
  clipId: string | null;  // YouTube video ID or Pexels video ID or Storyblocks video ID
  clipTitle: string | null; // Video title (for logging)
  query: string;
  tier: 'specific' | 'broad';
  acquisitionElapsedMs?: number; // Time taken to download this clip
  startSec?: number;  // AI-selected start timestamp (from smart-timestamp)
  timestampSource?: 'gemini' | 'transcript' | 'vision' | 'fixed';
}

// ── Single Query Download Helper ─────────────────────────────────────

async function tryDownloadClip(
  query: string,
  clipIndex: number,
  tier: 'specific' | 'broad',
  candidateIndex: number,
  orientation: 'vertical' | 'horizontal',
  options: ClipAcquireOptions & { targetDurationSec: number },
  onProgress?: (msg: string) => void,
): Promise<ClipCandidate | null> {
  const { workDir, prefix, timeoutMs = DEFAULT_TIMEOUT_MS, targetDurationSec } = options;
  const uid = randomUUID().slice(0, 8);
  const startTime = Date.now(); // Track acquisition start time

  // YouTube (always vertical 9:16 via yt-dlp native filtering)
  if (orientation === 'vertical') {
    const ytRawPath = resolve(workDir, `${prefix}_cand_yt_${clipIndex}_${candidateIndex}_${uid}.mp4`);
    onProgress?.(`Clip ${clipIndex + 1} (${tier}): Trying YouTube...`);
    const ytResult = await downloadYouTube(query, ytRawPath, timeoutMs);

    if (ytResult.ok && await validateClip(ytRawPath)) {
      const normPath = resolve(workDir, `${prefix}_cand_${clipIndex}_${candidateIndex}.mp4`);
      await normalizeOnly(ytRawPath, normPath);
      await unlink(ytRawPath).catch(() => {});
      if (await validateClip(normPath)) {
        const thumbPath = await extractThumbnail(normPath, workDir, `cand_${clipIndex}_${candidateIndex}`);
        const acquisitionElapsedMs = Date.now() - startTime;
        return { localPath: normPath, thumbnailPath: thumbPath, thumbnailCropPath: null, orientation: 'vertical', source: 'youtube', clipId: ytResult.videoId, clipTitle: ytResult.videoTitle || null, query, tier, acquisitionElapsedMs };
      }
    } else {
      await unlink(ytRawPath).catch(() => {});
    }
  }

  // Storyblocks (if enabled and available)
  if (MULTI_ORIENTATION_ENABLED && STORYBLOCKS_AVAILABLE) {
    const sbRawPath = resolve(workDir, `${prefix}_cand_sb_${clipIndex}_${candidateIndex}_${uid}.mp4`);
    onProgress?.(`Clip ${clipIndex + 1} (${tier}): Trying Storyblocks...`);

    try {
      // Search with appropriate orientation
      const searchFn = orientation === 'vertical' ? searchStoryblocksVertical : searchStoryblocksHorizontal;
      const searchResult = await searchFn(query, targetDurationSec * 0.8, targetDurationSec * 1.2);

      if (searchResult.ok && searchResult.videos.length > 0) {
        const firstVideo = searchResult.videos[0];
        const downloadResult = await downloadStoryblocks({
          videoId: firstVideo.id,
          downloadUrl: firstVideo.downloadUrl,
          destPath: sbRawPath,
          timeoutMs,
        });

        if (downloadResult.ok && await validateClip(sbRawPath)) {
          const normPath = resolve(workDir, `${prefix}_cand_${clipIndex}_${candidateIndex}.mp4`);
          await normalizeOnly(sbRawPath, normPath);
          await unlink(sbRawPath).catch(() => {});
          if (await validateClip(normPath)) {
            const thumbPath = await extractThumbnail(normPath, workDir, `cand_${clipIndex}_${candidateIndex}`);
            const acquisitionElapsedMs = Date.now() - startTime;
            return { localPath: normPath, thumbnailPath: thumbPath, thumbnailCropPath: null, orientation, source: 'storyblocks', clipId: firstVideo.id, clipTitle: firstVideo.title, query, tier, acquisitionElapsedMs };
          }
        } else {
          await unlink(sbRawPath).catch(() => {});
        }
      }
    } catch (err) {
      logger.warn({ err: (err as Error).message, query }, 'Storyblocks download failed');
      await unlink(sbRawPath).catch(() => {});
    }
  }

  // Pexels (pass orientation for correct search)
  const pxRawPath = resolve(workDir, `${prefix}_cand_px_${clipIndex}_${candidateIndex}_${uid}.mp4`);
  onProgress?.(`Clip ${clipIndex + 1} (${tier}): Trying Pexels...`);
  const pexelsOrientation = orientation === 'vertical' ? 'portrait' : 'landscape';
  const pxResult = await downloadPexels(query, pxRawPath, timeoutMs, pexelsOrientation);

  if (pxResult.ok && await validateClip(pxRawPath)) {
    const normPath = resolve(workDir, `${prefix}_cand_${clipIndex}_${candidateIndex}.mp4`);
    await normalizeOnly(pxRawPath, normPath);
    await unlink(pxRawPath).catch(() => {});
    if (await validateClip(normPath)) {
      const thumbPath = await extractThumbnail(normPath, workDir, `cand_${clipIndex}_${candidateIndex}`);
      const acquisitionElapsedMs = Date.now() - startTime;
      return { localPath: normPath, thumbnailPath: thumbPath, thumbnailCropPath: null, orientation, source: 'pexels', clipId: pxResult.videoId, clipTitle: null, query, tier, acquisitionElapsedMs };
    }
  } else {
    await unlink(pxRawPath).catch(() => {});
  }

  return null;
}

// ── Timestamp-Aware Dedup Helper ────────────────────────────────────

/**
 * Check if a video segment overlaps with any already-used segment.
 * Allows the same video at different timestamps (>1s gap).
 */
function isSegmentUsed(
  videoId: string,
  startSec: number,
  durationSec: number,
  usedClipIds: Set<string>,
): boolean {
  const endSec = startSec + durationSec;
  for (const key of usedClipIds) {
    if (!key.includes(':')) {
      // Legacy format (plain videoId) — exact match blocks the whole video
      if (key === videoId) return true;
      continue;
    }
    const colonIdx = key.indexOf(':');
    const usedVideoId = key.slice(0, colonIdx);
    if (usedVideoId !== videoId) continue;
    const [usedStartStr, usedEndStr] = key.slice(colonIdx + 1).split('-');
    const usedStart = Number(usedStartStr);
    const usedEnd = Number(usedEndStr);
    if (isNaN(usedStart) || isNaN(usedEnd)) continue;
    // Reject if segments overlap by more than 1s
    if (startSec < usedEnd - 1 && endSec > usedStart + 1) return true;
  }
  return false;
}

// ── Multi-Candidate Acquisition ──────────────────────────────────────

async function acquireCandidates(
  specificQuery: string,
  broadQuery: string,
  imagePrompt: string,
  clipIndex: number,
  options: ClipAcquireOptions & { targetDurationSec: number },
  deps: { dashScopeClient: DashScopeClient; runId: string; costTracker: VisionCostTracker },
  onProgress?: (msg: string) => void,
  altSpecificQuery?: string,   // tier1_alt from orchestrator
  altBroadQuery?: string,      // tier2_alt from orchestrator
  sceneDialogue?: string,      // for smart timestamp selection
): Promise<ClipCandidate[]> {
  const candidates: ClipCandidate[] = [];
  const { workDir } = options;
  const { costTracker } = deps;

  if (MULTI_ORIENTATION_ENABLED) {
    // 12-candidate acquisition: 2 orientations × 2 tiers × 3 sources (attempted per combo)
    const orientations: Array<'vertical' | 'horizontal'> = ['vertical', 'horizontal'];
    const tiers: Array<'specific' | 'broad'> = ['specific', 'broad'];

    let candidateIndex = 0;

    for (const orientation of orientations) {
      for (const tier of tiers) {
        const query = tier === 'specific' ? specificQuery : broadQuery;

        // Try to download clip (tries YouTube → Storyblocks → Pexels internally)
        const candidate = await tryDownloadClip(
          query, clipIndex, tier, candidateIndex, orientation, options, onProgress
        );

        if (candidate) {
          let isValid = true;

          // Vision validation: detect burned-in captions on YouTube clips
          if (candidate.source === 'youtube' && candidate.thumbnailPath) {
            const validation = await detectBurnedInCaptions(candidate.thumbnailPath, costTracker);
            if (!validation.valid) {
              isValid = false;
              logger.info(
                { clipIndex, candidateIndex, source: candidate.source, orientation, reason: validation.reason },
                'Candidate rejected: burned-in captions detected'
              );
            }
          }

          // Vision validation: validate horizontal crops preserve main subject
          if (candidate.orientation === 'horizontal' && isValid) {
            const dualThumbs = await extractDualThumbnails(
              candidate.localPath, workDir, `cand_${clipIndex}_${candidateIndex}`
            );

            if (dualThumbs) {
              const validation = await validateHorizontalCrop(
                dualThumbs.fullPath, dualThumbs.cropPath, costTracker
              );

              if (!validation.valid) {
                isValid = false;
                logger.info(
                  { clipIndex, candidateIndex, source: candidate.source, orientation, reason: validation.reason },
                  'Candidate rejected: horizontal crop does not preserve subject'
                );
              }

              // Store crop thumbnail path for scoring/debugging
              candidate.thumbnailCropPath = dualThumbs.cropPath;
            }
          }

          // Add to candidates if valid
          if (isValid) {
            candidates.push(candidate);
          } else {
            // Clean up rejected candidate
            await unlink(candidate.localPath).catch(() => {});
            if (candidate.thumbnailPath) await unlink(candidate.thumbnailPath).catch(() => {});
            if (candidate.thumbnailCropPath) await unlink(candidate.thumbnailCropPath).catch(() => {});
          }
        }

        candidateIndex++;
      }
    }
  } else {
    // Multi-result search path: search for 3 video IDs per query, then download selectively.
    // 4 queries × 3 results = up to 12 YouTube candidates, plus Pexels fallbacks.
    const queryPlan: Array<{ query: string; tier: 'specific' | 'broad' }> = [
      { query: specificQuery, tier: 'specific' },
    ];
    if (altSpecificQuery && altSpecificQuery !== specificQuery) {
      queryPlan.push({ query: altSpecificQuery, tier: 'specific' });
    }
    queryPlan.push({ query: broadQuery, tier: 'broad' });
    if (altBroadQuery && altBroadQuery !== broadQuery) {
      queryPlan.push({ query: altBroadQuery, tier: 'broad' });
    }

    const seenClipIds = new Set<string>();
    let candidateIndex = 0;
    const MAX_CANDIDATES = 8; // ytsearch3 × 4 queries = up to 12 raw results; 8 survivors is meaningful scoring

    for (const { query, tier } of queryPlan) {
      if (candidates.length >= MAX_CANDIDATES) break;

      // Step 1: Search for up to 3 video IDs per query (metadata only, fast)
      onProgress?.(`Clip ${clipIndex + 1} (${tier}): Searching YouTube...`);
      const searchResults = await searchYouTubeViaProxy(query, 3);

      if (searchResults.length > 0) {
        // Step 2: Download each result and validate
        for (const { videoId, title } of searchResults) {
          if (candidates.length >= MAX_CANDIDATES) break;

          // Dedup by video ID
          if (seenClipIds.has(videoId)) {
            logger.debug({ clipIndex, query, videoId }, 'Search result deduped — already in candidate pool');
            continue;
          }

          const uid = randomUUID().slice(0, 8);
          const requestId = randomUUID().slice(0, 8);
          const startTime = Date.now();
          const ytRawPath = resolve(workDir, `${options.prefix}_cand_yt_${clipIndex}_${candidateIndex}_${uid}.mp4`);

          // Smart timestamp selection (cascading AI tiers → fixed 5s fallback)
          let clipStartSec = 5;
          let tsSource: TimestampResult['source'] = 'fixed';
          if (SMART_TIMESTAMPS_ENABLED && sceneDialogue) {
            onProgress?.(`Clip ${clipIndex + 1} (${tier}): Selecting timestamp for ${videoId}...`);
            const ts = await selectTimestamp(videoId, sceneDialogue, options.targetDurationSec, query);
            clipStartSec = ts.startSec;
            tsSource = ts.source;
          }

          onProgress?.(`Clip ${clipIndex + 1} (${tier}): Downloading ${videoId} @${clipStartSec}s...`);
          const dlResult = await downloadByVideoId(videoId, ytRawPath, options.targetDurationSec, clipStartSec, requestId);

          if (!dlResult.ok || !(await validateClip(ytRawPath))) {
            await unlink(ytRawPath).catch(() => {});
            continue;
          }

          // Normalize
          const normPath = resolve(workDir, `${options.prefix}_cand_${clipIndex}_${candidateIndex}.mp4`);
          await normalizeOnly(ytRawPath, normPath);
          await unlink(ytRawPath).catch(() => {});

          if (!(await validateClip(normPath))) {
            await unlink(normPath).catch(() => {});
            continue;
          }

          const thumbPath = await extractThumbnail(normPath, workDir, `cand_${clipIndex}_${candidateIndex}`);

          // Caption detection (fail-open)
          if (thumbPath) {
            const captionResult = await detectBurnedInCaptions(thumbPath, costTracker);
            if (!captionResult.valid) {
              logger.info({ clipIndex, query, videoId, reason: captionResult.reason }, 'YouTube clip rejected for captions');
              await unlink(normPath).catch(() => {});
              await unlink(thumbPath).catch(() => {});
              candidateIndex++;
              continue;
            }
          }

          seenClipIds.add(videoId);
          candidates.push({
            localPath: normPath, thumbnailPath: thumbPath, thumbnailCropPath: null,
            orientation: 'vertical', source: 'youtube',
            clipId: videoId, clipTitle: title,
            query, tier, acquisitionElapsedMs: Date.now() - startTime,
            startSec: clipStartSec, timestampSource: tsSource,
          });
          candidateIndex++;
        }
      }

      // If no YouTube results or all rejected, try Pexels for this query
      if (candidates.length === 0 || (searchResults.length > 0 && candidates.filter(c => c.query === query).length === 0)) {
        const pxStartTime = Date.now();
        const pxUid = randomUUID().slice(0, 8);
        const pxRawPath = resolve(workDir, `${options.prefix}_cand_px_${clipIndex}_${candidateIndex}_${pxUid}.mp4`);
        onProgress?.(`Clip ${clipIndex + 1} (${tier}): Trying Pexels...`);
        const pxResult = await downloadPexels(query, pxRawPath, options.timeoutMs || DEFAULT_TIMEOUT_MS, 'portrait');
        if (pxResult.ok && await validateClip(pxRawPath)) {
          const normPath = resolve(workDir, `${options.prefix}_cand_${clipIndex}_${candidateIndex}.mp4`);
          await normalizeOnly(pxRawPath, normPath);
          await unlink(pxRawPath).catch(() => {});
          if (await validateClip(normPath)) {
            const thumbPath = await extractThumbnail(normPath, workDir, `cand_${clipIndex}_${candidateIndex}`);
            const pxCandidate: ClipCandidate = {
              localPath: normPath, thumbnailPath: thumbPath, thumbnailCropPath: null,
              orientation: 'vertical', source: 'pexels',
              clipId: pxResult.videoId || null, clipTitle: null,
              query, tier, acquisitionElapsedMs: Date.now() - pxStartTime,
            };
            if (pxCandidate.clipId) seenClipIds.add(pxCandidate.clipId);
            candidates.push(pxCandidate);
          } else {
            await unlink(normPath).catch(() => {});
          }
        } else {
          await unlink(pxRawPath).catch(() => {});
        }
        candidateIndex++;
      }
    }
  }

  // If no real clips, fall back to T2I
  if (candidates.length === 0) {
    onProgress?.(`Clip ${clipIndex + 1}: Falling back to AI image...`);
    const kbPath = await generateT2IFallback(
      imagePrompt, options.targetDurationSec, options.workDir, options.prefix,
      clipIndex, deps.dashScopeClient, deps.runId,
    );
    if (kbPath) {
      candidates.push({
        localPath: kbPath, thumbnailPath: null, thumbnailCropPath: null, orientation: 'vertical', source: 'ai-generated',
        clipId: null, clipTitle: null, query: imagePrompt, tier: 'broad',
      });
    }
  }

  return candidates;
}

// ── Public: Acquire All Scene Clips (with multi-candidate scoring) ───

export async function acquireSceneClips(
  videoQueries: string[],        // [specific1, specific2, broad1, broad2] (tiered)
  imagePrompts: string[],
  totalDurationSec: number,
  sceneDialogue: string,          // for vision scoring (fallback when no visual brief)
  options: ClipAcquireOptions,
  deps: { dashScopeClient: DashScopeClient; runId: string },
  usedClipIds: Set<string>,       // for cross-scene dedup
  usedCategories: VisualCategory[], // for visual continuity
  onProgress?: (msg: string) => void,
  visualBrief?: SceneVisualBrief, // from visual orchestrator (improves scorer context)
  highlightSnippet?: HighlightSnippet, // pre-downloaded snippet from highlight finder (competes in scoring)
): Promise<{ clipPaths: string[]; totalDurationSec: number; clipLogs: AcquiredClip[]; categories: VisualCategory[]; scoringTokenUsage: { inputTokens: number; outputTokens: number } }> {
  const clipDuration = options.targetDurationSec || DEFAULT_CLIP_DURATION_SEC;
  const numClips = Math.max(1, Math.ceil(totalDurationSec / clipDuration));

  // Initialize vision cost tracker (per-video budget, not per-scene)
  const costTracker = new VisionCostTracker(deps.runId);

  // Split tiered queries: first 2 = specific, last 2 = broad
  const specificQueries = videoQueries.slice(0, 2);
  const broadQueries = videoQueries.slice(2, 4);
  const prompts = padArray(imagePrompts, numClips);

  const clipPaths: string[] = [];
  const clipLogs: AcquiredClip[] = [];
  const newCategories: VisualCategory[] = [];
  const totalScoringTokens = { inputTokens: 0, outputTokens: 0 };

  for (let i = 0; i < numClips; i++) {
    const specific = specificQueries[i % specificQueries.length] || broadQueries[0] || '';
    const broad = broadQueries[i % broadQueries.length] || specificQueries[0] || '';

    // Alt queries (tier1_alt, tier2_alt from orchestrator) used as extra candidates for scoring
    const altSpecific = specificQueries.length > 1
      ? (specificQueries[(i + 1) % specificQueries.length] || '')
      : '';
    const altBroad = broadQueries.length > 1
      ? (broadQueries[(i + 1) % broadQueries.length] || '')
      : '';

    // Use orchestrator's image_prompt_guidance for T2I fallback when available (more relevant than expander's prompt)
    const effectiveImagePrompt = visualBrief?.image_prompt_guidance || prompts[i] || '';

    try {
      // Download up to 8 candidates (specific → alt-specific → broad → alt-broad) or 12 if multi-orientation enabled
      const candidates = await acquireCandidates(
        specific, broad, effectiveImagePrompt, i,
        { ...options, targetDurationSec: clipDuration },
        { ...deps, costTracker }, onProgress,
        altSpecific !== specific ? altSpecific : undefined,
        altBroad !== broad ? altBroad : undefined,
        sceneDialogue,
      );

      // Inject highlight snippet as an extra candidate (first clip slot only)
      if (i === 0 && highlightSnippet && highlightSnippet.localPath && existsSync(highlightSnippet.localPath)) {
        // Use videoId:startSec-endSec as dedup key so multiple scenes can use different timestamps from the same video
        const highlightClipId = `${highlightSnippet.videoId}:${highlightSnippet.startSec}-${highlightSnippet.endSec}`;
        if (!isSegmentUsed(highlightSnippet.videoId, highlightSnippet.startSec, highlightSnippet.endSec - highlightSnippet.startSec, usedClipIds)) {
          const hlThumb = highlightSnippet.thumbnailPath && existsSync(highlightSnippet.thumbnailPath)
            ? highlightSnippet.thumbnailPath
            : await extractThumbnail(highlightSnippet.localPath, options.workDir, `${options.prefix}_hl`);
          candidates.push({
            localPath: highlightSnippet.localPath,
            thumbnailPath: hlThumb,
            thumbnailCropPath: null,
            orientation: 'vertical', // already normalized to 720x1280 by highlight-finder
            source: 'youtube',
            clipId: highlightClipId,
            clipTitle: highlightSnippet.videoTitle,
            query: `highlight:${highlightSnippet.reasoning.slice(0, 60)}`,
            tier: 'specific',
          });
          logger.info(
            { clipIndex: i, videoId: highlightSnippet.videoId, startSec: highlightSnippet.startSec },
            'Injected highlight snippet as scoring candidate',
          );
        }
      }

      if (candidates.length === 0) {
        logger.warn({ clipIndex: i }, 'No candidates acquired for clip');
        continue;
      }

      // Within-scene dedup: remove candidates whose segment overlaps with an already-used one.
      // Cross-scene dedup uses the soft penalty in scoreClips; within-scene must be a hard
      // exclude to prevent identical footage in consecutive clips.
      const filteredCandidates = candidates.filter(c => {
        if (!c.clipId) return true; // T2I fallbacks have no clipId
        const cStart = c.startSec ?? 5;
        return !isSegmentUsed(c.clipId, cStart, clipDuration, usedClipIds);
      });

      // Use filtered list if it has candidates; otherwise fall back to unfiltered
      // (better to reuse a clip than have no clip at all)
      const scoringCandidates = filteredCandidates.length > 0 ? filteredCandidates : candidates;
      if (filteredCandidates.length < candidates.length) {
        logger.info(
          { clipIndex: i, removed: candidates.length - filteredCandidates.length, remaining: filteredCandidates.length },
          'Within-scene dedup: filtered duplicate candidates',
        );
      }

      // Score candidates with vision model (skipped if only 1 candidate)
      const thumbPaths = scoringCandidates.map(c => c.thumbnailPath).filter(Boolean) as string[];
      const candidateClipIds = scoringCandidates.map(c => c.clipId);

      let selectedIdx = 0;
      if (thumbPaths.length >= 2) {
        const candidateTitles = scoringCandidates.map(c => c.clipTitle);
        const result = await scoreClips(
          thumbPaths,
          sceneDialogue,
          [...usedCategories, ...newCategories],
          usedClipIds,
          candidateClipIds,
          visualBrief,
          candidateTitles,
        );
        selectedIdx = result.selectedIndex;

        // Accumulate scoring token usage
        if (result.tokenUsage) {
          totalScoringTokens.inputTokens += result.tokenUsage.inputTokens;
          totalScoringTokens.outputTokens += result.tokenUsage.outputTokens;
        }

        // Track category from scoring
        const selectedScore = result.scores.find(s => s.index === selectedIdx);
        if (selectedScore) {
          newCategories.push(selectedScore.category);
        }
      }

      const selected = scoringCandidates[selectedIdx] || scoringCandidates[0];
      clipPaths.push(selected.localPath);
      clipLogs.push({
        localPath: selected.localPath,
        source: selected.source,
        durationSec: clipDuration,
        videoId: selected.clipId || undefined,
        videoTitle: selected.clipTitle || undefined,
        query: selected.query,
        acquisitionElapsedMs: selected.acquisitionElapsedMs,
        timestampSource: selected.timestampSource,
        startSec: selected.startSec,
      });

      // Track clip segment for cross-scene AND within-scene dedup (timestamp-aware)
      if (selected.clipId) {
        const selStart = selected.startSec ?? 5;
        const selEnd = selStart + clipDuration;
        usedClipIds.add(`${selected.clipId}:${selStart}-${selEnd}`);
      }

      // Cleanup non-selected candidates (from BOTH filtered and original lists)
      const selectedPath = selected.localPath;
      for (const c of candidates) {
        if (c.localPath !== selectedPath) {
          await unlink(c.localPath).catch(() => {});
          if (c.thumbnailPath) await unlink(c.thumbnailPath).catch(() => {});
        }
      }
      // Cleanup selected candidate's thumbnail (no longer needed)
      if (selected.thumbnailPath) await unlink(selected.thumbnailPath).catch(() => {});
    } catch (err) {
      logger.warn({ err: (err as Error).message, clipIndex: i }, 'Clip acquisition threw — skipping');
    }
  }

  // If we got zero clips, this scene has no visuals — callers should handle this
  if (clipPaths.length === 0) {
    logger.error({ prefix: options.prefix }, 'No clips acquired for scene — all sources failed');
  }

  return {
    clipPaths,
    totalDurationSec: clipPaths.length * clipDuration,
    clipLogs,
    categories: newCategories,
    scoringTokenUsage: totalScoringTokens,
  };
}

// ── Helpers ─────────────────────────────────────────────────────────

function padArray(arr: string[], targetLength: number): string[] {
  if (arr.length === 0) return new Array(targetLength).fill('');
  const result = [...arr];
  while (result.length < targetLength) {
    result.push(arr[arr.length - 1]);
  }
  return result;
}

function execFilePromise(
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    execFile(command, args, {
      signal: controller.signal,
      maxBuffer: 10 * 1024 * 1024, // 10MB
    }, (error, stdout, stderr) => {
      clearTimeout(timer);
      if (error) {
        reject(new Error(stderr || error.message));
      } else {
        resolve({ stdout, stderr });
      }
    });
  });
}
