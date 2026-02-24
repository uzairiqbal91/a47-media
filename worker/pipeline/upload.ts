import { readFileSync } from 'node:fs';
import { logger } from '../logger.js';

const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const BUCKET = process.env.SUPABASE_BUCKET || '';

/** Status codes that are safe to retry (transient infrastructure errors) */
const RETRYABLE_STATUS_CODES = new Set([502, 503, 520]);

/** Exponential backoff delays in ms: 5s, 15s, 45s */
const RETRY_DELAYS = [5_000, 15_000, 45_000];

const MAX_RETRIES = RETRY_DELAYS.length;

/**
 * Sleep that respects AbortSignal for graceful shutdown.
 * Resolves after `ms` or rejects with AbortError if signal fires.
 */
function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Upload cancelled', 'AbortError'));
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (signal) {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException('Upload cancelled', 'AbortError'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

/**
 * Upload a local file to Supabase Storage with automatic retry on transient errors.
 *
 * Retries up to 3 times with exponential backoff (5s → 15s → 45s) for
 * 502/503/520 status codes. Non-retryable errors (401, 403, 413, etc.)
 * fail immediately.
 *
 * @param localPath  - Absolute path to the local file
 * @param supabasePath - Storage path within the bucket (e.g. "runs/{id}/final.mp4")
 * @param contentType - MIME type (defaults to "application/octet-stream")
 * @param signal - Optional AbortSignal for graceful shutdown
 * @returns Public URL of the uploaded file
 */
export async function uploadToSupabase(
  localPath: string,
  supabasePath: string,
  contentType: string = 'application/octet-stream',
  signal?: AbortSignal,
): Promise<string> {
  const fileData = readFileSync(localPath);
  const uploadUrl = `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${supabasePath}`;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    // Check for cancellation before each attempt
    if (signal?.aborted) {
      throw new DOMException('Upload cancelled', 'AbortError');
    }

    try {
      const response = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          'Content-Type': contentType,
          'x-upsert': 'true',
        },
        body: fileData,
        signal,
      });

      if (response.ok) {
        const publicUrl = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${supabasePath}`;
        if (attempt > 0) {
          logger.info(
            { supabasePath, attempt: attempt + 1 },
            'Upload succeeded after retry',
          );
        }
        return publicUrl;
      }

      // Check if retryable
      if (RETRYABLE_STATUS_CODES.has(response.status) && attempt < MAX_RETRIES) {
        const delay = RETRY_DELAYS[attempt];
        logger.warn(
          { supabasePath, status: response.status, attempt: attempt + 1, maxRetries: MAX_RETRIES, delayMs: delay },
          `Upload failed with retryable status, retrying in ${delay / 1000}s...`,
        );
        await abortableSleep(delay, signal);
        continue;
      }

      // Non-retryable or final attempt — throw
      const errorBody = await response.text().catch(() => '');
      throw new Error(
        `Upload failed: ${response.status} ${response.statusText}${errorBody ? ` — ${errorBody.slice(0, 200)}` : ''}`
      );
    } catch (err) {
      // Don't retry AbortErrors
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }

      // Network errors (fetch threw) — retry if we have attempts left
      if (attempt < MAX_RETRIES && !(err instanceof Error && err.message.startsWith('Upload failed:'))) {
        const delay = RETRY_DELAYS[attempt];
        logger.warn(
          { supabasePath, error: (err as Error).message, attempt: attempt + 1, maxRetries: MAX_RETRIES, delayMs: delay },
          `Upload network error, retrying in ${delay / 1000}s...`,
        );
        await abortableSleep(delay, signal);
        continue;
      }

      throw err;
    }
  }

  // Should never reach here, but TypeScript needs it
  throw new Error(`Upload failed after ${MAX_RETRIES} retries: ${supabasePath}`);
}
