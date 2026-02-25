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
import { Readable } from 'node:stream';
import { unlink, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { logger } from '../logger.js';
import type { DashScopeClient } from './dashscope-client.js';
import { generateImage } from './text-to-image.js';
import * as video from './video.js';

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
const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY || '';
const YT_PROXY_URL = process.env.YT_PROXY_URL || '';
const YT_PROXY_SECRET = process.env.YT_PROXY_SECRET || '';
const YT_PROXY_AVAILABLE = Boolean(YT_PROXY_URL && YT_PROXY_SECRET);

// Fast-fail flags (reset per run in acquireSceneClips)
let ytBotBlocked = false;
let ytApiAvailable = !!YOUTUBE_API_KEY;
let ytQuotaExhausted = false;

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

// ── YouTube Data API v3 Response Validation ─────────────────────────

const YouTubeSearchResponseSchema = z.object({
  items: z.array(z.object({
    id: z.object({ videoId: z.string() }),
  })).default([]),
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
  source: 'youtube' | 'pexels' | 'ai-generated';
  durationSec: number;
}

type DownloadResult =
  | { ok: true; videoUrl: string; videoId: string }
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

// ── YouTube Data API v3 Search ───────────────────────────────────────

async function searchYouTube(query: string): Promise<string[]> {
  if (!ytApiAvailable || ytQuotaExhausted) return [];

  try {
    const url = new URL('https://www.googleapis.com/youtube/v3/search');
    url.searchParams.set('part', 'id');
    url.searchParams.set('q', query);
    url.searchParams.set('type', 'video');
    url.searchParams.set('videoEmbeddable', 'true');
    url.searchParams.set('videoDuration', 'short');
    url.searchParams.set('maxResults', '3');
    url.searchParams.set('order', 'relevance');
    url.searchParams.set('safeSearch', 'moderate');
    url.searchParams.set('key', YOUTUBE_API_KEY);

    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(5_000) });

    if (!res.ok) {
      if (res.status === 403) {
        const body = await res.json().catch(() => ({}));
        const reason = (body as { error?: { errors?: Array<{ reason?: string }> } })
          ?.error?.errors?.[0]?.reason;
        if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') {
          ytQuotaExhausted = true;
          logger.warn('YouTube API quota exhausted for today — falling back to Pexels');
        }
      }
      logger.info({ status: res.status }, 'YouTube API search failed');
      return [];
    }

    const parsed = YouTubeSearchResponseSchema.safeParse(await res.json());
    if (!parsed.success) {
      logger.warn({ error: parsed.error.message }, 'YouTube API response validation failed');
      return [];
    }

    const videoIds = parsed.data.items.map(item => item.id.videoId);
    logger.info({ query, resultCount: videoIds.length }, 'YouTube API search completed');
    return videoIds;
  } catch (err) {
    logger.info({ error: (err as Error).message }, 'YouTube API search error');
    return [];
  }
}

// ── GCP Proxy Download ───────────────────────────────────────────────

async function downloadViaProxy(
  videoId: string,
  outputPath: string,
  durationSec: number,
  startSec: number,
  requestId: string,
): Promise<{ ok: true } | { ok: false; error: string; retryable: boolean }> {
  if (!YT_PROXY_AVAILABLE) {
    return { ok: false, error: 'Proxy not configured', retryable: false };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90_000);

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
      const body = await res.json().catch(() => ({})) as {
        error?: string; code?: string; retryable?: boolean;
      };
      // Propagate bot detection from proxy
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

    const fileStream = createWriteStream(outputPath);
    await pipeline(Readable.fromWeb(res.body as never), fileStream);

    const stats = await stat(outputPath);
    if (stats.size < 10_000) {
      await unlink(outputPath).catch(() => {});
      return { ok: false, error: `File too small: ${stats.size}`, retryable: false };
    }

    return { ok: true };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, error: 'Proxy request timed out', retryable: true };
    }
    return { ok: false, error: String(err), retryable: true };
  } finally {
    clearTimeout(timeout);
  }
}

