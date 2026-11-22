import type { SupabaseClient } from '@supabase/supabase-js'
import { noteAdAutomationVideoFailed } from '@/lib/automation/ad-video-failed'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { SEEDANCE_EDIT_REFUSAL_MESSAGE } from '@/lib/power-studio/video-extend'
import { adPromptWithoutMusic } from '@/lib/ads/plan-ad'

// Bounded auto-retry for TRANSIENT generation-time failures. A DashScope R2V task
// can fail with InvalidParameter ("Field required: input.media") when it can't
// fetch the reference images mid-generation — the payload is valid and the same
// job succeeds on a fresh attempt (verified). So on a retryable code we re-queue
// the SAME generation row (keeping the charge) for drainPendingJobs to re-submit,
// up to MAX_GEN_RETRIES, before finalizing as failed + refunding.
//
// Only codes we KNOW are transient are retried — never content-moderation /
// copyright / auth (those are deterministic and would just waste attempts).
// Two Seedance 2.5 refusals are resent once with a changed request instead, never as-is: read as an
// edit (ENG-1331) and generated music refused as copyright (ENG-2247), below.
export const RETRYABLE_GEN_CODES = new Set(['InvalidParameter', 'InternalError'])
export const MAX_GEN_RETRIES = 2

/**
 * True when a DashScope failure code is a KNOWN-transient generation error (the SAME model is worth
 * re-attempting). Content-moderation / copyright / auth codes are deterministic and never transient.
 * Exported so poll-time escalation (#398) can gate on it without re-declaring the set.
 */
export function isTransientGenCode(code: string | undefined): boolean {
  return !!code && RETRYABLE_GEN_CODES.has(code)
}

export type FailureOutcome = 'retried' | 'failed'

/**
 * ENG-2247 review: a failure is about ONE provider task. Once a row is resent, a second handler still
 * holding the old task id (poll, webhook, status read) must not fail, refund or resend the new attempt,
 * so every processing→failed/pending write also matches the task that failed. A row with no task id
 * yet keeps the plain status check, so it is never left unfinished.
 */
export function onFailedTask<Q extends { eq: (column: string, value: string) => Q }>(
  query: Q,
  row: { external_task_id?: string | null },
): Q {
  return typeof row.external_task_id === 'string' && row.external_task_id
    ? query.eq('external_task_id', row.external_task_id)
    : query
}

/**
 * Decide whether a failed generation should be re-queued for another attempt or
 * finalized + refunded. CAS-guarded on `status='processing'` so it never races a
 * concurrent reconciler. Returns 'retried' (back to pending, no refund) or
 * 'failed' (terminal, refunded).
 */
export async function reconcileGenerationFailure(
  client: SupabaseClient,
  row: { id: string; credit_cost: number; gen_retry_count?: number | null; external_task_id?: string | null },
  userId: string,
  errorCode: string | undefined,
  errMsg: string,
): Promise<FailureOutcome> {
  const retries = row.gen_retry_count ?? 0
  const retryable = isTransientGenCode(errorCode)

  if (retryable && retries < MAX_GEN_RETRIES) {
    // re-queue the same row (charge kept) for a fresh submit by drainPendingJobs
    const { data: requeued } = await onFailedTask(client
      .from('ai_video_generations')
      .update({ status: 'pending', external_task_id: null, error_message: null, gen_retry_count: retries + 1 })
      .eq('id', row.id)
      .eq('status', 'processing'), row) // CAS: lose to a concurrent reconcile
      .select('id')
      .maybeSingle()
    if (requeued) return 'retried'
    // CAS lost — another handler already moved it; fall through to finalize.
  }

  const { data: finalized } = await onFailedTask(client
    .from('ai_video_generations')
    .update({ status: 'failed', error_message: errMsg })
    .eq('id', row.id)
    .eq('status', 'processing'), row) // CAS
    .select('id')
    .maybeSingle()
  if (finalized) {
    await refundVideoCredits(client, row.id, userId, row.credit_cost, errMsg)
    await noteAdAutomationVideoFailed(client, { generationId: row.id, errorMessage: errMsg })
  }
  return 'failed'
}

/** Marks a row resent as an edit, so the finished video can say why it kept the clip's length. */
export const SEEDANCE_EDIT_RETRY_FLAG = 'seedanceEditRetry'

/**
 * ENG-1331: BytePlus read the prompt as an edit of the clip and refused the length we asked for
 * (a definite refusal, nothing was made). Resend the same Seedance 2.5 row once as an edit, so the
 * video takes the clip's own length and shape. The charge stays as held; the 2.5 settlement never
 * charges above the hold, so a longer video costs the user nothing extra. Draft previews, already
 * resent rows and requests without exactly one clip are left to fail as before.
 */
type SeedanceRefusalRow = {
  id: string
  model: string
  options: unknown
  seedance_draft_role?: string | null
  /** The task that failed. When set, the resend applies only while the row is still on that task. */
  external_task_id?: string | null
}

