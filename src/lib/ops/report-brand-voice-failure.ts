/**
 * Best-effort alerting for "the client's brand voice did not reach the model".
 *
 * ─── Why this kind exists ───
 *
 * U2 made the lens assembly LOUD: it throws above the derived budget (AE7) rather than truncating,
 * and throws on a row that omits `lens_type` rather than degrading to the six-field reconstruction.
 * But both of the readers that sit on a generation hot path are contractually never-throwing —
 * `loadBrandIdentity` must not block image generation or the agent prompt, and `loadRunLensText`
 * must not strand a paid durable effect over branding. So each one catches.
 *
 * A catch turns a loud failure back into a quiet one. That is the exact shape this whole plan
 * exists to close, arriving one layer up from the fix: the generation succeeds, the piece reads
 * plausibly, and nothing anywhere says the voice was missing. `console.error` is not a surface
 * anyone watches — the recorded refund incident in {@link reportRefundFailure} is this repository's
 * own proof (616 unrefunded generations behind a swallowed, logged error).
 *
 * So the catches stay, and they raise ONE deduplicated, staff-visible `ops_alerts` row instead of
 * only logging. Dedupe is per workspace/run, so a persistently broken lens is one Mission Control
 * row rather than unbounded log spam.
 *
 * Callers invoke this from their ERROR paths only — never for a workspace that legitimately has no
 * lens, which is an ordinary state and not a failure.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { reportOpsAlert } from './report-ops-alert'

export const BRAND_VOICE_FAILURE_KIND = 'brand_voice_failure'

export interface BrandVoiceFailureReport {
  /** Workspace id where available, else the run id — the dedupe key. */
  dedupeKey: string
  /** Human-readable summary shown in the Mission Control panel. */
  message: string
  /** Structured context: the error, the surface, and whichever id the caller could resolve. */
  context?: Record<string, unknown>
}

export async function reportBrandVoiceFailure(
  serviceClient: SupabaseClient,
  report: BrandVoiceFailureReport,
): Promise<void> {
  await reportOpsAlert(serviceClient, {
    kind: BRAND_VOICE_FAILURE_KIND,
    dedupeKey: report.dedupeKey,
    message: report.message,
    context: report.context,
  })
}