// ── YouTube Download (API search + GCP proxy or local yt-dlp) ────────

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

  // Step 1: Search via YouTube Data API v3
  const videoIds = await searchYouTube(sanitized);
  if (videoIds.length === 0) {
    return { ok: false, error: 'No YouTube results (API search returned empty)' };
  }

  const requestId = randomUUID().slice(0, 8);

  // Step 2: Try each video ID — prefer GCP proxy, fallback to local yt-dlp
  for (const videoId of videoIds) {
    const directUrl = `https://www.youtube.com/watch?v=${videoId}`;

    // 2a: Try GCP proxy first (downloads work from GCP IPs)
    if (YT_PROXY_AVAILABLE && !ytBotBlocked) {
      const proxyResult = await downloadViaProxy(videoId, outputPath, 5, 5, requestId);
      if (proxyResult.ok) {
        logger.info({ videoId, via: 'gcp-proxy' }, 'YouTube clip downloaded via GCP proxy');
        return { ok: true, videoUrl: directUrl, videoId };
      }
      logger.info(
        { videoId, error: proxyResult.error, retryable: proxyResult.retryable },
        'GCP proxy download failed',
      );
      // If not retryable (bot blocked, video unavailable), skip to next videoId
      if (!proxyResult.retryable) continue;
      // If retryable, fall through to local yt-dlp
    }

    // 2b: Fallback to local yt-dlp (may be blocked from datacenter IPs)
    if (!await isYtDlpAvailable()) continue;

    try {
      const args = [
        directUrl,
        '--download-sections', '*0:05-0:10',
        '-f', 'bestvideo[height<=720][ext=mp4]/best[height<=720][ext=mp4]',
        '--quiet', '--no-warnings',
        '--socket-timeout', '15',
        '--retries', '2',
        '--max-filesize', '100M',
        '--js-runtimes', 'node',
        ...(COOKIES_AVAILABLE ? ['--cookies', COOKIES_PATH] : []),
        '-o', outputPath,
      ];
      const { stderr } = await execFilePromise('yt-dlp', args, timeoutMs);

      if (!existsSync(outputPath)) {
        if (stderr && /sign in to confirm|sign in to continue|bot detection|captcha/i.test(stderr)) {
          ytBotBlocked = true;
          logger.warn({ stderr: stderr.slice(0, 300) }, 'YouTube bot detection — skipping YouTube for remaining clips');
          return { ok: false, error: 'Bot detection on direct URL download' };
        }
        logger.info({ videoId, error: stderr?.slice(0, 200) || 'no output file' }, 'yt-dlp failed for video, trying next');
        continue;
      }

      const stats = await stat(outputPath);
      if (stats.size < 10_000) {
        await unlink(outputPath).catch(() => {});
        logger.info({ videoId, size: stats.size }, 'Downloaded file too small, trying next');
        continue;
      }

      logger.info({ videoId, via: 'local-ytdlp' }, 'YouTube clip downloaded successfully');
      return { ok: true, videoUrl: directUrl, videoId };
    } catch (err) {
      logger.info({ videoId, error: (err as Error).message }, 'yt-dlp error, trying next');
      await unlink(outputPath).catch(() => {});
      continue;
    }
  }

  return { ok: false, error: `All ${videoIds.length} YouTube videos failed to download` };
}

// ── Pexels Download ─────────────────────────────────────────────────

