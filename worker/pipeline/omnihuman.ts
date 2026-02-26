import { signRequest } from './byteplus-signer.js';
import { logger } from '../logger.js';

// ── BytePlus OmniHuman 1.5 — Audio-Driven Talking Head ─────────────
// Replaces DashScope wan2.6-i2v for on-cam presenter clips.
// API: https://docs.byteplus.com/en/docs/byteplus-vision/omnihuman1_5overview

const BASE_URL = 'https://cv.byteplusapi.com';
const SERVICE = 'cv';
const REGION = 'ap-singapore-1';
const API_VERSION = '2024-06-06';
const REQ_KEY = 'realman_avatar_picture_omni15_cv';

const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_TIMEOUT_MS = 180_000;
const RETRY_DELAY_MS = 5_000;

// ── Concurrency guard ───────────────────────────────────────────────
// BytePlus allows only 1 concurrent OmniHuman request. Simple async mutex.
let pendingLock: Promise<void> = Promise.resolve();

function acquireLock(): { release: () => void; ready: Promise<void> } {
  let release: () => void;
  const next = new Promise<void>((resolve) => { release = resolve; });
  const ready = pendingLock;
  pendingLock = next;
  return { release: release!, ready };
}

// ── Types ───────────────────────────────────────────────────────────

export interface OmniHumanParams {
  imageUrl: string;     // Presenter composite (public Supabase URL)
  audioUrl: string;     // TTS on-cam audio (public Supabase URL)
  resolution?: number;  // 720 (default) or 1080
}

export interface OmniHumanResult {
  taskId: string;
  videoUrl: string;
  elapsedMs: number;
}

interface OmniHumanOptions {
  maxRetries?: number;
  pollIntervalMs?: number;
  timeoutMs?: number;
}

// ── Helpers ─────────────────────────────────────────────────────────

function getCredentials(): { ak: string; sk: string } {
  const ak = process.env.BYTEPLUS_AK;
  const sk = process.env.BYTEPLUS_SK;
  if (!ak || !sk) {
    throw new Error('Missing BYTEPLUS_AK or BYTEPLUS_SK environment variables');
  }
  return { ak, sk };
}

async function byteplusRequest<T>(
  action: string,
  body: Record<string, unknown>,
  timeoutMs = 30_000,
): Promise<T> {
  const { ak, sk } = getCredentials();
  const url = `${BASE_URL}/?Action=${action}&Version=${API_VERSION}`;
  const bodyStr = JSON.stringify(body);

  const signedHeaders = signRequest({
    method: 'POST',
    url,
    headers: {
      'Content-Type': 'application/json',
      'Service': SERVICE,
      'Region': REGION,
    },
    body: bodyStr,
    ak,
    sk,
    service: SERVICE,
    region: REGION,
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: signedHeaders,
      body: bodyStr,
      signal: controller.signal,
    });

    clearTimeout(timeout);

    const text = await response.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`BytePlus ${action}: non-JSON response (${response.status}): ${text.slice(0, 500)}`);
    }

    if (!response.ok) {
      throw new Error(`BytePlus ${action} failed: ${response.status} - ${json?.message || text.slice(0, 500)}`);
    }

    return json as T;
  } catch (error) {
    clearTimeout(timeout);
    throw error;
  }
}

// ── Submit Task ─────────────────────────────────────────────────────

interface SubmitResponse {
  code: number;
  message?: string;
  request_id?: string;
  data?: {
    task_id?: string;
  };
}

async function submitTask(params: OmniHumanParams): Promise<string> {
  const body: Record<string, unknown> = {
    req_key: REQ_KEY,
    image_url: params.imageUrl,
    audio_url: params.audioUrl,
  };
  if (params.resolution) {
    body.output_resolution = params.resolution;
  }

  logger.info(
    { imageUrl: params.imageUrl, resolution: params.resolution || 720 },
    'OmniHuman: Submitting task',
  );

  const response = await byteplusRequest<SubmitResponse>('CVSubmitTask', body);

  if (response.code !== 10000 && response.code !== 0) {
    throw new Error(`OmniHuman submit failed: code=${response.code}, message=${response.message}`);
  }

  const taskId = response.data?.task_id;
  if (!taskId) {
    throw new Error(`OmniHuman submit: no task_id in response: ${JSON.stringify(response)}`);
  }

  logger.info({ taskId }, 'OmniHuman: Task created');
  return taskId;
}

// ── Poll for Result ─────────────────────────────────────────────────

interface PollResponse {
  code: number;
  message?: string;
  data?: {
    task_id?: string;
    status?: string;
    video_url?: string;
    resp_data?: string;       // Some endpoints return nested JSON string
  };
}

async function pollResult(
  taskId: string,
  pollIntervalMs: number,
  timeoutMs: number,
): Promise<string> {
  const start = Date.now();
  let attempts = 0;

  while (Date.now() - start < timeoutMs) {
    attempts++;
    await new Promise((r) => setTimeout(r, pollIntervalMs));

    const response = await byteplusRequest<PollResponse>('CVGetResult', {
      req_key: REQ_KEY,
      task_id: taskId,
    });

    const status = response.data?.status;

    // Check for failure
    if (status === 'FAILED' || status === 'failed') {
      throw new Error(`OmniHuman task failed: ${response.message || JSON.stringify(response.data)}`);
    }

    // Check for completion — extract video URL
    if (status === 'done' || status === 'SUCCEEDED') {
      let videoUrl = response.data?.video_url;

      if (!videoUrl && response.data?.resp_data) {
        try {
          const respData = JSON.parse(response.data.resp_data);
          videoUrl = respData.video_url || respData.output?.video_url;
        } catch { /* resp_data not JSON, ignore */ }
      }

      if (videoUrl) {
        logger.info({ taskId, attempts, elapsed: Date.now() - start }, 'OmniHuman: Task completed');
        return videoUrl;
      }
    }

    // Still processing (generating, running, not_found, etc.) — log periodically
    if (attempts % 6 === 0) {
      logger.debug(
        { taskId, attempts, elapsed: Date.now() - start, status },
        'OmniHuman: Still processing',
      );
    }
  }

  throw new Error(`OmniHuman task timed out after ${timeoutMs}ms (${attempts} polls)`);
}

// ── Public API ──────────────────────────────────────────────────────

export async function generateOmniHuman(
  params: OmniHumanParams,
  options?: OmniHumanOptions,
): Promise<OmniHumanResult> {
  const maxRetries = options?.maxRetries ?? 1;
  const pollIntervalMs = options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // Acquire concurrency lock (BytePlus limit: 1 concurrent request)
  const lock = acquireLock();
  await lock.ready;

  try {
    return await attemptGeneration(params, pollIntervalMs, timeoutMs, maxRetries);
  } finally {
    lock.release();
  }
}

async function attemptGeneration(
  params: OmniHumanParams,
  pollIntervalMs: number,
  timeoutMs: number,
  retriesLeft: number,
): Promise<OmniHumanResult> {
  const start = Date.now();

  try {
    const taskId = await submitTask(params);
    const videoUrl = await pollResult(taskId, pollIntervalMs, timeoutMs);

    return {
      taskId,
      videoUrl,
      elapsedMs: Date.now() - start,
    };
  } catch (error) {
    if (retriesLeft > 0) {
      logger.warn(
        { error: (error as Error).message, retriesLeft },
        'OmniHuman: Failed, retrying after delay',
      );
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
      return attemptGeneration(params, pollIntervalMs, timeoutMs, retriesLeft - 1);
    }
    throw error;
  }
}
