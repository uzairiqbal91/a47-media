import { writeFileSync, readFileSync, unlinkSync } from 'node:fs';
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
const DEFAULT_TIMEOUT_MS = 600_000; // 10 minutes (increased from 3min to prevent orphaned tasks)
const RETRY_DELAY_MS = 5_000;
const CANCEL_RETRY_PAUSE_MS = 10_000; // Wait after cancel before retrying submit

// ── Cross-run task tracking ─────────────────────────────────────────
// Persists the last OmniHuman task ID to disk so we can detect orphaned
// tasks from previous runs that crashed/timed out but are still running
// on BytePlus's side. Without this, PM2 restarts lose all in-memory state
// and the next run blindly submits into a 429.
const TASK_FILE = '/tmp/omnihuman-last-task.json';

interface PersistedTask {
  taskId: string;
  submittedAt: number;
}

function persistTaskId(taskId: string): void {
  try {
    writeFileSync(TASK_FILE, JSON.stringify({ taskId, submittedAt: Date.now() }));
  } catch { /* ignore write errors */ }
}

function clearPersistedTask(): void {
  try { unlinkSync(TASK_FILE); } catch { /* ignore if not exists */ }
}

function readPersistedTask(): PersistedTask | null {
  try {
    const data = readFileSync(TASK_FILE, 'utf-8');
    return JSON.parse(data) as PersistedTask;
  } catch { return null; }
}

// Only check once per process — subsequent calls use the in-process mutex
let previousTaskChecked = false;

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

  // Persist task ID to disk so future runs can detect orphaned tasks
  persistTaskId(taskId);

  logger.info({ taskId }, 'OmniHuman: Task created');
  return taskId;
}

// ── Cancel Task ─────────────────────────────────────────────────────

