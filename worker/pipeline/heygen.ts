// ── HeyGen Engine IV — Audio-Driven Talking Head ─────────────────
// Replaces OmniHuman 1.5 as primary presenter I2V provider.
// API: https://docs.heygen.com/reference
//
// Key differences from OmniHuman:
//   - No concurrency limit (no mutex needed)
//   - Simple x-api-key auth (no HMAC signing)
//   - Uses pre-uploaded talking_photo_id (not image URL)
//   - Outputs native 1080x1920 portrait video
//
// Photo upload flow (v2):
//   1. Upload image → POST upload.heygen.com/v1/asset → get image_key
//   2. Create avatar group → POST /v2/photo_avatar/avatar_group/create → get talking_photo_id
//   3. Poll status until "completed"
//   4. Use talking_photo_id in /v2/video/generate
//
// Note: AV4 endpoint (/v2/video/av4/generate) only supports text+voice_id,
// not raw audio input. We use /v2/video/generate with voice.type='audio'
// since our pipeline provides pre-generated TTS audio.

import { logger } from '../logger.js';

const HEYGEN_API_BASE = 'https://api.heygen.com';
const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_TIMEOUT_MS = 600_000; // 10 minutes
const LOG_INTERVAL_POLLS = 6; // Log every 30s (6 polls × 5s)

// ── Types ───────────────────────────────────────────────────────────

export interface HeyGenParams {
  talkingPhotoId: string; // Pre-uploaded HeyGen talking photo ID
  audioUrl: string;       // Public URL to TTS audio (WAV or MP3)
  width?: number;         // Default 1080
  height?: number;        // Default 1920
}

export interface HeyGenResult {
  taskId: string;   // HeyGen video_id
  videoUrl: string;
  elapsedMs: number;
}

interface HeyGenOptions {
  maxRetries?: number;
  pollIntervalMs?: number;
  timeoutMs?: number;
}

// ── Error with status code for fallback classification ──────────────

class HeyGenApiError extends Error {
  statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'HeyGenApiError';
    this.statusCode = statusCode;
  }
}

// ── HTTP helper ─────────────────────────────────────────────────────