export async function requeueSeedanceEditRefusal(
  client: SupabaseClient,
  row: SeedanceRefusalRow,
  errMsg: string,
): Promise<boolean> {
  if ((row.model !== 'seedance-2-5' && row.model !== 'seedance-2-5-flash') || row.seedance_draft_role) return false
  if (errMsg !== SEEDANCE_EDIT_REFUSAL_MESSAGE && !/identified your task as video editing/i.test(errMsg)) return false
  const options = row.options && typeof row.options === 'object' ? row.options as Record<string, unknown> : {}
  if (options.omni_reference_task_type === 'edit' || options[SEEDANCE_EDIT_RETRY_FLAG] === true) return false
  const references = Array.isArray(options.references) ? options.references as Array<{ role?: unknown }> : []
  if (references.filter(reference => reference.role === 'reference_video').length !== 1) return false

  const { data: requeued } = await onFailedTask(client
    .from('ai_video_generations')
    .update({
      status: 'pending',
      external_task_id: null,
      error_message: null,
      // Same shape the AI Videos edit sends (ENG-1155): length and ratio follow the clip.
      options: { ...options, duration: -1, ratio: 'adaptive', omni_reference_task_type: 'edit', [SEEDANCE_EDIT_RETRY_FLAG]: true },
    })
    .eq('id', row.id)
    .eq('status', 'processing'), row)
    .select('id')
    .maybeSingle()
  return Boolean(requeued)
}

/** Marks a row resent without its music after a copyright refusal (ENG-2247), so it is resent only once. */
export const SEEDANCE_COPYRIGHT_RETRY_FLAG = 'seedanceCopyrightRetry'

/** The prompt as first asked for, kept on a row resent without its music. */
export const SEEDANCE_COPYRIGHT_ORIGINAL_PROMPT = 'promptBeforeCopyrightRetry'

/**
 * BytePlus's refusal of a finished video's generated sound: "The request failed because the output
 * audio may be related to copyright restrictions." The same phrase `categorizeVideoError` keys on. A
 * refusal of an input or reference audio is not this, and dropping the music would not fix it.
 */
export const SEEDANCE_OUTPUT_AUDIO_COPYRIGHT = 'output audio may be related to copyright'

export function isSeedanceAudioCopyrightRefusal(errMsg: string): boolean {
  return errMsg.toLowerCase().includes(SEEDANCE_OUTPUT_AUDIO_COPYRIGHT)
}

/**
 * ENG-2247: BytePlus refused an ad video because its generated music "may be related to copyright". The
 * same prompt passes or fails by chance, but the detailed music line makes a refusal far more likely.
 * Resend the same Seedance 2.5 row once with the music taken out of its sound line (natural sound and
 * the hook's sound effect stay), so a Reel automation still gets its video. Like ENG-1331, the charge
 * stays as held and nothing new is charged: the 2.5 settlement never charges above the hold. Only ad
 * prompts are changed; any other prompt, a draft preview or a row already resent fails as before.
 */
export async function requeueSeedanceCopyrightRefusal(
  client: SupabaseClient,
  row: SeedanceRefusalRow,
  errMsg: string,
): Promise<boolean> {
  if ((row.model !== 'seedance-2-5' && row.model !== 'seedance-2-5-flash') || row.seedance_draft_role) return false
  if (!isSeedanceAudioCopyrightRefusal(errMsg)) return false
  const options = row.options && typeof row.options === 'object' ? row.options as Record<string, unknown> : {}
  if (options[SEEDANCE_COPYRIGHT_RETRY_FLAG] === true) return false

  const { data: current } = await client
    .from('ai_video_generations')
    .select('prompt')
    .eq('id', row.id)
    .maybeSingle()
  const original = typeof current?.prompt === 'string' ? current.prompt : null
  const prompt = original ? adPromptWithoutMusic(original) : null
  if (!original || !prompt) return false

  const { data: requeued } = await onFailedTask(client
    .from('ai_video_generations')
    .update({
      status: 'pending',
      external_task_id: null,
      error_message: null,
      prompt,
      // The library and "reuse prompt" can still show what was asked for (ENG-2247 review).
      options: { ...options, [SEEDANCE_COPYRIGHT_RETRY_FLAG]: true, [SEEDANCE_COPYRIGHT_ORIGINAL_PROMPT]: original },
    })
    .eq('id', row.id)
    .eq('status', 'processing'), row)
    .select('id')
    .maybeSingle()
  return Boolean(requeued)
}

/** A Seedance 2.5 refusal that is resent once instead of failing: read as an edit (ENG-1331), or its music (ENG-2247). */
export async function requeueSeedanceRefusal(
  client: SupabaseClient,
  row: SeedanceRefusalRow,
  errMsg: string,
): Promise<boolean> {
  return await requeueSeedanceEditRefusal(client, row, errMsg)
    || await requeueSeedanceCopyrightRefusal(client, row, errMsg)
}
