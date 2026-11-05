/**
 * ENG-1908 (prod, 5 Nov, piece b03121a3: a Fix-slides repaint painted slide 2 in 27 s, then its PNG
 * upload returned "HTTP 504 error" twice in a row; the slide was treated as a failed paint, rescued as a
 * template, and the whole repaint ran out of time and was thrown away) — a storage upload that fails on
 * the server's side (a 5xx, a gateway timeout, a dropped connection) is tried again once, after a short
 * wait, before the caller treats it as failed. A refusal (4xx: too big, bad type, no access) is not.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

type UploadBody = Parameters<ReturnType<SupabaseClient['storage']['from']>['upload']>[1]
type UploadOptions = Parameters<ReturnType<SupabaseClient['storage']['from']>['upload']>[2]

/** Whether a storage error is the server's own failure, worth one more try. PURE. */
export function isRetryableStorageError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const e = error as { status?: unknown; statusCode?: unknown; message?: unknown }
  const status = Number(e.status ?? e.statusCode)
  if (Number.isFinite(status) && status >= 500) return true
  if (Number.isFinite(status) && status >= 400) return false
  const message = typeof e.message === 'string' ? e.message : ''
  return /\b5\d\d\b|gateway|timed? ?out|timeout|fetch failed|socket hang up|ECONNRESET|ETIMEDOUT|EPIPE/i.test(message)
}

/** The wait before the one retry: long enough for a gateway blip, short against a render's slot. */
export const STORAGE_UPLOAD_RETRY_WAIT_MS = 1_500

/**
 * `bucket.upload(path, body, options)` with one retry on a server-side failure. Resolves like the
 * client's own upload (`{ error }`); never throws for a storage error. `wait` is injectable for tests.
 */
export async function uploadWithRetry(
  client: Pick<SupabaseClient, 'storage'>,
  bucket: string,
  path: string,
  body: UploadBody,
  options: UploadOptions,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<{ error: { message: string } | null; retried: boolean }> {
  const first = await client.storage.from(bucket).upload(path, body, options)
  if (!first.error || !isRetryableStorageError(first.error)) return { error: first.error ?? null, retried: false }
  console.warn('[storage] upload failed on the server side; trying once more', { bucket, path, error: first.error.message })
  await wait(STORAGE_UPLOAD_RETRY_WAIT_MS)
  const second = await client.storage.from(bucket).upload(path, body, options)
  return { error: second.error ?? null, retried: true }
}
