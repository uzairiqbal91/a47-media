import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-1335 — a video submit whose outcome we do not know.
 *
 * A submit that times out, or whose connection drops after the request was sent, may still have
 * created a job at the provider. Failing and refunding it lets the provider render and bill a video
 * nobody receives, and invites a duplicate retry (critical-invariants: unknown external effects are
 * observed or escalated, never failed or refunded automatically).
 *
 * Such a row stays `processing` with this marker in `options` and no `external_task_id`. Every
 * reader that treats `processing` as in flight (cards, polling, slot counts, promote guards) keeps
 * working unchanged. The stale sweepers and cancel skip it; the queue cron's settle step resolves
 * it: adopt the provider's task, fail and refund once when the provider has no job, or alert ops.
 */

export const SUBMIT_INDETERMINATE_KEY = 'submitIndeterminate'

/** BytePlus keeps task history for 7 days. After that only a person can settle a flagged submit. */
export const SUBMIT_LOOKUP_HORIZON_MS = 7 * 24 * 60 * 60 * 1000

/** PostgREST path of the ops-alert stamp. Null until the row has been handed to a person. */
export const SUBMIT_ALERTED_AT = `options->${SUBMIT_INDETERMINATE_KEY}->>alertedAt`

/**
 * Flagged rows the settle step has not handed to ops yet. Already-alerted rows stay out of this
 * read so a backlog of them cannot block a new submit.
 */
export const FRESH_FLAGGED_FILTER = [
  `options->${SUBMIT_INDETERMINATE_KEY}.not.is.null`,
  'options->>falSubmissionIndeterminate.eq.true',
  'options->>higgsfieldSubmissionIndeterminate.eq.true',
].join(',')

/** Shown when the provider confirmed it never made the video; matches ENG-1331's wording. */
export const SUBMIT_NO_JOB_MESSAGE = 'There was a problem making your video. Please try again.'
export const SUBMIT_INDETERMINATE_CANCEL_MESSAGE = "We're confirming this video with the provider. It can't be cancelled yet."

/** Older single-provider flags, written before ENG-1335 and never read until now. */
const LEGACY_FLAGS = ['falSubmissionIndeterminate', 'higgsfieldSubmissionIndeterminate'] as const

export type IndeterminateProvider = 'byteplus' | 'google' | 'fal' | 'higgsfield'

export interface SubmitIndeterminateMarker {
  provider: IndeterminateProvider
  /** When the unanswered submit started. The provider's task, if any, was created after this. */
  at: string
  /** BytePlus account the request went to; its task list is the one to search. */
  accountIndex: number | null
  /** The error we got instead of an answer. */
  reason: string
  /** Set once the 30-minute ops alert has been raised for this row. */
  alertedAt?: string
}

function optionsRecord(options: unknown): Record<string, unknown> {
  return options && typeof options === 'object' && !Array.isArray(options)
    ? options as Record<string, unknown>
    : {}
}

/** The marker on a row's options, or null. Legacy FAL/Higgsfield flags read as a marker without a time. */
export function submitIndeterminateMarker(options: unknown): SubmitIndeterminateMarker | null {
  const record = optionsRecord(options)
  const marker = record[SUBMIT_INDETERMINATE_KEY]
  if (marker && typeof marker === 'object' && !Array.isArray(marker)) {
    const value = marker as Partial<SubmitIndeterminateMarker>
    if (typeof value.provider === 'string' && typeof value.at === 'string') {
      return {
        provider: value.provider,
        at: value.at,
        accountIndex: typeof value.accountIndex === 'number' ? value.accountIndex : null,
        reason: typeof value.reason === 'string' ? value.reason : '',
        ...(typeof value.alertedAt === 'string' ? { alertedAt: value.alertedAt } : {}),
      }
    }
  }
  if (record.falSubmissionIndeterminate === true) {
    return { provider: 'fal', at: '', accountIndex: null, reason: 'FAL submission outcome is uncertain' }
  }
  if (record.higgsfieldSubmissionIndeterminate === true) {
    return { provider: 'higgsfield', at: '', accountIndex: null, reason: 'Higgsfield submission outcome is uncertain' }
  }
  return null
}

/** True while the row's submit outcome is still unknown. Sweepers and cancel must leave it alone. */
export function isSubmitIndeterminate(options: unknown): boolean {
  return submitIndeterminateMarker(options) !== null
}

