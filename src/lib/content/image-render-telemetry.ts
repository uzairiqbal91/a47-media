/**
 * #347 — shared classification + telemetry for the graphic renderers. It was written for two
 * callers; `render-native-graphic.ts` has since been deleted (it had no callers of its own), so the
 * live consumers are `infographic-image.ts` and the carousel renderers under `render-*-carousel.ts`.
 *
 * The bug it closes: the deleted `renderNativeSlide` had a BLANKET retry — a Seedream moderation refusal was
 * retried 3× pointlessly (money spent, same refusal), and on final failure a slide vanished from
 * `generated_image_urls` with only a console line nobody watches. Now: classify the failure, retry
 * only transients, and on final failure write a deduplicated `slide_render_failure` alert to
 * `ops_alerts` (staff-visible in Mission Control) so a dropped slide is never silent.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

export const SLIDE_RENDER_FAILURE_KIND = 'slide_render_failure'

export type ImageRenderErrorClass = 'moderation' | 'transient' | 'permanent'

/** The moderation-error family thrown by `generateSingleImage`. BytePlus moderation always arrives
 *  as a 400 whose code carries a Sensitive/risk/IPInfringement marker
 *  (InputTextSensitiveContentDetected, OutputImageSensitiveContentDetected, …); plain parameter 400s
 *  do not. Both conjuncts are load-bearing: the 400 gate keeps 429/5xx retryable faults out, the
 *  marker keeps InvalidParameter out. (Moved here from infographic-image.ts, re-exported there.) */
export function isSeedreamModerationError(message: string): boolean {
  return (
    message.includes('Seedream API error 400') &&
    /sensitive|risk|moderation|IPInfringement/i.test(message)
  )
}

/**
 * Classify a render failure so the caller retries ONLY transient blips.
 *
 *   - moderation → a content-safety refusal. Deterministic: retrying spends money and changes
 *     nothing. Never retried.
 *   - transient → a CDN/network/storage blip or an exhausted upstream 429/5xx. Worth a retry.
 *     (`generateSingleImage` already retries 429/5xx internally, so by the time one escapes it is
 *     "exhausted" — still classified transient for the slide-level retry + honest telemetry.)
 *   - permanent → a bad-parameter 400, an SSRF block, an empty response — retrying won't help.
 */
export function classifyImageRenderError(message: string): ImageRenderErrorClass {
  if (isSeedreamModerationError(message)) return 'moderation'
  const m = message.toLowerCase()
  if (
    m.includes('max retries exceeded') ||
    m.includes('download failed') ||
    m.includes('upload failed') ||
    m.includes('fetch failed') ||
    m.includes('network') ||
    m.includes('timeout') ||
    m.includes('timed out') ||
    m.includes('etimedout') ||
    m.includes('econnreset') ||
    m.includes('enotfound') ||
    m.includes('socket') ||
    m.includes('aborted') ||
    m.includes('route deadline') ||
    /seedream api error (429|5\d\d)/.test(m)
  ) {
    return 'transient'
  }
  return 'permanent'
}

export interface SlideRenderFailureInput {
  /** Stable dedupe key within the kind — `${runId}:${slideIndex}` for a carousel slide, the storage
   *  path for a single infographic. A still-failing render increments one row, never stacks. */
  dedupeKey: string
  /** Human label for the alert message, e.g. `run <id> slide 3` or `infographic <path>`. */
  label: string
  /** Attempts made before giving up (1 = failed on the first try, no retries). */
  attempts: number
  errorClass: ImageRenderErrorClass
  message: string
  /** Extra structured context merged into the alert (runId, slideIndex, workspace, …). */
  context?: Record<string, unknown>
}

/** Best-effort — never throws, never changes the caller's behavior (mirrors reportRefundFailure). */
export async function reportSlideRenderFailure(
  serviceClient: SupabaseClient,
  input: SlideRenderFailureInput,
): Promise<void> {
  await reportOpsAlert(serviceClient, {
    kind: SLIDE_RENDER_FAILURE_KIND,
    dedupeKey: input.dedupeKey,
    message: `Graphic render failed (${input.label}) — ${input.errorClass}: ${input.message.slice(0, 200)}`,
    context: {
      attempts: input.attempts,
      errorClass: input.errorClass,
      error: input.message.slice(0, 500),
      ...(input.context ?? {}),
    },
  })
}