async function heygenFetch(
  apiKey: string,
  method: string,
  path: string,
  body?: Record<string, unknown>,
): Promise<any> {
  const url = `${HEYGEN_API_BASE}${path}`;
  const res = await fetch(url, {
    method,
    headers: {
      'x-api-key': apiKey,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new HeyGenApiError(
      `HeyGen ${method} ${path}: non-JSON response (${res.status}): ${text.slice(0, 500)}`,
      res.status,
    );
  }

  if (!res.ok) {
    const errMsg = json?.error?.message || json?.message || text.slice(0, 500);
    throw new HeyGenApiError(
      `HeyGen ${method} ${path} failed (${res.status}): ${errMsg}`,
      res.status,
    );
  }

  return json;
}

// ── Submit video generation ─────────────────────────────────────────

async function submitVideo(apiKey: string, params: HeyGenParams): Promise<string> {
  const body = {
    video_inputs: [{
      character: {
        type: 'talking_photo',
        talking_photo_id: params.talkingPhotoId,
        talking_style: 'expressive',
        use_avatar_iv_model: true,
        super_resolution: true,
      },
      voice: {
        type: 'audio',
        audio_url: params.audioUrl,
      },
      background: {
        type: 'color',
        value: '#FFFFFF',
      },
    }],
    dimension: {
      width: params.width ?? 1080,
      height: params.height ?? 1920,
    },
  };

  const res = await heygenFetch(apiKey, 'POST', '/v2/video/generate', body);
  const videoId = res?.data?.video_id;

  if (!videoId) {
    throw new Error(`HeyGen generate: no video_id in response: ${JSON.stringify(res)}`);
  }

  return videoId;
}

// ── Poll for completion ─────────────────────────────────────────────

async function pollStatus(
  apiKey: string,
  videoId: string,
  pollIntervalMs: number,
  timeoutMs: number,
): Promise<string> {
  const start = Date.now();
  let attempts = 0;

  while (Date.now() - start < timeoutMs) {
    attempts++;
    await new Promise((r) => setTimeout(r, pollIntervalMs));

    const res = await heygenFetch(
      apiKey,
      'GET',
      `/v1/video_status.get?video_id=${encodeURIComponent(videoId)}`,
    );

    const status = res?.data?.status;
    const elapsed = ((Date.now() - start) / 1000).toFixed(0);

    if (status === 'completed') {
      const videoUrl = res.data.video_url;
      if (!videoUrl) {
        throw new Error(`HeyGen: status=completed but no video_url: ${JSON.stringify(res.data)}`);
      }
      logger.info({ videoId, elapsed, attempts }, `HeyGen completed after ${elapsed}s`);
      return videoUrl;
    }

    if (status === 'failed') {
      throw new Error(`HeyGen video failed: ${res.data?.error || JSON.stringify(res.data)}`);
    }

    // Log progress periodically
    if (attempts % LOG_INTERVAL_POLLS === 0) {
      logger.info({ videoId, status, elapsed }, `HeyGen still ${status || 'unknown'}...`);
    }
  }

  throw new Error(
    `HeyGen poll timed out after ${(timeoutMs / 1000).toFixed(0)}s (${attempts} polls). ` +
    `Video ${videoId} may still be processing on HeyGen side.`,
  );
}

// ── Main export ─────────────────────────────────────────────────────

/**
 * Generate a talking-head video using HeyGen Engine IV.
 *
 * Flow: submit → poll (5s interval, 10min timeout) → return video URL.
 * Retries 429/5xx with exponential backoff. Throws immediately on 401/402/403.
 */
export async function generateHeyGen(
  params: HeyGenParams,
  options?: HeyGenOptions,
): Promise<HeyGenResult> {
  const apiKey = process.env.HEYGEN_API_KEY;
  if (!apiKey) throw new Error('HEYGEN_API_KEY environment variable not set');

  const maxRetries = options?.maxRetries ?? 3;
  const pollInterval = options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const timeout = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const RETRY_DELAYS = [5_000, 10_000, 20_000];
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const start = Date.now();

      logger.info(
        { talkingPhotoId: params.talkingPhotoId, attempt: attempt > 0 ? attempt : undefined },
        'HeyGen: submitting video',
      );

      const videoId = await submitVideo(apiKey, params);
      logger.info({ videoId }, 'HeyGen: video submitted, polling for completion');

      const videoUrl = await pollStatus(apiKey, videoId, pollInterval, timeout);
      const elapsedMs = Date.now() - start;

      return { taskId: videoId, videoUrl, elapsedMs };
    } catch (err: any) {
      lastError = err;

      // Non-retryable: auth/billing errors — throw immediately
      if (err instanceof HeyGenApiError && [401, 402, 403].includes(err.statusCode)) {
        throw err;
      }

      // Retryable: 429, 5xx, network errors
      if (attempt < maxRetries) {
        const delay = RETRY_DELAYS[attempt] ?? 20_000;
        logger.warn(
          { err: err.message, attempt: attempt + 1, maxRetries, delayMs: delay },
          `HeyGen: retrying after error in ${delay / 1000}s...`,
        );
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
    }
  }

  throw lastError || new Error('HeyGen: exhausted retries with no result');
}

// ── Photo Upload & Avatar Group Creation ────────────────────────────

export interface UploadPhotoResult {
  imageKey: string;
  talkingPhotoId: string;
}

/**
 * Upload a portrait image to HeyGen and create a talking photo avatar group.
 *
 * Flow: upload binary → create avatar group → poll until "completed" → return IDs.
 * Use the returned `talkingPhotoId` in env var HEYGEN_PHOTO_ID_ALI / HEYGEN_PHOTO_ID_AISHA.
 */
export async function uploadTalkingPhoto(
  imageBuffer: Buffer,
  name: string,
  contentType = 'image/png',
): Promise<UploadPhotoResult> {
  const apiKey = process.env.HEYGEN_API_KEY;
  if (!apiKey) throw new Error('HEYGEN_API_KEY environment variable not set');

  // Step 1: Upload image to HeyGen asset store
  logger.info({ name, size: imageBuffer.length }, 'HeyGen: uploading photo asset');
  const uploadRes = await fetch('https://upload.heygen.com/v1/asset', {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'Content-Type': contentType,
    },
    body: imageBuffer,
  });

  const uploadText = await uploadRes.text();
  let uploadJson: any;
  try { uploadJson = JSON.parse(uploadText); } catch {
    throw new Error(`HeyGen upload: non-JSON response (${uploadRes.status}): ${uploadText.slice(0, 500)}`);
  }
  if (uploadJson.code !== 100) {
    throw new Error(`HeyGen upload failed: ${JSON.stringify(uploadJson)}`);
  }

  const imageKey = uploadJson.data.image_key;
  logger.info({ imageKey }, 'HeyGen: image uploaded');

  // Step 2: Create avatar group from uploaded image
  const createRes = await heygenFetch(apiKey, 'POST', '/v2/photo_avatar/avatar_group/create', {
    image_key: imageKey,
    name,
  });

  const talkingPhotoId = createRes?.data?.id;
  if (!talkingPhotoId) {
    throw new Error(`HeyGen avatar group: no id in response: ${JSON.stringify(createRes)}`);
  }
  logger.info({ talkingPhotoId }, 'HeyGen: avatar group created, waiting for processing');

  // Step 3: Poll until status is "completed"
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 2_000));
    const statusRes = await heygenFetch(apiKey, 'GET', `/v2/photo_avatar/${talkingPhotoId}`);
    const status = statusRes?.data?.status;
    if (status === 'completed') {
      logger.info({ talkingPhotoId, imageKey }, 'HeyGen: photo avatar ready');
      return { imageKey, talkingPhotoId };
    }
    if (status === 'failed') {
      throw new Error(`HeyGen photo avatar processing failed: ${JSON.stringify(statusRes.data)}`);
    }
  }

  throw new Error(`HeyGen photo avatar processing timed out for ${talkingPhotoId}`);
}