/** Options with the marker (and any legacy flag) removed — the shape an adopted or settled row keeps. */
export function withoutSubmitIndeterminate(options: unknown): Record<string, unknown> {
  const next = { ...optionsRecord(options) }
  delete next[SUBMIT_INDETERMINATE_KEY]
  for (const flag of LEGACY_FLAGS) delete next[flag]
  return next
}

/**
 * The provider callback address for one row: BytePlus calls it with its task id even when our
 * submit never heard back, so the row can be claimed exactly (ENG-1335).
 */
export function callbackUrlForRow(callbackUrl: string | undefined, rowId: string): string | undefined {
  if (!callbackUrl) return undefined
  const url = new URL(callbackUrl)
  url.searchParams.set('row', rowId)
  return url.toString()
}

/**
 * Thrown by a provider submit when the request was sent but no answer came back: a timeout or a
 * connection that dropped mid-request. A refusal the provider actually returned is never this.
 */
export class SubmitOutcomeUnknownError extends Error {
  constructor(readonly provider: IndeterminateProvider, cause: unknown) {
    super(`${provider} submit outcome unknown: ${cause instanceof Error ? cause.message : String(cause)}`)
    this.name = 'SubmitOutcomeUnknownError'
  }
}

/** Socket failures that can happen after the request body left. A refused or unresolved connection cannot. */
const MID_REQUEST_CODES = new Set([
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_CLOSED',
])

function errorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined
  const code = (err as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/**
 * Classifies an error thrown by `fetch` for a submit POST. True when the request may have reached
 * the provider: our AbortSignal timeout fired, or the socket died mid-request. False for a
 * connection that was never made (ECONNREFUSED, ENOTFOUND, connect timeout) — nothing was sent.
 */
export function isOutcomeUnknownFetchError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return true
  if (/aborted due to timeout/i.test(err.message)) return true
  const code = errorCode(err) ?? errorCode((err as { cause?: unknown }).cause)
  return code !== undefined && MID_REQUEST_CODES.has(code)
}

/** Unknown-outcome submit failures from any provider client. */
export function isIndeterminateSubmitError(err: unknown): boolean {
  return err instanceof SubmitOutcomeUnknownError
}

/**
 * Marks a row's submit outcome as unknown: keeps it `processing` (so it holds its slot and reads as
 * in flight everywhere), keeps the charge, and stamps the marker. Reads the row's current options
 * itself so a caller can never overwrite them with a stale copy. CAS'd on the row's status, so a
 * concurrent cancel or completion is never overwritten. Returns whether the row was marked.
 */
export async function markSubmitIndeterminate(
  client: SupabaseClient,
  rowId: string,
  input: {
    provider: IndeterminateProvider
    accountIndex: number | null
    reason: string
    /** Statuses the row may be in when the submit failed (`pending` for a sync Gemini row). */
    fromStatuses?: readonly string[]
    at?: string
  },
): Promise<boolean> {
  const fromStatuses = [...(input.fromStatuses ?? ['pending', 'processing'])]
  const { data: current, error: readError } = await client
    .from('ai_video_generations')
    .select('options')
    .eq('id', rowId)
    .maybeSingle()
  if (readError || !current) {
    console.error(`[submit-indeterminate] could not read ${rowId}:`, readError?.message ?? 'row not found')
    return false
  }
  const at = input.at ?? new Date().toISOString()
  const marker: SubmitIndeterminateMarker = {
    provider: input.provider,
    at,
    accountIndex: input.accountIndex,
    reason: input.reason.slice(0, 200),
  }
  const { data, error } = await client
    .from('ai_video_generations')
    .update({
      status: 'processing',
      processing_started_at: at,
      error_message: null,
      ...(input.accountIndex !== null ? { account_index: input.accountIndex } : {}),
      options: { ...withoutSubmitIndeterminate(current.options), [SUBMIT_INDETERMINATE_KEY]: marker },
    })
    .eq('id', rowId)
    .in('status', fromStatuses)
    .select('id')
    .maybeSingle()
  if (error) {
    console.error(`[submit-indeterminate] could not mark ${rowId}:`, error.message)
    return false
  }
  if (data) console.warn(`[submit-indeterminate] ${input.provider} submit for ${rowId} has no answer; checking with the provider`)
  return Boolean(data)
}