async function cancelTask(taskId: string): Promise<boolean> {
  try {
    logger.info({ taskId }, 'OmniHuman: Cancelling task');
    const response = await byteplusRequest<{ code: number; message?: string }>(
      'CVCancelTask',
      { req_key: REQ_KEY, task_id: taskId },
    );
    const success = response.code === 10000 || response.code === 0;
    logger.info(
      { taskId, success, code: response.code, message: response.message },
      'OmniHuman: Cancel response',
    );
    return success;
  } catch (err) {
    logger.warn(
      { taskId, error: (err as Error).message },
      'OmniHuman: Cancel request failed (task may have already finished)',
    );
    return false;
  }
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
        clearPersistedTask();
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

// ── Cross-run orphan detection ──────────────────────────────────────
// On the first OmniHuman call in this process, check if a previous run
// left an active task on BytePlus. If so, poll until it finishes before
// submitting anything new. This prevents the 429 loop that occurs when
// PM2 restarts wipe the in-memory mutex but BytePlus still has a task.

async function waitForPreviousTask(pollIntervalMs: number, _timeoutMs: number): Promise<void> {
  if (previousTaskChecked) return;
  previousTaskChecked = true;

  const persisted = readPersistedTask();
  if (!persisted) return;

  const ageMs = Date.now() - persisted.submittedAt;

  logger.info(
    { taskId: persisted.taskId, ageMs: Math.round(ageMs / 1000) + 's' },
    'OmniHuman: Found previous task on disk, checking if still active',
  );

  try {
    const response = await byteplusRequest<PollResponse>('CVGetResult', {
      req_key: REQ_KEY,
      task_id: persisted.taskId,
    });

    const status = response.data?.status;

    if (status === 'done' || status === 'SUCCEEDED' || status === 'FAILED' || status === 'failed') {
      logger.info(
        { taskId: persisted.taskId, status },
        'OmniHuman: Previous task already finished',
      );
      clearPersistedTask();
      return;
    }

    // Task is still running — cancel it to free the slot immediately
    logger.warn(
      { taskId: persisted.taskId, status, ageMs: Math.round(ageMs / 1000) + 's' },
      'OmniHuman: Previous task still active — cancelling to free slot',
    );

    await cancelTask(persisted.taskId);
    // Brief pause to let BytePlus process the cancellation
    await new Promise((r) => setTimeout(r, CANCEL_RETRY_PAUSE_MS));
    clearPersistedTask();
  } catch (err) {
    // Can't reach BytePlus or task not found — try cancel anyway, then proceed
    logger.warn(
      { taskId: persisted.taskId, error: (err as Error).message },
      'OmniHuman: Could not check previous task status, attempting cancel',
    );
    await cancelTask(persisted.taskId);
    await new Promise((r) => setTimeout(r, CANCEL_RETRY_PAUSE_MS));
    clearPersistedTask();
  }
}

// ── Public API ──────────────────────────────────────────────────────

export async function generateOmniHuman(
  params: OmniHumanParams,
  options?: OmniHumanOptions,
): Promise<OmniHumanResult> {
  const maxRetries = options?.maxRetries ?? 3;
  const pollIntervalMs = options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // Check for orphaned task from previous run (only on first call per process)
  await waitForPreviousTask(pollIntervalMs, timeoutMs);

  // Acquire concurrency lock (BytePlus limit: 1 concurrent request)
  const lock = acquireLock();
  await lock.ready;

  try {
    return await attemptGeneration(params, pollIntervalMs, timeoutMs, maxRetries, maxRetries);
  } finally {
    lock.release();
  }
}

// ── Graceful shutdown ───────────────────────────────────────────────
// When PM2 sends SIGINT/SIGTERM, cancel any active OmniHuman task so
// it doesn't block the next process from submitting.
function setupShutdownHandler(): void {
  const handler = async (signal: string) => {
    const persisted = readPersistedTask();
    if (persisted) {
      logger.info(
        { taskId: persisted.taskId, signal },
        'OmniHuman: Shutdown signal — cancelling active task',
      );
      await cancelTask(persisted.taskId);
      clearPersistedTask();
    }
  };
  process.once('SIGINT', () => { handler('SIGINT'); });
  process.once('SIGTERM', () => { handler('SIGTERM'); });
}
setupShutdownHandler();

async function attemptGeneration(
  params: OmniHumanParams,
  pollIntervalMs: number,
  timeoutMs: number,
  retriesLeft: number,
  totalRetries: number,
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
      const errMsg = (error as Error).message;
      const is429 = errMsg.includes('429');
      const isTimeout = errMsg.includes('timed out');

      if (isTimeout) {
        // Our poll timed out but the task may still be running on BytePlus.
        // Cancel it to free the slot, then retry with a fresh task.
        const persisted = readPersistedTask();
        if (persisted) {
          logger.warn(
            { taskId: persisted.taskId },
            'OmniHuman: Poll timed out — cancelling orphaned task before retry',
          );
          await cancelTask(persisted.taskId);
          await new Promise((r) => setTimeout(r, CANCEL_RETRY_PAUSE_MS));
          clearPersistedTask();
        }
      }

      if (is429) {
        // Slot occupied by a task we don't own (e.g. from a crashed previous run).
        // Try to cancel whatever is persisted, then retry after a short pause.
        const persisted = readPersistedTask();
        if (persisted) {
          logger.warn(
            { taskId: persisted.taskId },
            'OmniHuman: 429 — cancelling persisted task to free slot',
          );
          await cancelTask(persisted.taskId);
          clearPersistedTask();
        }
        // Short pause after cancel (not the old 3-7 min backoff)
        const delay = CANCEL_RETRY_PAUSE_MS;
        logger.warn(
          { error: errMsg, retriesLeft, delayMs: delay },
          'OmniHuman: 429 — retrying after cancel + pause',
        );
        await new Promise((r) => setTimeout(r, delay));
        return attemptGeneration(params, pollIntervalMs, timeoutMs, retriesLeft - 1, totalRetries);
      }

      // Non-429 errors: short backoff
      logger.warn(
        { error: errMsg, retriesLeft, delayMs: RETRY_DELAY_MS },
        'OmniHuman: Failed, retrying after delay',
      );
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
      return attemptGeneration(params, pollIntervalMs, timeoutMs, retriesLeft - 1, totalRetries);
    }
    throw error;
  }
}
