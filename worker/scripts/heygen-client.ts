/**
 * Standalone HeyGen API client for the comparison script.
 *
 * NOTE: This intentionally duplicates some logic from worker/pipeline/heygen.ts.
 * The production client only supports Engine IV, but this script needs Engine III/IV
 * toggling (useAvatarIvModel flag) for comparison benchmarks. It also adds
 * verifyApiKey(), listTalkingPhotos(), and downloadVideo() which are not needed
 * in the production pipeline.
 *
 * Timeout: 16 minutes (vs 10 min in production) — comparison runs may include
 * slower Engine III generation which can take up to 12 minutes.
 *
 * Endpoints used:
 *   POST /v2/video/generate         — create avatar video
 *   GET  /v1/video_status.get       — poll for completion
 *
 * Auth: x-api-key header
 */

// ── Types ───────────────────────────────────────────────────────────

export interface HeyGenVideoOptions {
  talkingPhotoId: string;
  audioUrl: string;
  useAvatarIvModel: boolean;  // true = Engine IV, false = Engine III
  talkingStyle?: 'expressive' | 'stable';
  superResolution?: boolean;
  width?: number;
  height?: number;
}

export interface HeyGenVideoResult {
  videoId: string;
  videoUrl: string;
  thumbnailUrl?: string;
}

// ── Constants ───────────────────────────────────────────────────────

const BASE_URL = 'https://api.heygen.com';
const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_MAX_WAIT_MS = 960_000; // 16 minutes (200 polls × 5s)

// ── Helpers ─────────────────────────────────────────────────────────

async function heygenFetch(
  apiKey: string,
  method: string,
  path: string,
  body?: Record<string, unknown>,
): Promise<any> {
  const url = `${BASE_URL}${path}`;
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
    throw new Error(`HeyGen ${method} ${path}: non-JSON response (${res.status}): ${text.slice(0, 500)}`);
  }

  if (!res.ok) {
    const errMsg = json?.error?.message || json?.message || text.slice(0, 500);
    throw new Error(`HeyGen ${method} ${path} failed (${res.status}): ${errMsg}`);
  }

  return json;
}

// ── API Functions ───────────────────────────────────────────────────

/**
 * Verify API key is valid by listing avatars (lightweight call).
 */
export async function verifyApiKey(apiKey: string): Promise<boolean> {
  try {
    await heygenFetch(apiKey, 'GET', '/v2/avatars');
    return true;
  } catch {
    return false;
  }
}

/**
 * List available talking photos to find an existing one or verify creation.
 */
export async function listTalkingPhotos(apiKey: string): Promise<any[]> {
  const res = await heygenFetch(apiKey, 'GET', '/v1/talking_photo.list');
  return res?.data || [];
}

/**
 * Generate a video with a talking photo avatar and audio input.
 *
 * Request shape per HeyGen docs:
 *   POST /v2/video/generate
 *   { video_inputs: [{ character, voice, background }], dimension }
 */
export async function generateVideo(
  apiKey: string,
  options: HeyGenVideoOptions,
): Promise<string> {
  const character: Record<string, unknown> = {
    type: 'talking_photo',
    talking_photo_id: options.talkingPhotoId,
    talking_style: options.talkingStyle || 'expressive',
    use_avatar_iv_model: options.useAvatarIvModel,
  };

  if (options.useAvatarIvModel && options.superResolution !== false) {
    character.super_resolution = true;
  }

  const body = {
    video_inputs: [{
      character,
      voice: {
        type: 'audio',
        audio_url: options.audioUrl,
      },
      background: {
        type: 'color',
        value: '#FFFFFF',
      },
    }],
    dimension: {
      width: options.width || 1080,
      height: options.height || 1920,
    },
  };

  const res = await heygenFetch(apiKey, 'POST', '/v2/video/generate', body);
  const videoId = res?.data?.video_id;

  if (!videoId) {
    throw new Error(`HeyGen generate: no video_id in response: ${JSON.stringify(res)}`);
  }

  return videoId;
}

/**
 * Poll video status until completion or timeout.
 *
 * Statuses: pending → processing → completed | failed
 * Logs elapsed time every 30 seconds.
 *
 * Returns { status, videoUrl, thumbnailUrl }
 */
export async function pollVideoStatus(
  apiKey: string,
  videoId: string,
  maxWaitMs = DEFAULT_MAX_WAIT_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
): Promise<HeyGenVideoResult> {
  const start = Date.now();
  let attempts = 0;

  while (Date.now() - start < maxWaitMs) {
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
      console.log(`    [HeyGen] Completed after ${elapsed}s (${attempts} polls)`);
      return {
        videoId,
        videoUrl,
        thumbnailUrl: res.data.thumbnail_url,
      };
    }

    if (status === 'failed') {
      throw new Error(`HeyGen video failed: ${res.data?.error || JSON.stringify(res.data)}`);
    }

    // Log every 30 seconds
    if (attempts % 6 === 0) {
      console.log(`    [HeyGen] Still ${status || 'unknown'}... (${elapsed}s elapsed)`);
    }
  }

  throw new Error(
    `HeyGen poll timed out after ${(maxWaitMs / 1000).toFixed(0)}s (${attempts} polls). ` +
    `Video may still be processing on HeyGen side.`
  );
}

/**
 * Download a video from URL to local file.
 */
export async function downloadVideo(url: string, outputPath: string): Promise<number> {
  const { writeFileSync } = await import('node:fs');
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Download failed (${res.status}): ${url}`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  writeFileSync(outputPath, buffer);
  return buffer.byteLength;
}