async function downloadPexels(
  query: string,
  outputPath: string,
  timeoutMs: number,
): Promise<DownloadResult> {
  const key = process.env.PEXELS_API_KEY;
  if (!key) return { ok: false, error: 'PEXELS_API_KEY not set' };

  const sanitized = sanitizeQuery(query);
  if (!sanitized) return { ok: false, error: 'Empty query after sanitization' };

  try {
    const searchUrl = `${PEXELS_API_URL}?query=${encodeURIComponent(sanitized)}&per_page=3&size=small&orientation=portrait`;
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
    if (downloadUrl.protocol !== 'https:' || !PEXELS_ALLOWED_HOSTS.some((h) => downloadUrl.host.endsWith(h))) {
      return { ok: false, error: `Unexpected download host: ${downloadUrl.host}` };
    }

    const videoRes = await fetch(file.link, {
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!videoRes.ok) return { ok: false, error: `Video download failed: ${videoRes.status}` };

    // Check Content-Length before streaming
    const contentLength = Number(videoRes.headers.get('content-length') || 0);
    if (contentLength > PEXELS_MAX_FILE_BYTES) {
      return { ok: false, error: `File too large: ${Math.round(contentLength / 1024 / 1024)}MB` };
    }

    // Stream to disk instead of buffering in memory
    if (!videoRes.body) return { ok: false, error: 'Empty response body' };
    const fileStream = createWriteStream(outputPath);
    await pipeline(Readable.fromWeb(videoRes.body as never), fileStream);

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

// ── Center-Crop + Normalize (FFmpeg via execFile) ───────────────────

async function cropAndNormalize(
  inputPath: string,
  outputPath: string,
): Promise<void> {
  await execFilePromise('ffmpeg', [
    '-i', inputPath,
    '-vf', 'crop=min(iw\\,ih*9/16):min(ih\\,iw*16/9),scale=720:1280,fps=30',
    '-c:v', 'libx264', '-crf', '23', '-preset', 'fast',
    '-an', // strip audio (muted by default)
    '-y', outputPath,
  ], 60_000);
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

// ── Single Clip Acquisition (cascade: YouTube -> Pexels -> T2I) ─────

async function acquireClip(
  videoQuery: string,
  imagePrompt: string,
  clipIndex: number,
  options: ClipAcquireOptions & { targetDurationSec: number },
  deps: { dashScopeClient: DashScopeClient; runId: string },
  onProgress?: (msg: string) => void,
): Promise<AcquiredClip | null> {
  const { workDir, prefix, targetDurationSec, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const uid = randomUUID().slice(0, 8);

  // 1. Try YouTube
  const ytRawPath = resolve(workDir, `${prefix}_broll_yt_raw_${uid}.mp4`);
  onProgress?.(`Clip ${clipIndex + 1}: Trying YouTube...`);

  const ytResult = await downloadYouTube(videoQuery, ytRawPath, timeoutMs);

  if (ytResult.ok && await validateClip(ytRawPath)) {
    const normPath = resolve(workDir, `${prefix}_broll_clip_${clipIndex}.mp4`);
    await cropAndNormalize(ytRawPath, normPath);
    await unlink(ytRawPath).catch(() => {}); // immediate cleanup

    if (await validateClip(normPath)) {
      logger.info({ clipIndex, source: 'youtube' }, 'Clip acquired from YouTube');
      return { localPath: normPath, source: 'youtube', durationSec: targetDurationSec };
    }
  } else {
    logger.info({ clipIndex, error: ytResult.ok ? 'validation failed' : ytResult.error }, 'YouTube download failed');
    await unlink(ytRawPath).catch(() => {});
  }

  // 2. Try Pexels
  const pxRawPath = resolve(workDir, `${prefix}_broll_px_raw_${uid}.mp4`);
  onProgress?.(`Clip ${clipIndex + 1}: Trying Pexels...`);

  const pxResult = await downloadPexels(videoQuery, pxRawPath, timeoutMs);

  if (pxResult.ok && await validateClip(pxRawPath)) {
    const normPath = resolve(workDir, `${prefix}_broll_clip_${clipIndex}.mp4`);
    await cropAndNormalize(pxRawPath, normPath);
    await unlink(pxRawPath).catch(() => {}); // immediate cleanup

    if (await validateClip(normPath)) {
      logger.info({ clipIndex, source: 'pexels' }, 'Clip acquired from Pexels');
      return { localPath: normPath, source: 'pexels', durationSec: targetDurationSec };
    }
  } else {
    logger.info({ clipIndex, error: pxResult.ok ? 'validation failed' : pxResult.error }, 'Pexels download failed');
    await unlink(pxRawPath).catch(() => {});
  }

  // 3. T2I + Ken Burns fallback
  onProgress?.(`Clip ${clipIndex + 1}: Falling back to AI image...`);

  const kbPath = await generateT2IFallback(
    imagePrompt,
    targetDurationSec,
    workDir,
    prefix,
    clipIndex,
    deps.dashScopeClient,
    deps.runId,
  );

  if (kbPath && await validateClip(kbPath)) {
    logger.info({ clipIndex, source: 'ai-generated' }, 'Clip acquired from T2I + Ken Burns');
    return { localPath: kbPath, source: 'ai-generated', durationSec: targetDurationSec };
  }

  logger.warn({ clipIndex }, 'All clip sources failed');
  return null;
}

// ── Public: Acquire All Scene Clips ─────────────────────────────────

export async function acquireSceneClips(
  videoQueries: string[],
  imagePrompts: string[],
  totalDurationSec: number,
  options: ClipAcquireOptions,
  deps: { dashScopeClient: DashScopeClient; runId: string },
  onProgress?: (msg: string) => void,
): Promise<{ clipPaths: string[]; totalDurationSec: number; clipLogs: AcquiredClip[] }> {
  // Reset per-run flags so new video generations retry YouTube
  ytBotBlocked = false;
  ytQuotaExhausted = false;
  const clipDuration = options.targetDurationSec || DEFAULT_CLIP_DURATION_SEC;
  const numClips = Math.max(1, Math.ceil(totalDurationSec / clipDuration));

  // Ensure we have enough queries/prompts (pad with last item if needed)
  const queries = padArray(videoQueries, numClips);
  const prompts = padArray(imagePrompts, numClips);

  const clipPaths: string[] = [];
  const clipLogs: AcquiredClip[] = [];

  // Download clips with concurrency limit of 3
  // Using manual batching instead of p-limit to avoid extra dependency
  const CONCURRENCY = 3;
  for (let batch = 0; batch < numClips; batch += CONCURRENCY) {
    const batchEnd = Math.min(batch + CONCURRENCY, numClips);
    const batchPromises = [];

    for (let i = batch; i < batchEnd; i++) {
      batchPromises.push(
        acquireClip(queries[i], prompts[i], i, { ...options, targetDurationSec: clipDuration }, deps, onProgress)
          .catch((err) => {
            logger.warn({ err: (err as Error).message, clipIndex: i }, 'Clip acquisition threw — skipping');
            return null;
          }),
      );
    }

    const batchResults = await Promise.all(batchPromises);
    for (const clip of batchResults) {
      if (clip) {
        clipPaths.push(clip.localPath);
        clipLogs.push(clip);
      }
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
