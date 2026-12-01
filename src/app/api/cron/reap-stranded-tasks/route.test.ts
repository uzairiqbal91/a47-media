/**
 * ENG-179 KTD4 / ENG-184 — the reaper has to learn the graphics queue, and the two directions are not
 * symmetric.
 *
 * `awaiting_image` is swept on its OWN longer window, but ONLY when the drain looks dead: a disabled
 * graphics cron strands rows here forever and blocks automation, while a cron that is merely working
 * through a burst leaves the same rows sitting for the same length of time. `rendering` MUST be swept
 * on its own window too, because a worker killed mid-render leaves exactly that state and nothing else
 * will ever move it.
 *
 * The expensive-direction tests assert on the QUERIES the reaper issues and on which clock each
 * sweep measures, because "we measured `created_at`" is the property that keeps holding when
 * someone later adds a third sweep.
 *
 * The double MODELS each run's current status and `queued_at` rather than rubber-stamping every write.
 * A double whose CAS can never miss cannot exercise CAS handling at all — the failure this repo has
 * now recorded three times (docs/solutions/conventions/a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ENG-708 — the graphics queue is retired and its module deleted. The shared double below still
// models the jsonb clocks its sweeps filtered on; these are the literal paths it exported, kept so
// the double's remaining branches stay inert rather than throwing on an undefined column name.
const QUEUED_AT_PATH = 'metadata->graphics_queue->>queued_at'
const LAST_CLAIM_AT_PATH = 'metadata->graphics_queue->>last_claim_at'

interface Sweep {
  table: string
  filters: { op: string; column: string; value: unknown }[]
  update: Record<string, unknown> | null
}

let sweeps: Sweep[] = []
let audioScenes: Record<string, unknown>[] = []
let musicRows: Record<string, unknown>[] = []
const audioAlerts = new Set<string>()
const musicAlerts = new Set<string>()
const dispatchAudioScene = vi.fn()
const settleAudioScene = vi.fn()
const dispatchMusic = vi.fn()
const settleMusic = vi.fn()
const markMusic = vi.fn()
vi.mock('@/lib/ai/audio-scene-dispatch', () => ({ dispatchAudioSceneGeneration: (...args: unknown[]) => dispatchAudioScene(...args) }))
vi.mock('@/lib/ai/process-audio-scene', () => ({ settleFailedAudioSceneGeneration: (...args: unknown[]) => settleAudioScene(...args) }))
vi.mock('@/lib/ai/music-dispatch', () => ({ dispatchMusicGeneration: (...args: unknown[]) => dispatchMusic(...args) }))
vi.mock('@/lib/ai/process-music', () => ({
  settleFailedMusicGeneration: (...args: unknown[]) => settleMusic(...args),
  markMusicIndeterminate: (...args: unknown[]) => markMusic(...args),
}))
let staleGenerating: { id: string }[] = []
/** ENG-1022 — what the stopped-task effect sweep is asked for, and how many rows it settles. */
let stoppedEffectSweepCalls: Record<string, unknown>[] = []
let stoppedEffectsToSettle = 0
let staleRendering: Record<string, unknown>[] = []
let staleAwaiting: Record<string, unknown>[] = []
let contentOutputCount = 0
/**
 * The `content_outputs` row the graphics path reads back, keyed by run id.
 *
 * The reaper no longer writes the terminal state itself — it calls the graphics-queue module's
 * `resolveStrandedGraphicRun`, which asks whether the PICTURE landed before deciding between
 * `completed` and `failed`, and then patches the card. Both of those are `content_outputs` reads,
 * so the double has to model the table rather than only counting it.
 */
let graphicOutputs: Record<string, Record<string, unknown>> = {}
/** Rows written to `content_outputs`, so a test can assert the card was moved off `rendering`. */
let outputWrites: Record<string, unknown>[] = []
let conversationRows: Record<string, unknown>[] = []
/**
 * Runs carrying a `graphics_queue.last_claim_at` receipt, as the drain-liveness probe would see them.
 *
 * These are REAL rows with real stamps, not a pre-filtered answer: the double applies the cutoff the
 * probe supplies, exactly as PostgREST would. Empty (the default) means the drain has never claimed
 * anything, so it looks dead and the queue sweep is allowed to run.
 */
let claimRows: Record<string, unknown>[] = []
let recentClaimsError: { message: string } | null = null
/** Injected failure for a terminal `runs` write, so the unresolved-vs-skipped split can be exercised. */
let terminalWriteError: { message: string } | null = null
/** ENG-427: lets a test fail the stranded-`generating` SELECT, which `ok` is now derived from. */
let strandedRunsSelectError: { message: string } | null = null
/**
 * What a run ACTUALLY looks like by the time the terminal write lands, overriding the state implied
 * by the fixtures. This is how a test says "the drain claimed and requeued this row while the reaper
 * was still looping" — the interleaving a status-only CAS cannot see.
 */
let concurrentRunStates: Record<string, { status: string; queuedAt?: string }> = {}

/**
 * AI Voice generations the sweep should find, and the state its CAS is matched against.
 *
 * This sweep is the ONLY thing that returns money after a killed invocation, so the
 * double models it rather than shrugging: `strandedVoiceStates` is what each row's
 * status actually IS at write time, so a test can say "the route finished it first"
 * and watch the CAS miss — the interleaving the sweep exists to lose gracefully.
 */
let strandedVoice: Record<string, unknown>[] = []
let strandedVoiceStates: Record<string, string> = {}
let voiceWrites: { id: unknown; update: Record<string, unknown>; matched: boolean }[] = []
/**
 * Injected failure for the mark-failed write.
 *
 * Distinct from a CAS MISS, which PostgREST reports as `{ error: null }` matching
 * zero rows. Without a way to produce a real rejected write, the `continue` branch
 * is unreachable from a test and the ordering of the counters against it cannot be
 * exercised at all — which is exactly how the first version of that test passed
 * while counting in the wrong place.
 */
let voiceWriteError: { message: string } | null = null
let strandedImages: Record<string, unknown>[] = []
let strandedImageStates: Record<string, string> = {}
let imageWrites: { id: unknown; update: Record<string, unknown>; matched: boolean }[] = []
let imageWriteError: { message: string } | null = null
let imageReadError: { message: string } | null = null
/** ENG-2374: ids of stranded rows that are targeted edits. */
let seedreamEditIds: string[] = []
let seedreamEditReadError: { message: string } | null = null
/** ENG-2487: media requests whose ledger holds the pre-ENG-2487 batch refund for failed pictures. */
let batchRefundedRequestIds: string[] = []
let ledgerReadError: { message: string } | null = null
/** Provider-attempt rows left by a hard crash after DashScope accepted the request. */
let strandedCloneAttempts: Record<string, unknown>[] = []
/** Rows visible to the atomic stale-registration claim. */
let strandedCloneReaps: Record<string, unknown>[] = []
let cloneFinishWrites: { id: unknown; update: Record<string, unknown>; matched: boolean }[] = []
/** Calls to refundVoiceCredits, and what each returned. */
const mockRefundVoice = vi.fn()
const mockRefundImage = vi.fn()
const mockRefundClone = vi.fn()
const mockReleaseClone = vi.fn()
const mockCommitClone = vi.fn()
const mockCompleteQwenRejection = vi.fn()
const mockDeleteCloneProvider = vi.fn()
const mockDeleteQwenAudioProvider = vi.fn()
const mockQueryQwenAudioProvider = vi.fn()
const mockStorageFetch = vi.fn()
const mockReportOps = vi.fn()
vi.mock('@/lib/credits/refund-voice-credits', () => ({
  refundVoiceCredits: (...args: unknown[]) => mockRefundVoice(...args),
}))
vi.mock('@/lib/credits/refund-image-credits', () => ({
  refundImageCredits: (...args: unknown[]) => mockRefundImage(...args),
}))
vi.mock('@/lib/credits/refund-clone-credits', () => ({
  refundCloneCredits: (...args: unknown[]) => mockRefundClone(...args),
}))
vi.mock('@/lib/ai/dashscope-tts', () => ({
  deleteDashScopeVoice: (...args: unknown[]) => mockDeleteCloneProvider(...args),
  getDashScopeVoiceCloneAdapter: (adapter: string) => ({
    deleteVoice: adapter === 'qwen_audio' ? mockDeleteQwenAudioProvider : mockDeleteCloneProvider,
  }),
  isDashScopeVoiceNotFound: (error: unknown) => (error as { code?: string })?.code === 'VOICE_NOT_FOUND',
}))
vi.mock('@/lib/ai/dashscope-qwen-audio-voice-clones', () => ({
  queryQwenAudioVoice: (...args: unknown[]) => mockQueryQwenAudioProvider(...args),
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: (...args: unknown[]) => mockReportOps(...args),
}))

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()
const claimedAt = (iso: string) => ({ graphics_queue: { attempts: 1, rendering_started_at: iso } })
const queuedAt = (iso: string, attempts = 0) => ({ graphics_queue: { attempts, queued_at: iso } })
/** A run whose budget this kill exhausts — the reaper requeues while attempts remain, so a test
 *  about the TERMINAL path has to start from a spent budget. */
const lastAttemptAt = (iso: string) => ({ graphics_queue: { attempts: 2, rendering_started_at: iso } })

/** A run row carrying only a claim receipt, for the liveness probe. */
const claimedAtReceipt = (iso: string) => ({ metadata: { graphics_queue: { attempts: 1, last_claim_at: iso } } })
/**
 * PostgREST's `->>` extracts ANY non-null jsonb scalar as TEXT — a number or boolean included. Modelling
 * it as "strings only" let the double drop malformed clocks that production would keep, ordered and
 * counted against the bounded page.
 */
const jsonbText = (r: Record<string, unknown>, key: 'queued_at' | 'last_claim_at'): string | null => {
  const v = (r.metadata as { graphics_queue?: Record<string, unknown> } | null)?.graphics_queue?.[key]
  return v === undefined || v === null ? null : String(v)
}
const queueClockOf = (r: Record<string, unknown>) => jsonbText(r, 'queued_at')
const claimClockOf = (r: Record<string, unknown>) => jsonbText(r, 'last_claim_at')

/**
 * Every `eq` this double knows how to evaluate against a `runs` update.
 *
 * Anything else THROWS rather than being ignored. postgrest-js appends a column string verbatim, so a
 * typo'd or unsupported jsonb path does not error in production — it matches no row and every reap
 * becomes a silent no-op. A double that shrugs at an unmodelled predicate would report that as a pass.
 */
const MODELLED_RUN_UPDATE_FILTERS = new Set(['id', 'status', QUEUED_AT_PATH])

function makeClient() {
  // The modelled world: what each run's status and queue stamp are RIGHT NOW. Terminal writes are
  // matched against this, so a CAS whose filters no longer describe the row returns no row.
  const state: Record<string, { status: string; queuedAt?: string }> = {}
  for (const r of staleAwaiting) {
    const meta = r.metadata as { graphics_queue?: { queued_at?: string } } | null
    state[String(r.id)] = { status: 'awaiting_image', queuedAt: meta?.graphics_queue?.queued_at }
  }
  for (const r of staleRendering) state[String(r.id)] = { status: 'rendering' }
  for (const r of staleGenerating) state[String(r.id)] = { status: 'generating' }
  Object.assign(state, concurrentRunStates)

  return {
    async rpc(name: string, args: Record<string, unknown>) {
      if (name === 'settle_stale_claimed_effects_of_cancelled_tasks') {
        stoppedEffectSweepCalls.push(args)
        return { data: stoppedEffectsToSettle, error: null }
      }
      if (name === 'claim_stale_music_indeterminate_alerts') {
        const rows = musicRows.filter(row => row.status === 'indeterminate'
          && String(row.updated_at) < String(args.p_stale_before)
          && !musicAlerts.has(String(row.id))).slice(0, Number(args.p_limit))
        rows.forEach(row => musicAlerts.add(String(row.id)))
        return { data: rows.map(row => ({ id: row.id, interaction_id: row.interaction_id,
          updated_at: row.updated_at })), error: null }
      }
      if (name === 'claim_stale_audio_scene_indeterminate_alerts') {
        const rows = audioScenes.filter(row => row.status === 'indeterminate' && String(row.updated_at) < String(args.p_stale_before)
          && !audioAlerts.has(String(row.id))).slice(0, Number(args.p_limit))
        rows.forEach(row => audioAlerts.add(String(row.id)))
        return { data: rows.map(row => ({ id: row.id, provider_request_id: row.provider_request_id, updated_at: row.updated_at, status: row.status })), error: null }
      }
      if (name === 'mark_voice_clone_provider_unknown') {
        const row = strandedCloneAttempts.find((candidate) => candidate.id === args.p_clone_id)
        if (!row) return { data: null, error: { message: 'clone not found' } }
        row.status = 'failed'
        row.error_code = args.p_error_code
        row.error_message = 'provider_registration_started'
        row.billing_id = row.billing_id ?? `billing-${String(row.id)}`
        row.reconciliation_delivery_state = 'pending'
        row.reconciliation_claim_token = null
        row.reconciliation_claimed_at = null
        return { data: [{ outcome: 'reconciliation_required' }], error: null }
      }
      if (name === 'claim_voice_clone_reconciliation_alerts') {
        const leaseBefore = String(args.p_claim_stale_before)
        const limit = Number(args.p_limit)
        const candidates = strandedCloneAttempts
          .filter((row) => row.status === 'failed' && (
            row.reconciliation_delivery_state === 'pending'
            || (row.reconciliation_delivery_state === 'leased'
              && String(row.reconciliation_claimed_at) < leaseBefore)
          ))
          .slice(0, limit)
        return {
          data: candidates.map((row) => {
            const token = `claim-${String(row.id)}-${Date.now()}`
            row.reconciliation_delivery_state = 'leased'
            row.reconciliation_claim_token = token
            row.reconciliation_claimed_at = new Date().toISOString()
            return {
              billing_id: row.billing_id,
              clone_id: row.id,
              publisher_id: row.publisher_id,
              preferred_name: row.preferred_name,
              dashscope_voice_id: row.dashscope_voice_id,
              claim_token: token,
            }
          }),
          error: null,
        }
      }
      if (name === 'complete_voice_clone_reconciliation_alert') {
        const row = strandedCloneAttempts.find((candidate) =>
          candidate.billing_id === args.p_billing_id
          && candidate.reconciliation_claim_token === args.p_claim_token)
        if (!row) return { data: false, error: null }
        row.reconciliation_delivery_state = args.p_delivered ? 'delivered' : 'pending'
        row.reconciliation_claim_token = null
        row.reconciliation_claimed_at = null
        return { data: true, error: null }
      }
      if (name === 'release_voice_clone_reservation') {
        const injectedError = mockReleaseClone(args) as { message?: string } | undefined
        if (injectedError?.message) return { data: null, error: injectedError }
        const row = strandedCloneReaps.find((candidate) => candidate.id === args.p_clone_id)
        if (!row) return { data: null, error: { message: 'clone not found' } }
        Object.assign(row, {
          status: 'failed', error_code: args.p_error_code,
          error_message: args.p_error_message, credits_charged: 0,
          ...(args.p_cleanup_complete ? { dashscope_voice_id: null, ref_audio_path: null } : {}),
        })
        return { data: [{ outcome: 'released', balance: 20 }], error: null }
      }
      if (name === 'complete_voice_clone_recovery') {
        const row = strandedCloneReaps.find((candidate) => candidate.id === args.p_clone_id)
        if (!row) return { data: null, error: { message: 'clone not found' } }
        if (args.p_action === 'commit') {
          mockCommitClone(args)
          Object.assign(row, { status: 'ready', credits_charged: 5, error_code: null, error_message: null })
          return { data: [{ outcome: 'charged', balance: 20 }], error: null }
        }
        const injectedError = mockReleaseClone(args) as { message?: string } | undefined
        if (injectedError?.message) return { data: null, error: injectedError }
        Object.assign(row, {
          status: 'failed', error_code: 'timeout', error_message: 'clone_registration_timeout',
          credits_charged: 0,
          ...(args.p_cleanup_complete ? { dashscope_voice_id: null, ref_audio_path: null } : {}),
        })
        return { data: [{ outcome: 'released', balance: 20 }], error: null }
      }
      if (name === 'commit_voice_clone_charge') {
        mockCommitClone(args)
        const row = strandedCloneReaps.find((candidate) => candidate.id === args.p_clone_id)
        if (!row) return { data: null, error: { message: 'clone not found' } }
        Object.assign(row, { status: 'ready', credits_charged: 5, error_code: null, error_message: null })
        return { data: [{ outcome: 'charged', balance: 20 }], error: null }
      }
      if (name === 'claim_stale_voice_clone_reaps') {
        const staleBefore = String(args.p_stale_before)
        const leaseBefore = String(args.p_claim_stale_before)
        const limit = Number(args.p_limit)
        const eligible = strandedCloneReaps
          .filter((row) => (
            row.status === 'registering'
            && String(row.updated_at) < staleBefore
            && (
              (row.dashscope_voice_id !== null && row.error_message === 'provider_registration_succeeded')
              || (row.dashscope_voice_id === null && (
                row.error_message === 'voice_clone_creation_started'
                || row.error_message === 'voice_clone_sample_upload_started'
              ))
            )
          ) || (
            row.status === 'failed'
            && String(row.error_message).startsWith('voice_clone_reaper_claimed:')
            && String(row.updated_at) < leaseBefore
          ))
          .filter((row) => row.billing_status !== 'reconciliation_required')
          .filter((row) => row.provider_adapter !== 'qwen_audio' || row.provider_status === 'ok')
          .sort((a, b) => String(a.updated_at).localeCompare(String(b.updated_at)) || String(a.id).localeCompare(String(b.id)))
          .slice(0, limit)
        const claimedAt = new Date().toISOString()
        return {
          data: eligible.map((row) => {
            row.status = 'failed'
            row.error_code = 'timeout'
            const recoveryAction = row.recovery_action
              ?? (row.dashscope_voice_id && row.error_message === 'provider_registration_succeeded' ? 'commit' : 'release')
            const claimMarker = `voice_clone_reaper_claimed:${String(recoveryAction)}:${String(row.id)}:${Date.now()}`
            const claimToken = `00000000-0000-4000-8000-${String(Date.now()).slice(-12)}`
            row.error_message = claimMarker
            row.updated_at = claimedAt
            return {
              id: row.id,
              publisher_id: row.publisher_id,
              dashscope_voice_id: row.dashscope_voice_id,
              provider_adapter: row.provider_adapter,
              provider_status: row.provider_status,
              ref_audio_path: row.ref_audio_path,
              ref_audio_bucket: row.ref_audio_bucket ?? 'voice-clone-samples',
              credits_charged: row.credits_charged,
              credits_refunded: row.credits_refunded,
              debit_confirmed: row.debit_confirmed ?? false,
              billing_id: row.billing_id ?? `billing-${String(row.id)}`,
              recovery_action: recoveryAction,
              claim_token: claimToken,
              claim_marker: claimMarker,
            }
          }),
          error: null,
        }
      }
      if (name === 'claim_stale_qwen_audio_voice_deployments') {
        const staleBefore = String(args.p_stale_before)
        const limit = Number(args.p_limit)
        const candidates = strandedCloneReaps
          .filter((row) => row.status === 'registering'
            && row.provider_adapter === 'qwen_audio'
            && (row.provider_status === 'deploying' || row.provider_status === 'unknown')
            && row.dashscope_voice_id
            && row.error_message === 'provider_registration_succeeded'
            && row.billing_status === 'reserved'
            && String(row.updated_at) < staleBefore)
          .sort((a, b) => String(a.updated_at).localeCompare(String(b.updated_at)))
          .slice(0, limit)
        const claimedAt = new Date().toISOString()
        return {
          data: candidates.map((row) => {
            row.updated_at = claimedAt
            return {
              id: row.id,
              publisher_id: row.publisher_id,
              dashscope_voice_id: row.dashscope_voice_id,
              provider_status: row.provider_status,
              ref_audio_path: row.ref_audio_path,
              ref_audio_bucket: row.ref_audio_bucket,
            }
          }),
          error: null,
        }
      }
      if (name === 'claim_qwen_audio_voice_rejection') {
        const row = strandedCloneReaps.find((candidate) =>
          candidate.id === args.p_clone_id && candidate.publisher_id === args.p_publisher_id)
        if (!row || row.status !== 'registering' || row.provider_adapter !== 'qwen_audio'
          || row.provider_status !== 'rejected' || row.billing_status !== 'reserved') {
          return { data: [], error: null }
        }
        const leaseBefore = String(args.p_claim_stale_before)
        if (row.recovery_claim_token && String(row.recovery_claimed_at) >= leaseBefore) {
          return { data: [], error: null }
        }
        const token = crypto.randomUUID()
        row.recovery_claim_token = token
        row.recovery_claimed_at = new Date().toISOString()
        row.error_message = `qwen_audio_rejection_cleanup_claimed:${token}`
        return {
          data: [{
            id: row.id, publisher_id: row.publisher_id,
            dashscope_voice_id: row.dashscope_voice_id,
            ref_audio_path: row.ref_audio_path, ref_audio_bucket: row.ref_audio_bucket,
            claim_token: token,
          }],
          error: null,
        }
      }
      if (name === 'claim_stale_qwen_audio_voice_rejections') {
        const staleBefore = String(args.p_stale_before)
        const leaseBefore = String(args.p_claim_stale_before)
        const limit = Number(args.p_limit)
        const candidates = strandedCloneReaps.filter((row) =>
          row.status === 'registering'
          && row.provider_adapter === 'qwen_audio'
          && row.provider_status === 'rejected'
          && row.billing_status === 'reserved'
          && ((!row.recovery_claim_token && String(row.updated_at) < staleBefore)
            || (row.recovery_claim_token && String(row.recovery_claimed_at) < leaseBefore)))
          .sort((a, b) => String(a.updated_at).localeCompare(String(b.updated_at)))
          .slice(0, limit)
        return {
          data: candidates.map((row) => {
            const token = crypto.randomUUID()
            row.recovery_claim_token = token
            row.recovery_claimed_at = new Date().toISOString()
            row.error_message = `qwen_audio_rejection_cleanup_claimed:${token}`
            return {
              id: row.id, publisher_id: row.publisher_id,
              dashscope_voice_id: row.dashscope_voice_id,
              ref_audio_path: row.ref_audio_path, ref_audio_bucket: row.ref_audio_bucket,
              claim_token: token,
            }
          }),
          error: null,
        }
      }
      if (name === 'complete_qwen_audio_voice_rejection') {
        mockCompleteQwenRejection(args)
        const row = strandedCloneReaps.find((candidate) =>
          candidate.id === args.p_clone_id
          && candidate.publisher_id === args.p_publisher_id
          && candidate.recovery_claim_token === args.p_claim_token)
        if (!row) return { data: null, error: { message: 'stale cleanup claim' } }
        if (!args.p_cleanup_complete) {
          row.recovery_claimed_at = new Date().toISOString()
          return { data: [{ outcome: 'cleanup_retry', balance: 15 }], error: null }
        }
        row.recovery_claim_token = null
        row.recovery_claimed_at = null
        Object.assign(row, {
          status: 'failed', error_code: 'validation', error_message: 'provider_rejected_sample',
          dashscope_voice_id: null, ref_audio_path: null, credits_charged: 0,
          billing_status: 'released',
        })
        return { data: [{ outcome: 'released', balance: 20 }], error: null }
      }
      if (name === 'claim_stale_voice_clone_provider_alerts') {
        const providerCutoff = String(args.p_provider_stale_before)
        const alertCutoff = String(args.p_alert_claim_stale_before)
        const limit = Number(args.p_limit)
        const candidates = strandedCloneAttempts
          .filter((row) => row.status === 'registering' && row.dashscope_voice_id === null)
          .filter((row) => (
            row.error_message === 'provider_registration_started' && String(row.updated_at) < providerCutoff
          ) || (
            row.error_message === 'provider_reconciliation_alerting' && String(row.updated_at) < alertCutoff
          ))
          .sort((a, b) => String(a.updated_at).localeCompare(String(b.updated_at)))
          .slice(0, limit)
        const now = new Date().toISOString()
        return {
          data: candidates.map((row) => {
            const attemptUpdatedAt = row.updated_at
            const attemptMarker = row.error_message
            row.error_message = 'provider_reconciliation_alerting'
            row.updated_at = now
            return {
              id: row.id,
              publisher_id: row.publisher_id,
              preferred_name: row.preferred_name,
              attempt_marker: attemptMarker,
              attempt_updated_at: attemptUpdatedAt,
            }
          }),
          error: null,
        }
      }
      return { data: null, error: { message: `unexpected RPC ${name}` } }
    },
    from(table: string) {
      const sweep: Sweep = { table, filters: [], update: null }
      sweeps.push(sweep)
      const builder: Record<string, unknown> = {}
      const chain = (op: string) => (column: string, value?: unknown) => {
        sweep.filters.push({ op, column, value })
        return builder
      }
      const eqValue = (column: string) =>
        sweep.filters.find((f) => f.op === 'eq' && f.column === column)?.value
      /** Every `eq` on a `runs` update must be one this double actually evaluates. */
      const assertModelledRunFilters = () => {
        for (const f of sweep.filters) {
          if (f.op === 'eq' && !MODELLED_RUN_UPDATE_FILTERS.has(f.column)) {
            throw new Error(
              `test double: unmodelled runs filter "${f.column}". PostgREST would apply it — ` +
                "silently ignoring it here would let a typo'd predicate pass as a working CAS.",
            )
          }
        }
      }
      /** The row this chain resolves to, for the single-row reads the graphics path makes. */
      const singleRow = (): Record<string, unknown> | null => {
        const runIdFilter = sweep.filters.find((f) => f.column === 'run_id')
        // ENG-2487 — the settle's own status read, answered from the row's MODELLED state now.
        if (!sweep.update && (sweep.table === 'ai_voice_generations' || sweep.table === 'ai_image_generations')) {
          const id = String(sweep.filters.find((f) => f.op === 'eq' && f.column === 'id')?.value)
          const states = sweep.table === 'ai_voice_generations' ? strandedVoiceStates : strandedImageStates
          return id in states ? { status: states[id] } : null
        }
        if (sweep.table === 'content_outputs') {
          if (sweep.update) {
            outputWrites.push({
              run_id: runIdFilter?.value,
              id: sweep.filters.find((f) => f.column === 'id')?.value,
              ...sweep.update,
            })
            return { id: 'output-1' }
          }
          return graphicOutputs[String(runIdFilter?.value)] ?? null
        }
        if (sweep.table === 'agent_conversations') return conversationRows[0] ?? null
        if (sweep.table === 'cloned_voices' && sweep.update) {
          const rows = [...strandedCloneAttempts, ...strandedCloneReaps]
          const matched = rows.find((row) => sweep.filters.every((filter) => {
            if (filter.op === 'eq') return row[filter.column] === filter.value
            if (filter.op === 'is') return row[filter.column] === filter.value
            return true
          }))
          cloneFinishWrites.push({
            id: sweep.filters.find((f) => f.op === 'eq' && f.column === 'id')?.value,
            update: sweep.update,
            matched: !!matched,
          })
          if (!matched) return null
          Object.assign(matched, sweep.update)
          return { id: matched.id }
        }
        if (sweep.table === 'runs' && sweep.update) {
          // A terminal CAS, matched against the row's MODELLED state. Every `eq` the caller supplied
          // has to still describe the row; otherwise the write matched nothing and the caller must
          // see that (`skipped`), exactly as PostgREST would report it.
          const id = String(eqValue('id'))
          const current = state[id]
          if (!current) return null
          const wantStatus = eqValue('status')
          if (wantStatus !== undefined && current.status !== wantStatus) return null
          const wantQueuedAt = eqValue(QUEUED_AT_PATH)
          if (wantQueuedAt !== undefined && current.queuedAt !== wantQueuedAt) return null
          return { id }
        }
        return null
      }
      /** PostgREST applies `limit` server-side; a double that records it without truncating proves nothing. */
      const applyLimit = (rows: Record<string, unknown>[]) => {
        const limit = sweep.filters.find((f) => f.op === 'limit')
        return typeof limit?.value === 'number' ? rows.slice(0, limit.value) : rows
      }

      Object.assign(builder, {
        select: (_c?: string, opts?: { count?: string; head?: boolean }) => {
          if (opts?.count) {
            // The produced-content probe resolves straight to a count.
            return {
              eq: () => Promise.resolve({ count: contentOutputCount, error: null }),
            }
          }
          return builder
        },
        update: (payload: Record<string, unknown>) => {
          sweep.update = payload
          return builder
        },
        insert: (payload: Record<string, unknown>) => {
          sweep.update = payload
          return builder
        },
        eq: chain('eq'),
        is: chain('is'),
        in: chain('in'),
        or: chain('or'),
        lt: chain('lt'),
        lte: chain('lte'),
        gt: chain('gt'),
        gte: chain('gte'),
        like: chain('like'),
        not: (column: string, op: string, value?: unknown) => {
          sweep.filters.push({ op: `not.${op}`, column, value })
          return builder
        },
        order: chain('order'),
        limit: (n: number) => {
          sweep.filters.push({ op: 'limit', column: 'limit', value: n })
          return builder
        },
        maybeSingle: () => {
          // Validate BEFORE the injected-error shortcut, or the writes a test deliberately fails are
          // exactly the ones whose predicates never get checked.
          if (sweep.table === 'runs' && sweep.update) assertModelledRunFilters()
          if (sweep.table === 'runs' && sweep.update && terminalWriteError) {
            return Promise.resolve({ data: null, error: terminalWriteError })
          }
          return Promise.resolve({ data: singleRow(), error: null })
        },
        single: () => Promise.resolve({ data: singleRow(), error: null }),
        then: (onOk: (v: unknown) => unknown) => {
          if (sweep.table === 'audio_scene_generations' || sweep.table === 'music_generations') {
            let rows = sweep.table === 'music_generations' ? musicRows : audioScenes
            for (const filter of sweep.filters) {
              if (filter.op === 'eq') rows = rows.filter(row => row[filter.column] === filter.value)
              if (filter.op === 'lt') rows = rows.filter(row => String(row[filter.column]) < String(filter.value))
              if (filter.op === 'is') rows = rows.filter(row => row[filter.column] === filter.value)
            }
            rows = [...rows].sort((a, b) => String(a.updated_at).localeCompare(String(b.updated_at)))
            return Promise.resolve(onOk({ data: applyLimit(rows), error: null }))
          }
          if (sweep.table === 'cloned_voices') {
            let rows = [...strandedCloneAttempts, ...strandedCloneReaps]
            for (const filter of sweep.filters) {
              if (filter.op === 'eq') rows = rows.filter((row) => row[filter.column] === filter.value)
              if (filter.op === 'is') rows = rows.filter((row) => row[filter.column] === filter.value)
              if (filter.op === 'lt') rows = rows.filter((row) => String(row[filter.column]) < String(filter.value))
            }
            if (sweep.update) {
              for (const row of rows) {
                const claimedAt = sweep.filters.find((f) => f.op === 'eq' && f.column === 'updated_at')?.value
                const matched = claimedAt === undefined || row.updated_at === claimedAt
                cloneFinishWrites.push({ id: row.id, update: sweep.update, matched })
                if (matched) Object.assign(row, sweep.update)
              }
              return Promise.resolve(onOk({ data: rows, error: null }))
            }
            const order = sweep.filters.find((f) => f.op === 'order' && f.column === 'updated_at')
            if (order) rows = [...rows].sort((a, b) => String(a.updated_at).localeCompare(String(b.updated_at)))
            return Promise.resolve(onOk({ data: applyLimit(rows), error: null }))
          }
          if (sweep.table === 'ai_voice_generations') {
            if (sweep.update) {
              // The mark-failed CAS: `.eq('id').in('status', [...])`. Matched against
              // the row's MODELLED status so a row the route already finished is
              // reported as matching nothing, exactly as PostgREST would.
              const id = sweep.filters.find((f) => f.op === 'eq' && f.column === 'id')?.value
              const casStatuses = sweep.filters.find((f) => f.op === 'in' && f.column === 'status')?.value as string[] | undefined
              const current = strandedVoiceStates[String(id)]
              const matched = !casStatuses || casStatuses.includes(current)
              voiceWrites.push({ id, update: sweep.update, matched })
              // A CAS miss is `{ error: null }` matching zero rows — NOT an error.
              // Only an injected fault produces a rejected write.
              return Promise.resolve(onOk({ data: null, error: voiceWriteError }))
            }
            // The read: status IN (...), created_at < cutoff, oldest first, bounded.
            let rows = strandedVoice
            const statuses = sweep.filters.find((f) => f.op === 'in' && f.column === 'status')?.value as string[] | undefined
            if (statuses) rows = rows.filter((r) => statuses.includes(String(r.status)))
            const before = sweep.filters.find((f) => f.op === 'lt' && f.column === 'created_at')
            if (before) rows = rows.filter((r) => String(r.created_at) < String(before.value))
            const order = sweep.filters.find((f) => f.op === 'order' && f.column === 'created_at')
            if (order) {
              const asc = (order.value as { ascending?: boolean } | undefined)?.ascending !== false
              rows = [...rows].sort((a, b) => {
                const cmp = String(a.created_at).localeCompare(String(b.created_at))
                return asc ? cmp : -cmp
              })
            }
            return Promise.resolve(onOk({ data: applyLimit(rows), error: null }))
          }
          if (sweep.table === 'credit_transactions') {
            const ids = sweep.filters.find((f) => f.op === 'in' && f.column === 'media_request_id')?.value as string[] | undefined
            const like = sweep.filters.find((f) => f.op === 'like' && f.column === 'description')?.value
            const type = sweep.filters.find((f) => f.op === 'eq' && f.column === 'type')?.value
            if (ledgerReadError) return Promise.resolve(onOk({ data: null, error: ledgerReadError }))
            const matches = type === 'refund' && like === 'AI Image refund: % image(s) failed'
              ? batchRefundedRequestIds.filter((id) => ids?.includes(id))
              : []
            return Promise.resolve(onOk({ data: matches.map((id) => ({ media_request_id: id })), error: null }))
          }
          if (sweep.table === 'seedream_image_edits') {
            const ids = sweep.filters.find((f) => f.op === 'in' && f.column === 'id')?.value as string[] | undefined
            return Promise.resolve(onOk(seedreamEditReadError
              ? { data: null, error: seedreamEditReadError }
              : { data: seedreamEditIds.filter((id) => ids?.includes(id)).map((id) => ({ id })), error: null }))
          }
          if (sweep.table === 'ai_image_generations') {
            if (sweep.update) {
              // The mark-failed CAS: `.eq('id').in('status', [...])`, matched against the
              // row's MODELLED status so a row the route already finished matches nothing.
              const id = sweep.filters.find((f) => f.op === 'eq' && f.column === 'id')?.value
              const casStatuses = sweep.filters.find((f) => f.op === 'in' && f.column === 'status')?.value as string[] | undefined
              const current = strandedImageStates[String(id)]
              const matched = !casStatuses || casStatuses.includes(current)
              imageWrites.push({ id, update: sweep.update, matched })
              return Promise.resolve(onOk({ data: null, error: imageWriteError }))
            }
            if (imageReadError) return Promise.resolve(onOk({ data: null, error: imageReadError }))
            let rows = strandedImages
            const statuses = sweep.filters.find((f) => f.op === 'in' && f.column === 'status')?.value as string[] | undefined
            if (statuses) rows = rows.filter((r) => statuses.includes(String(r.status)))
            const before = sweep.filters.find((f) => f.op === 'lt' && f.column === 'created_at')
            if (before) rows = rows.filter((r) => String(r.created_at) < String(before.value))
            // ENG-2487 — the unrefunded-picture read also filters on these, as PostgREST would.
            for (const f of sweep.filters) {
              if (f.op === 'eq') rows = rows.filter((r) => r[f.column] === f.value)
              if (f.op === 'not.is' && f.value === null) rows = rows.filter((r) => r[f.column] != null)
              if (f.op === 'gte' && f.column === 'created_at') rows = rows.filter((r) => String(r.created_at) >= String(f.value))
            }
            const order = sweep.filters.find((f) => f.op === 'order' && f.column === 'created_at')
            if (order) {
              const asc = (order.value as { ascending?: boolean } | undefined)?.ascending !== false
              rows = [...rows].sort((a, b) => {
                const cmp = String(a.created_at).localeCompare(String(b.created_at))
                return asc ? cmp : -cmp
              })
            }
            return Promise.resolve(onOk({ data: applyLimit(rows), error: null }))
          }
          const isRunSelect = sweep.table === 'runs' && sweep.update === null
          if (isRunSelect) {
            // The drain-liveness probe is the only run read filtered on the claim receipt. The cutoff
            // it supplies is APPLIED here as PostgREST would apply it — a text comparison on the jsonb
            // path, nulls excluded — so a test cannot pass by handing back a pre-filtered answer.
            const claimCutoff = sweep.filters.find((f) => f.op === 'gt' && f.column === LAST_CLAIM_AT_PATH)
            if (claimCutoff) {
              if (recentClaimsError) return Promise.resolve(onOk({ data: null, error: recentClaimsError }))
              const floor = String(claimCutoff.value)
              const ceiling = sweep.filters.find((f) => f.op === 'lte' && f.column === LAST_CLAIM_AT_PATH)
              let matched = claimRows.filter((r) => {
                const at = claimClockOf(r)
                return at !== null && at > floor && (ceiling === undefined || at <= String(ceiling.value))
              })
              const claimOrder = sweep.filters.find((f) => f.op === 'order' && f.column === LAST_CLAIM_AT_PATH)
              if (claimOrder) {
                const asc = (claimOrder.value as { ascending?: boolean } | undefined)?.ascending !== false
                matched = [...matched].sort((a, b) => {
                  const cmp = String(claimClockOf(a) ?? '').localeCompare(String(claimClockOf(b) ?? ''))
                  return asc ? cmp : -cmp
                })
              }
              return Promise.resolve(onOk({ data: applyLimit(matched), error: null }))
            }
            const statusFilter = sweep.filters.find((f) => f.column === 'status')
            if (statusFilter?.value === 'awaiting_image') {
              let rows = staleAwaiting
              // Text comparisons on the jsonb path, as PostgREST applies them. A null extraction fails
              // every one of them, which is how unstamped rows stop occupying the bounded window.
              for (const f of sweep.filters) {
                if (f.column !== QUEUED_AT_PATH) continue
                const bound = String(f.value)
                if (f.op === 'gte') rows = rows.filter((r) => (queueClockOf(r) ?? '') >= bound)
                if (f.op === 'lt') rows = rows.filter((r) => queueClockOf(r) !== null && queueClockOf(r)! < bound)
                if (f.op === 'not.is') rows = rows.filter((r) => queueClockOf(r) !== null)
              }
              const order = sweep.filters.find((f) => f.op === 'order')
              if (order?.column === QUEUED_AT_PATH) {
                const asc = (order.value as { ascending?: boolean } | undefined)?.ascending !== false
                rows = [...rows].sort((a, b) => {
                  const cmp = String(queueClockOf(a) ?? '').localeCompare(String(queueClockOf(b) ?? ''))
                  return asc ? cmp : -cmp
                })
              }
              return Promise.resolve(onOk({ data: applyLimit(rows), error: null }))
            }
            if (statusFilter?.value === 'generating' && strandedRunsSelectError) {
              return Promise.resolve(onOk({ data: null, error: strandedRunsSelectError }))
            }
            const rows = statusFilter?.value === 'rendering' ? staleRendering : staleGenerating
            return Promise.resolve(onOk({ data: rows, error: null }))
          }
          if (sweep.table === 'runs' && sweep.update) assertModelledRunFilters()
          if (sweep.table === 'content_outputs' && sweep.update) {
            const runIdFilter = sweep.filters.find((f) => f.column === 'run_id')
            outputWrites.push({
              run_id: runIdFilter?.value,
              id: sweep.filters.find((f) => f.column === 'id')?.value,
              ...sweep.update,
            })
          }
          return Promise.resolve(onOk({ data: [], error: null }))
        },
      })
      return builder
    },
  }
}

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: async () => makeClient() }))

import { GET } from './route'

const SECRET = 'cron-sekret'
describe('stopped-task effect sweep (ENG-1022)', () => {
  it('settles claimed effects of cancelled tasks through the service-only function and reports the count', async () => {
    stoppedEffectsToSettle = 2
    const response = await GET(req(`Bearer ${SECRET}`))
    const body = await response.json()
    expect(stoppedEffectSweepCalls).toEqual([{ p_limit: 100 }])
    expect(body.reaped.stoppedEffectsSettled).toBe(2)
    expect(body.ok).toBe(true)
  })
})
describe('Sound Scene recovery', () => {
  it('retries failed refunds on later ticks without redispatching paid generation work', async () => {
    audioScenes = [
      { id: 'failed-pending', status: 'failed', credits_refunded: false, updated_at: minutesAgo(30) },
      { id: 'already-refunded', status: 'failed', credits_refunded: true, updated_at: minutesAgo(30) },
      { id: 'unknown', status: 'indeterminate', credits_refunded: false, updated_at: minutesAgo(30) },
    ]
    settleAudioScene.mockRejectedValueOnce(new Error('private refund error')).mockImplementationOnce(async () => {
      audioScenes[0].credits_refunded = true
      return { status: 'failed', generationId: 'failed-pending', refunded: true }
    })
    const failed = await GET(req(`Bearer ${SECRET}`))
    expect((await failed.json()).ok).toBe(false)
    expect(audioScenes[0].credits_refunded).toBe(false)
    const settled = await GET(req(`Bearer ${SECRET}`))
    expect((await settled.json()).reaped.audioScenesRefunded).toBe(1)
    await GET(req(`Bearer ${SECRET}`))
    expect(settleAudioScene.mock.calls).toEqual([['failed-pending'], ['failed-pending']])
    expect(dispatchAudioScene).not.toHaveBeenCalled()
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('private refund error')
  })
  it('redispatches old queued rows including bound rows, but never generating or uncertain rows', async () => {
    audioScenes = [
      { id: 'unbound', status: 'queued', workflow_run_id: null, updated_at: minutesAgo(20) },
      { id: 'bound', status: 'queued', workflow_run_id: 'dead-run', updated_at: minutesAgo(20) },
      { id: 'generating', status: 'generating', updated_at: minutesAgo(90) },
      { id: 'indeterminate', status: 'indeterminate', updated_at: minutesAgo(90), provider_request_id: 'provider-id' },
      { id: 'recent', status: 'queued', updated_at: minutesAgo(1) },
    ]
    await GET(req(`Bearer ${SECRET}`))
    expect(dispatchAudioScene.mock.calls.map(call => call[1])).toEqual(['unbound', 'bound'])
    expect(sweeps.filter(sweep => sweep.table === 'audio_scene_generations').every(sweep => sweep.update === null)).toBe(true)
  })
  it('bounds the oldest queued batch to five rows', async () => {
    audioScenes = Array.from({ length: 8 }, (_, index) => ({ id: `queued-${index}`, status: 'queued', updated_at: minutesAgo(30 - index) }))
    await GET(req(`Bearer ${SECRET}`))
    expect(dispatchAudioScene.mock.calls.map(call => call[1])).toEqual(['queued-0', 'queued-1', 'queued-2', 'queued-3', 'queued-4'])
  })
  it('claims indeterminate alerts once across concurrent ticks and logs only safe fields', async () => {
    audioScenes = [{ id: 'uncertain-id', status: 'indeterminate', updated_at: minutesAgo(30), provider_request_id: 'provider-id',
      prompt: 'SECRET_PROMPT', reference_manifest: 'SECRET_REFERENCE', output_path: 'SECRET_PATH' }]
    await Promise.all([GET(req(`Bearer ${SECRET}`)), GET(req(`Bearer ${SECRET}`))])
    const calls = vi.mocked(console.error).mock.calls.filter(call => String(call[0]).includes('[audio-scene] outcome requires reconciliation'))
    expect(calls).toHaveLength(1)
    expect(calls[0][1]).toEqual({ generationId: 'uncertain-id', providerRequestId: 'provider-id', ageMs: expect.any(Number), status: 'indeterminate' })
    expect(JSON.stringify(calls)).not.toContain('SECRET')
    expect(dispatchAudioScene).not.toHaveBeenCalled()
  })
})

describe('Music recovery', () => {
  it('settles a failed row, dispatches queued work, checks dead work, and alerts once', async () => {
    musicRows = [
      { id: 'music-failed', status: 'failed', credits_refunded: false, updated_at: minutesAgo(30) },
      { id: 'music-queued', status: 'queued', updated_at: minutesAgo(30) },
      { id: 'music-dead', status: 'generating', workflow_run_id: 'run-dead', updated_at: minutesAgo(30) },
      { id: 'music-unknown', status: 'indeterminate', interaction_id: 'google-123', updated_at: minutesAgo(30),
        brief: 'SECRET_BRIEF', provided_lyrics: 'SECRET_LYRICS' },
    ]
    settleMusic.mockImplementation(async () => {
      musicRows[0].credits_refunded = true
      return { status: 'failed', refunded: true }
    })
    markMusic.mockImplementation(async () => {
      musicRows[2].status = 'indeterminate'
      musicRows[2].updated_at = new Date().toISOString()
      return { status: 'indeterminate' }
    })
    const first = await GET(req(`Bearer ${SECRET}`))
    expect((await first.json()).reaped).toMatchObject({
      musicRefunded: 1, musicDispatched: 1, musicMarkedIndeterminate: 1, musicAlerted: 1,
    })
    await GET(req(`Bearer ${SECRET}`))
    expect(settleMusic).toHaveBeenCalledTimes(1)
    expect(dispatchMusic.mock.calls.map(call => call[1])).toEqual(['music-queued', 'music-queued'])
    expect(markMusic).toHaveBeenCalledTimes(1)
    const alerts = vi.mocked(console.error).mock.calls.filter(call => String(call[0]).includes('[music] outcome requires reconciliation'))
    expect(alerts).toHaveLength(1)
    expect(JSON.stringify(alerts)).not.toContain('SECRET')
  })
})
function req(authHeader: string | null) {
  return { headers: { get: (h: string) => (h === 'authorization' ? authHeader : null) } } as never
}

/** The awaiting_image read the sweep issues. */
const awaitingSelect = () =>
  sweeps.find(
    (s) =>
      s.table === 'runs' &&
      s.update === null &&
      s.filters.some((f) => f.column === 'status' && f.value === 'awaiting_image'),
  )
const queuedFailWrite = () =>
  sweeps.find((s) => s.table === 'runs' && s.update?.status === 'failed' && String(s.update?.skip_reason ?? '').includes('queue never picked'))

beforeEach(() => {
  stoppedEffectSweepCalls = []
  stoppedEffectsToSettle = 0
  sweeps = []
  audioScenes = []
  musicRows = []
  audioAlerts.clear()
  musicAlerts.clear()
  dispatchAudioScene.mockReset().mockResolvedValue({ started: true, bound: true })
  settleAudioScene.mockReset()
  dispatchMusic.mockReset().mockResolvedValue({ started: true, bound: true })
  settleMusic.mockReset()
  markMusic.mockReset()
  staleGenerating = []
  staleRendering = []
  staleAwaiting = []
  contentOutputCount = 0
  graphicOutputs = {}
  outputWrites = []
  conversationRows = []
  claimRows = []
  recentClaimsError = null
  terminalWriteError = null
  strandedRunsSelectError = null
  concurrentRunStates = {}
  strandedVoice = []
  strandedVoiceStates = {}
  voiceWrites = []
  voiceWriteError = null
  strandedImages = []
  strandedImageStates = {}
  imageWrites = []
  imageWriteError = null
  imageReadError = null
  seedreamEditIds = []
  seedreamEditReadError = null
  batchRefundedRequestIds = []
  ledgerReadError = null
  strandedCloneAttempts = []
  strandedCloneReaps = []
  cloneFinishWrites = []
  mockRefundVoice.mockReset()
  mockRefundVoice.mockResolvedValue(true)
  mockRefundImage.mockReset()
  mockRefundImage.mockResolvedValue(true)
  mockRefundClone.mockReset()
  mockRefundClone.mockResolvedValue('refunded')
  mockReleaseClone.mockReset()
  mockCommitClone.mockReset()
  mockCompleteQwenRejection.mockReset()
  mockDeleteCloneProvider.mockReset()
  mockDeleteCloneProvider.mockResolvedValue('request-1')
  mockDeleteQwenAudioProvider.mockReset()
  mockDeleteQwenAudioProvider.mockResolvedValue('qwen-request-1')
  mockQueryQwenAudioProvider.mockReset()
  mockQueryQwenAudioProvider.mockResolvedValue({ status: 'deploying', requestId: 'query-request-1' })
  mockStorageFetch.mockReset()
  mockStorageFetch.mockResolvedValue({ ok: true, status: 200, text: async () => '[]' })
  vi.stubGlobal('fetch', mockStorageFetch)
  mockReportOps.mockReset()
  // `reportOpsAlert` returns an OpsAlertResult, not a boolean. Returning `true` here would make the
  // route's allowlist read `undefined` as "not delivered" and quietly invert every alert assertion.
  mockReportOps.mockResolvedValue({ outcome: 'inserted', alertId: 'alert-1', context: {} })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  process.env.CRON_SECRET = SECRET
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key'
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  delete process.env.CRON_SECRET
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
  delete process.env.SUPABASE_SERVICE_ROLE_KEY
  delete process.env.STRANDED_GRAPHIC_MINUTES
  delete process.env.STRANDED_GRAPHIC_QUEUE_MINUTES
})

describe('consumer voice-clone provider-attempt detection', () => {
  it('alerts on a stale hard-crash-shaped provider attempt without waiting for another POST', async () => {
    strandedCloneAttempts = [{
      id: 'clone-hard-crash',
      publisher_id: 'publisher-1',
      preferred_name: 'a47_crashwindow',
      status: 'registering',
      error_message: 'provider_registration_started',
      dashscope_voice_id: null,
      updated_at: minutesAgo(20),
    }, {
      id: 'clone-still-live',
      publisher_id: 'publisher-1',
      preferred_name: 'a47_stilllive',
      status: 'registering',
      error_message: 'provider_registration_started',
      dashscope_voice_id: null,
      updated_at: minutesAgo(2),
    }, {
      id: 'clone-persisted',
      publisher_id: 'publisher-1',
      preferred_name: 'a47_persisted',
      status: 'registering',
      error_message: 'provider_registration_started',
      dashscope_voice_id: 'provider-1',
      updated_at: minutesAgo(20),
    }]

    const response = await GET(req(`Bearer ${SECRET}`))

    expect(response.status).toBe(200)
    expect((await response.json()).reaped.cloneProviderAttemptsAlerted).toBe(1)
    expect(mockReportOps).toHaveBeenCalledWith(expect.anything(), {
      kind: 'voice_clone_provider_reconciliation',
      dedupeKey: 'a47_crashwindow',
      message: 'Provider enrollment a47_crashwindow requires reconciliation',
      context: expect.objectContaining({
        cloneId: 'clone-hard-crash',
        publisherId: 'publisher-1',
        preferredName: 'a47_crashwindow',
        lifecycleMarker: 'provider_registration_started',
        action: expect.stringMatching(/DashScope/),
        runbook: 'docs/operations/runbooks/voice-clone-provider-reconciliation.md',
      }),
    })
  })

  it('advances beyond the oldest 25 stale attempts without alerting successful claims twice', async () => {
    strandedCloneAttempts = Array.from({ length: 30 }, (_, index) => ({
      id: `clone-${index}`,
      publisher_id: 'publisher-1',
      preferred_name: `a47_batch_${index}`,
      status: 'registering',
      error_message: 'provider_registration_started',
      dashscope_voice_id: null,
      updated_at: minutesAgo(60 - index),
    }))

    const first = await GET(req(`Bearer ${SECRET}`))
    const second = await GET(req(`Bearer ${SECRET}`))

    expect((await first.json()).reaped.cloneProviderAttemptsAlerted).toBe(25)
    expect((await second.json()).reaped.cloneProviderAttemptsAlerted).toBe(5)
    expect(mockReportOps).toHaveBeenCalledTimes(30)
    expect(new Set(mockReportOps.mock.calls.map((call) => call[1].dedupeKey)).size).toBe(30)
    expect(strandedCloneAttempts.every((row) =>
      row.status === 'failed'
      && row.error_message === 'provider_registration_started'
      && row.reconciliation_delivery_state === 'delivered')).toBe(true)
  })

  it('returns a failed alert claim to the retryable marker and delivers it on the next tick', async () => {
    strandedCloneAttempts = [{
      id: 'clone-alert-retry',
      publisher_id: 'publisher-1',
      preferred_name: 'a47_alert_retry',
      status: 'registering',
      error_message: 'provider_registration_started',
      dashscope_voice_id: null,
      updated_at: minutesAgo(30),
    }]
    mockReportOps
      .mockResolvedValueOnce({ outcome: 'dropped', alertId: null, context: {} })
      .mockResolvedValueOnce({ outcome: 'inserted', alertId: 'alert-1', context: {} })

    const first = await GET(req(`Bearer ${SECRET}`))
    expect((await first.json()).reaped.cloneProviderAttemptsAlerted).toBe(0)
    expect(strandedCloneAttempts[0].reconciliation_delivery_state).toBe('pending')

    const second = await GET(req(`Bearer ${SECRET}`))
    expect((await second.json()).reaped.cloneProviderAttemptsAlerted).toBe(1)
    expect(strandedCloneAttempts[0].reconciliation_delivery_state).toBe('delivered')
    expect(mockReportOps).toHaveBeenCalledTimes(2)
  })

  it('reclaims an expired alert-delivery lease but leaves a fresh claim alone', async () => {
    strandedCloneAttempts = [{
      id: 'clone-alert-crash',
      publisher_id: 'publisher-1',
      preferred_name: 'a47_alert_crash',
      status: 'registering',
      error_message: 'provider_reconciliation_alerting',
      dashscope_voice_id: null,
      updated_at: minutesAgo(10),
    }, {
      id: 'clone-alert-live',
      publisher_id: 'publisher-1',
      preferred_name: 'a47_alert_live',
      status: 'registering',
      error_message: 'provider_reconciliation_alerting',
      dashscope_voice_id: null,
      updated_at: minutesAgo(2),
    }]

    const response = await GET(req(`Bearer ${SECRET}`))

    expect((await response.json()).reaped.cloneProviderAttemptsAlerted).toBe(1)
    expect(strandedCloneAttempts[0].reconciliation_delivery_state).toBe('delivered')
    expect(strandedCloneAttempts[1].error_message).toBe('provider_reconciliation_alerting')
  })
})

describe('consumer voice-clone interrupted-registration sweep', () => {
  const cloneRow = (over: Record<string, unknown> = {}) => ({
    id: 'clone-stale',
    publisher_id: 'pub-1',
    status: 'registering',
    error_code: null,
    error_message: 'voice_clone_creation_started',
    dashscope_voice_id: null,
    provider_adapter: 'qwen_tts_legacy',
    provider_status: null,
    ref_audio_path: 'pub-1/clones/clone-stale/original.mp3',
    ref_audio_bucket: 'voice-clone-samples',
    billing_id: 'billing-clone-stale',
    billing_status: 'reserved',
    credits_charged: 5,
    credits_refunded: false,
    debit_confirmed: true,
    recovery_claim_token: null,
    recovery_claimed_at: null,
    updated_at: minutesAgo(30),
    ...over,
  })
  const run = () => GET(req(`Bearer ${SECRET}`))

  it('claims only stale registering work and never touches a fresh or ready clone', async () => {
    strandedCloneReaps = [
      cloneRow(),
      cloneRow({ id: 'clone-fresh', updated_at: minutesAgo(2) }),
      cloneRow({ id: 'clone-ready', status: 'ready', updated_at: minutesAgo(30) }),
    ]

    const response = await run()

    expect((await response.json()).reaped).toMatchObject({ cloneRegistrationsFailed: 1 })
    expect(strandedCloneReaps.find((row) => row.id === 'clone-stale')).toMatchObject({
      status: 'failed', error_code: 'timeout', error_message: 'clone_registration_timeout',
    })
    expect(strandedCloneReaps.find((row) => row.id === 'clone-fresh')?.status).toBe('registering')
    expect(strandedCloneReaps.find((row) => row.id === 'clone-ready')?.status).toBe('ready')
  })

  it('atomically commits a persisted provider acceptance without deleting assets or charging twice', async () => {
    const row = cloneRow({
      dashscope_voice_id: 'provider-1',
      error_message: 'provider_registration_succeeded',
      credits_charged: 0,
      debit_confirmed: false,
    })
    strandedCloneReaps = [row]
    mockCommitClone.mockImplementationOnce(() => {
      expect(row.status).toBe('failed')
      expect(String(row.error_message)).toMatch(/^voice_clone_reaper_claimed:/)
    })

    const response = await run()

    expect(mockDeleteCloneProvider).not.toHaveBeenCalled()
    expect(mockStorageFetch).not.toHaveBeenCalled()
    expect(mockReleaseClone).not.toHaveBeenCalled()
    expect(mockCommitClone).toHaveBeenCalledOnce()
    expect((await response.json()).reaped).toMatchObject({ cloneRegistrationsRecovered: 1 })
    expect(row).toMatchObject({ status: 'ready', credits_charged: 5, error_message: null })
  })

  it('queries a stale Qwen-Audio deployment and keeps its reservation while it is DEPLOYING', async () => {
    const row = cloneRow({
      provider_adapter: 'qwen_audio',
      provider_status: 'deploying',
      dashscope_voice_id: 'qwen-provider-secret',
      error_message: 'provider_registration_succeeded',
      credits_charged: 0,
    })
    strandedCloneReaps = [row]

    const response = await run()

    expect(response.status).toBe(200)
    expect(mockQueryQwenAudioProvider).toHaveBeenCalledOnce()
    expect(mockCommitClone).not.toHaveBeenCalled()
    expect(mockReleaseClone).not.toHaveBeenCalled()
    expect(mockDeleteQwenAudioProvider).not.toHaveBeenCalled()
    expect(row).toMatchObject({ status: 'registering', provider_status: 'deploying', credits_charged: 0 })
  })

  it('commits a stale Qwen-Audio deployment once only after provider OK', async () => {
    const row = cloneRow({
      provider_adapter: 'qwen_audio',
      provider_status: 'deploying',
      dashscope_voice_id: 'qwen-provider-secret',
      error_message: 'provider_registration_succeeded',
      credits_charged: 0,
    })
    strandedCloneReaps = [row]
    mockQueryQwenAudioProvider.mockResolvedValueOnce({ status: 'ok', requestId: 'provider-request-secret' })

    await run()
    await run()

    expect(mockQueryQwenAudioProvider).toHaveBeenCalledOnce()
    expect(mockCommitClone).toHaveBeenCalledOnce()
    expect(mockReleaseClone).not.toHaveBeenCalled()
    expect(row).toMatchObject({ status: 'ready', provider_status: 'ok', credits_charged: 5 })
  })

  it('uses Qwen-Audio cleanup and releases once for a confirmed rejection', async () => {
    const row = cloneRow({
      provider_adapter: 'qwen_audio',
      provider_status: 'deploying',
      dashscope_voice_id: 'qwen-provider-secret',
      error_message: 'provider_registration_succeeded',
      credits_charged: 0,
    })
    strandedCloneReaps = [row]
    mockQueryQwenAudioProvider.mockResolvedValueOnce({ status: 'rejected', requestId: 'provider-request-secret' })

    await run()
    await run()

    expect(mockDeleteQwenAudioProvider).toHaveBeenCalledOnce()
    expect(mockDeleteCloneProvider).not.toHaveBeenCalled()
    expect(mockStorageFetch).toHaveBeenCalledOnce()
    expect(mockReleaseClone).not.toHaveBeenCalled()
    expect(mockCompleteQwenRejection).toHaveBeenCalledOnce()
    expect(mockCompleteQwenRejection).toHaveBeenCalledWith(expect.objectContaining({ p_cleanup_complete: true }))
    expect(row).toMatchObject({ status: 'failed', provider_status: 'rejected', credits_charged: 0 })
  })

  it('reclaims a stale persisted rejection left by a crash before cleanup and release', async () => {
    const row = cloneRow({
      provider_adapter: 'qwen_audio',
      provider_status: 'rejected',
      dashscope_voice_id: 'qwen-provider-secret',
      error_message: 'provider_registration_succeeded',
      credits_charged: 0,
      updated_at: minutesAgo(30),
    })
    strandedCloneReaps = [row]

    const response = await run()

    expect(response.status).toBe(200)
    expect(mockQueryQwenAudioProvider).not.toHaveBeenCalled()
    expect(mockDeleteQwenAudioProvider).toHaveBeenCalledOnce()
    expect(mockStorageFetch).toHaveBeenCalledOnce()
    expect(mockCompleteQwenRejection).toHaveBeenCalledWith(expect.objectContaining({ p_cleanup_complete: true }))
    expect(row).toMatchObject({ status: 'failed', billing_status: 'released', credits_charged: 0 })
  })

  it('keeps failed rejected cleanup reserved under a retryable lease and never charges or releases it', async () => {
    const row = cloneRow({
      provider_adapter: 'qwen_audio',
      provider_status: 'rejected',
      dashscope_voice_id: 'qwen-provider-secret',
      error_message: 'provider_registration_succeeded',
      credits_charged: 0,
      updated_at: minutesAgo(30),
    })
    strandedCloneReaps = [row]
    mockDeleteQwenAudioProvider.mockRejectedValueOnce(new Error('provider response path secret'))

    const response = await run()

    expect((await response.json()).reaped).toMatchObject({ cloneCleanupFailed: 1, cloneRegistrationsFailed: 0 })
    expect(row).toMatchObject({ status: 'registering', billing_status: 'reserved', credits_charged: 0 })
    expect(String(row.error_message)).toMatch(/^qwen_audio_rejection_cleanup_claimed:/)
    expect(mockCompleteQwenRejection).toHaveBeenCalledWith(expect.objectContaining({ p_cleanup_complete: false }))
    expect(mockReleaseClone).not.toHaveBeenCalled()
    expect(mockCommitClone).not.toHaveBeenCalled()
    expect(mockReportOps).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      kind: 'voice_clone_cleanup_failure',
    }))
    expect(JSON.stringify(mockReportOps.mock.calls)).not.toMatch(/provider response path secret|qwen-provider-secret/)
  })

  it('does not duplicate rejected cleanup while another worker holds the durable claim', async () => {
    strandedCloneReaps = [cloneRow({
      provider_adapter: 'qwen_audio',
      provider_status: 'rejected',
      dashscope_voice_id: 'qwen-provider-secret',
      error_message: 'qwen_audio_rejection_cleanup_claimed:active-token',
      credits_charged: 0,
      recovery_claim_token: 'active-token',
      recovery_claimed_at: new Date().toISOString(),
      updated_at: minutesAgo(30),
    })]

    await run()

    expect(mockDeleteQwenAudioProvider).not.toHaveBeenCalled()
    expect(mockStorageFetch).not.toHaveBeenCalled()
    expect(mockCompleteQwenRejection).not.toHaveBeenCalled()
  })

  it('keeps a stale Qwen-Audio reservation and registration on unknown or unavailable queries', async () => {
    const unknown = cloneRow({
      id: 'qwen-unknown',
      provider_adapter: 'qwen_audio',
      provider_status: 'deploying',
      dashscope_voice_id: 'qwen-provider-secret',
      error_message: 'provider_registration_succeeded',
      credits_charged: 0,
    })
    strandedCloneReaps = [unknown]
    mockQueryQwenAudioProvider.mockResolvedValueOnce({ status: 'unknown', requestId: 'provider-response-secret' })
    await run()

    unknown.updated_at = minutesAgo(30)
    mockQueryQwenAudioProvider.mockRejectedValueOnce(new Error('provider response body secret'))
    await run()

    expect(mockCommitClone).not.toHaveBeenCalled()
    expect(mockReleaseClone).not.toHaveBeenCalled()
    expect(mockDeleteQwenAudioProvider).not.toHaveBeenCalled()
    expect(mockStorageFetch).not.toHaveBeenCalled()
    expect(unknown).toMatchObject({ status: 'registering', credits_charged: 0 })
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(/provider response body secret|qwen-provider-secret/)
  })

  it('uses the legacy delete adapter for a previously claimed legacy release', async () => {
    strandedCloneReaps = [cloneRow({
      status: 'failed',
      provider_adapter: 'qwen_tts_legacy',
      dashscope_voice_id: 'legacy-provider-secret',
      recovery_action: 'release',
      error_message: 'voice_clone_reaper_claimed:release:expired-token',
      updated_at: minutesAgo(10),
    })]

    await run()

    expect(mockDeleteCloneProvider).toHaveBeenCalledOnce()
    expect(mockDeleteQwenAudioProvider).not.toHaveBeenCalled()
  })

  it('treats exact storage absence as idempotent cleanup success', async () => {
    strandedCloneReaps = [cloneRow()]
    mockStorageFetch.mockResolvedValueOnce({
      ok: false,
      status: 404,
      text: async () => JSON.stringify({
        code: 'NoSuchKey',
        resource: 'pub-1/clones/clone-stale/original.mp3',
        message: 'Object not found',
      }),
    })

    const response = await run()

    expect((await response.json()).reaped).toMatchObject({ cloneRegistrationsFailed: 1, cloneCleanupFailed: 0 })
    expect(strandedCloneReaps[0].error_message).toBe('clone_registration_timeout')
  })

  it.each([
    ['missing bucket', { code: 'NoSuchBucket', resource: 'voice-clone-samples', message: 'Bucket not found' }],
    ['gateway route', { statusCode: 404, message: 'route not found' }],
  ])('keeps a storage 404 for %s fatal and retryable', async (_label, body) => {
    strandedCloneReaps = [cloneRow()]
    mockStorageFetch.mockResolvedValueOnce({
      ok: false,
      status: 404,
      text: async () => JSON.stringify(body),
    })

    const response = await run()

    expect((await response.json()).reaped).toMatchObject({ cloneCleanupFailed: 1, cloneRefunded: 0 })
    expect(String(strandedCloneReaps[0].error_message)).toMatch(/^voice_clone_reaper_claimed:/)
    expect(mockRefundClone).not.toHaveBeenCalled()
  })

  it('keeps a non-404 storage failure fatal and retryable', async () => {
    strandedCloneReaps = [cloneRow()]
    mockStorageFetch.mockResolvedValueOnce({
      ok: false,
      status: 503,
      text: async () => JSON.stringify({ code: 'DatabaseTimeout', message: 'storage unavailable' }),
    })

    const response = await run()

    expect((await response.json()).reaped.cloneCleanupFailed).toBe(1)
    expect(String(strandedCloneReaps[0].error_message)).toMatch(/^voice_clone_reaper_claimed:/)
  })

  it('never claims a provider-id row whose acceptance marker is not authoritative', async () => {
    strandedCloneReaps = [cloneRow({
      dashscope_voice_id: 'provider-1', credits_charged: 5, debit_confirmed: true,
    })]

    const response = await run()

    expect((await response.json()).reaped).toMatchObject({ cloneCleanupFailed: 0, cloneRegistrationsFailed: 0 })
    expect(strandedCloneReaps[0].status).toBe('registering')
    expect(mockDeleteCloneProvider).not.toHaveBeenCalled()
    expect(mockReleaseClone).not.toHaveBeenCalled()
  })

  it('refuses to service-delete a sample outside the publisher prefix', async () => {
    strandedCloneReaps = [cloneRow({ ref_audio_path: 'other-user/clones/clone-stale/original.mp3' })]

    const response = await run()

    expect(mockStorageFetch).not.toHaveBeenCalled()
    expect((await response.json()).reaped.cloneCleanupFailed).toBe(1)
    expect(String(strandedCloneReaps[0].error_message)).toMatch(/^voice_clone_reaper_claimed:/)
    expect(mockReportOps).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      kind: 'voice_clone_cleanup_failure',
      context: { providerAdapter: 'qwen_tts_legacy' },
    }))
    expect(JSON.stringify(mockReportOps.mock.calls)).not.toContain('other-user/clones/clone-stale/original.mp3')
  })

  it.each([
    ['zero charge', 0, false],
    ['unconfirmed charge', 5, false],
  ])('uses the domain reservation even when denormalized debit fields show %s', async (_label, creditsCharged, debitConfirmed) => {
    const row = cloneRow({ credits_charged: creditsCharged, debit_confirmed: debitConfirmed })
    strandedCloneReaps = [row]

    const response = await run()

    expect(mockDeleteCloneProvider).not.toHaveBeenCalled()
    expect(mockStorageFetch).toHaveBeenCalledOnce()
    expect(mockReleaseClone).toHaveBeenCalledOnce()
    expect((await response.json()).reaped.cloneRegistrationsFailed).toBe(1)
    expect(row).toMatchObject({ status: 'failed', error_code: 'timeout', ref_audio_path: null })
  })

  it('leaves a reservation-release failure retryable and succeeds after its lease expires', async () => {
    const row = cloneRow({ credits_charged: 5, debit_confirmed: true })
    strandedCloneReaps = [row]
    mockReleaseClone.mockReturnValueOnce({ message: 'ledger unavailable' }).mockReturnValueOnce(undefined)

    const first = await run()
    expect((await first.json()).reaped).toMatchObject({ cloneRefundFailed: 1, cloneRegistrationsFailed: 0 })
    expect(String(row.error_message)).toMatch(/^voice_clone_reaper_claimed:/)

    row.updated_at = minutesAgo(10)
    const second = await run()
    expect((await second.json()).reaped).toMatchObject({ cloneRegistrationsFailed: 1 })
    expect(mockReleaseClone).toHaveBeenCalledTimes(2)
    expect(row.error_message).toBe('clone_registration_timeout')
  })

  it('aborts a hung storage delete before the cron budget and leaves the lease retryable', async () => {
    vi.useFakeTimers()
    const row = cloneRow({ dashscope_voice_id: null })
    strandedCloneReaps = [row]
    mockStorageFetch.mockImplementationOnce((_url: string, init?: RequestInit) => {
      if (!init?.signal) return Promise.resolve({ ok: true, status: 200, text: async () => '[]' })
      return new Promise((_resolve, reject) => {
        init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true })
      })
    })

    const pending = run()
    await vi.advanceTimersByTimeAsync(20_000)
    const response = await pending

    expect((await response.json()).reaped).toMatchObject({ cloneCleanupFailed: 1, cloneRefunded: 0 })
    expect(String(row.error_message)).toMatch(/^voice_clone_reaper_claimed:/)
    expect(mockRefundClone).not.toHaveBeenCalled()
  })

  it('does not consult the legacy generic refund helper while releasing a reservation', async () => {
    const row = cloneRow()
    strandedCloneReaps = [row]
    mockRefundClone.mockResolvedValueOnce('already_refunded')

    const response = await run()

    // Releasing the reservation IS the refund — the RPC reports `released`, so the money counter has
    // to move. It read 0 here only because `cloneRefunded` was never incremented anywhere.
    expect((await response.json()).reaped).toMatchObject({
      cloneRefunded: 1,
      cloneRefundFailed: 0,
      cloneRegistrationsFailed: 1,
    })
    expect(row.error_message).toBe('clone_registration_timeout')
    expect(mockReleaseClone).toHaveBeenCalledOnce()
  })

  it('grants concurrent cron ticks only one active cleanup/release claim', async () => {
    strandedCloneReaps = [cloneRow({ credits_charged: 5, debit_confirmed: true })]

    const [first, second] = await Promise.all([run(), run()])
    const totals = [await first.json(), await second.json()]
      .reduce((sum, body) => sum + body.reaped.cloneRegistrationsFailed, 0)

    expect(totals).toBe(1)
    expect(mockReleaseClone).toHaveBeenCalledTimes(1)
    expect(mockStorageFetch).toHaveBeenCalledTimes(1)
  })

  it('advances through bounded pages instead of starving rows after the first 25', async () => {
    strandedCloneReaps = Array.from({ length: 30 }, (_, index) => cloneRow({
      id: `clone-page-${index}`,
      ref_audio_path: null,
      updated_at: minutesAgo(60 - index),
    }))

    const first = await run()
    const second = await run()

    expect((await first.json()).reaped.cloneRegistrationsFailed).toBe(25)
    expect((await second.json()).reaped.cloneRegistrationsFailed).toBe(5)
    expect(strandedCloneReaps.every((row) => row.error_message === 'clone_registration_timeout')).toBe(true)
  })

  it('leaves provider-attempt-without-ID rows to the existing reconciliation alert pipeline', async () => {
    const uncertain = cloneRow({ error_message: 'provider_registration_started' })
    strandedCloneReaps = [uncertain]
    strandedCloneAttempts = [{
      ...uncertain,
      preferred_name: 'a47_uncertain',
    }]

    const response = await run()

    expect((await response.json()).reaped).toMatchObject({
      cloneRegistrationsFailed: 0,
      cloneProviderAttemptsAlerted: 1,
    })
    expect(mockRefundClone).not.toHaveBeenCalled()
    expect(mockDeleteCloneProvider).not.toHaveBeenCalled()
  })
})

describe('AI Voice stranded-generation sweep', () => {
  const voiceRow = (over: Record<string, unknown> = {}) => ({
    id: 'gen-1',
    publisher_id: 'pub-1',
    credits_charged: 7,
    credits_refunded: false,
    status: 'processing',
    created_at: minutesAgo(30),
    ...over,
  })

  const run = () => GET(req(`Bearer ${SECRET}`))
  const voiceRead = () => sweeps.find((s) => s.table === 'ai_voice_generations' && s.update === null)

  it('refunds a stranded row and closes it', async () => {
    strandedVoice = [voiceRow()]
    strandedVoiceStates = { 'gen-1': 'processing' }
    const res = await run()

    expect(mockRefundVoice).toHaveBeenCalledWith(expect.anything(), 'gen-1', 'pub-1', 7, 'timeout')
    expect(voiceWrites[0].update).toMatchObject({ status: 'failed', error_code: 'timeout' })
    expect((await res.json()).reaped.voiceRefunded).toBe(1)
  })

  it('ENG-2487 — never refunds a reading the route finished after this batch was selected', async () => {
    strandedVoice = [voiceRow()]
    strandedVoiceStates = { 'gen-1': 'completed' }
    await run()

    expect(mockRefundVoice).not.toHaveBeenCalled()
  })

  it('does not refund a reading a person already cancelled', async () => {
    strandedVoice = [voiceRow({ status: 'cancelled' })]
    strandedVoiceStates = { 'gen-1': 'cancelled' }
    const res = await run()

    expect(mockRefundVoice).not.toHaveBeenCalled()
    expect((await res.json()).reaped.voiceRefunded).toBe(0)
  })

  it('does not refund a row that is already refunded', async () => {
    strandedVoice = [voiceRow({ credits_refunded: true })]
    strandedVoiceStates = { 'gen-1': 'processing' }
    const res = await run()

    expect(mockRefundVoice).not.toHaveBeenCalled()
    // Still closed — a refunded row stuck at `processing` shows "Generating…" forever.
    expect(voiceWrites[0].update).toMatchObject({ status: 'failed' })
    const body = await res.json()
    // And it is NOT reported as a refund failure: nothing was owed.
    expect(body.reaped.voiceRefundFailed).toBe(0)
    expect(body.reaped.voiceRefunded).toBe(0)
  })

  it('counts a genuine refund failure, and only a genuine one', async () => {
    mockRefundVoice.mockResolvedValue(false)
    strandedVoice = [voiceRow()]
    strandedVoiceStates = { 'gen-1': 'processing' }
    const body = await (await run()).json()
    expect(body.reaped.voiceRefundFailed).toBe(1)
    expect(body.reaped.voiceRefunded).toBe(0)
  })

  it('never writes a refund verdict into error_message', async () => {
    strandedVoice = [voiceRow()]
    strandedVoiceStates = { 'gen-1': 'processing' }
    await run()
    // Refund state is rendered from `credits_refunded`; freezing it here would keep
    // contradicting the column after an operator remediates.
    expect(String(voiceWrites[0].update.error_message)).not.toMatch(/refund/i)
  })

  it('CAS-guards the close so it cannot overwrite a status the route just wrote', async () => {
    strandedVoice = [voiceRow()]
    // The route finished it between our read and our write.
    strandedVoiceStates = { 'gen-1': 'completed' }
    await run()
    expect(voiceWrites[0].matched).toBe(false)
  })

  it('counts the refund in the tick that moved the money, even if the close is REJECTED', async () => {
    strandedVoice = [voiceRow()]
    strandedVoiceStates = { 'gen-1': 'processing' }
    // A genuinely rejected write, not a CAS miss — the only thing that reaches the
    // early-continue this ordering has to survive.
    voiceWriteError = { message: 'status write rejected' }

    const body = await (await run()).json()
    // The money moved. Counting after the continue would report zero and hide a real
    // refund from the operator watching this endpoint.
    expect(mockRefundVoice).toHaveBeenCalledOnce()
    expect(body.reaped.voiceRefunded).toBe(1)
  })

  it('reads oldest-first and bounded, so a backlog drains deterministically', async () => {
    strandedVoice = Array.from({ length: 40 }, (_, i) =>
      voiceRow({ id: `gen-${i}`, created_at: minutesAgo(100 - i) }),
    )
    strandedVoiceStates = Object.fromEntries(strandedVoice.map((r) => [String(r.id), 'processing']))
    await run()

    const read = voiceRead()!
    expect(read.filters).toContainEqual({ op: 'order', column: 'created_at', value: { ascending: true } })
    expect(read.filters).toContainEqual({ op: 'limit', column: 'limit', value: 25 })
    expect(mockRefundVoice).toHaveBeenCalledTimes(25)
    // Oldest first: gen-0 is the stalest.
    expect(mockRefundVoice.mock.calls[0][1]).toBe('gen-0')
  })

  it('measures created_at against a window far longer than the route can run', async () => {
    strandedVoice = [voiceRow({ created_at: minutesAgo(2) })] // still plausibly live
    strandedVoiceStates = { 'gen-1': 'processing' }
    await run()
    // A 300s route cannot still be running after 15 minutes; 2 minutes can.
    expect(mockRefundVoice).not.toHaveBeenCalled()
  })

  it('only sweeps in-flight statuses', async () => {
    const read = () => voiceRead()!.filters.find((f) => f.op === 'in' && f.column === 'status')?.value
    strandedVoice = [voiceRow()]
    strandedVoiceStates = { 'gen-1': 'processing' }
    await run()
    expect(read()).toEqual(['pending', 'processing'])
  })

  it('does not refund a row that was never charged', async () => {
    strandedVoice = [voiceRow({ credits_charged: 0 })]
    strandedVoiceStates = { 'gen-1': 'processing' }
    const body = await (await run()).json()
    expect(mockRefundVoice).not.toHaveBeenCalled()
    expect(body.reaped.voiceRefundFailed).toBe(0)
  })
})

/**
 * The task sweep must not reap another environment's live work.
 *
 * This cron runs on production only, and it judges "stranded" purely by age — so before the
 * `origin_env` scope it would fail a preview task that was alive and working, for the same reason
 * the reconciler did on 2026-08-16. The `runs` sweeps stay unscoped deliberately: a run row is not
 * bound to a per-environment workflow store.
 */
describe("the cron's ok flag (ENG-427)", () => {
  /**
   * `ok` is the one signal a monitor watches, and it used to be derived from the agent-task sweep.
   * That sweep filtered on statuses no row could hold, and a query matching zero rows never errors —
   * so `ok` was structurally `true` and could not report the failure it existed to report. It is now
   * derived from the stranded-`generating` runs sweep, whose filter matches rows that exist.
   *
   * Both directions are asserted. A flag that is always true and a flag that is always false are the
   * same defect, and only the pair distinguishes a real signal from either.
   */
  it('reports ok when the primary sweep succeeds', async () => {
    const response = await GET(req(`Bearer ${SECRET}`))
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ ok: true })
  })

  it('reports NOT ok, with the reason, when the primary sweep fails', async () => {
    strandedRunsSelectError = { message: 'connection terminated unexpectedly' }
    const body = await (await GET(req(`Bearer ${SECRET}`))).json()
    expect(body.ok).toBe(false)
    expect(body.error).toBe('connection terminated unexpectedly')
  })

  /**
   * The counter is gone, not pinned at zero. A counter that can only ever report zero is the same
   * lie the vacuous sweep told, and a consumer still reading it should break loudly.
   */
  it('publishes no agent-task counter', async () => {
    const body = await (await GET(req(`Bearer ${SECRET}`))).json()
    expect(body.reaped).not.toHaveProperty('tasks')
  })
})

describe('this cron does not touch agent_tasks (ENG-427)', () => {
  const ORIGINAL = process.env.VERCEL_ENV
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = ORIGINAL
  })

  /**
   * The sweep that used to live here filtered `['pending', 'processing', 'executing']` — three
   * statuses `AgentTaskStatus` does not contain and zero rows carry. It matched nothing from the day
   * the durable runtime replaced `runAgentLoop`, while its docblock advertised a live backstop and
   * `ok` was computed from its (never-failing) error.
   *
   * Ownership moved to `/api/cron/agent-reconcile`, which settles from the Workflow runtime's real
   * verdict instead of from age. This asserts the absence, so re-adding an age-based agent-task
   * sweep has to be a deliberate act that also deletes this test — and whoever does it meets the
   * reason in the route: measured on the ENG-427 incident, two tasks legitimately held `running` for
   * 64 and 52+ minutes, both of which a 15-minute window would have killed mid-turn.
   *
   * The environment scope this suite used to assert is covered where it now lives:
   * `durable/__tests__/reconciler-origin-env.test.ts`.
   */
  it('reads and writes no agent_tasks row, in any environment', async () => {
    for (const env of ['production', 'preview', undefined]) {
      sweeps.length = 0
      if (env === undefined) delete process.env.VERCEL_ENV
      else process.env.VERCEL_ENV = env
      await GET(req(`Bearer ${SECRET}`))
      expect(sweeps.filter((s) => s.table === 'agent_tasks')).toEqual([])
    }
  })

  /**
   * KEPT from the deleted suite because it was never about agent_tasks.
   *
   * PostgREST accepts a logical `or=` on a SELECT, and on a mutation without `select=`, but a
   * mutation WITH `select=` renders the or-tree with the table qualified while the UPDATE target is
   * aliased — Postgres answers 42703 "column <table>.<col> does not exist". That shipped once and
   * failed this cron on every run until it was caught in the logs. A double cannot reproduce
   * PostgREST's SQL generation, so the check is structural: no mutation on ANY table may carry an
   * `or` filter.
   */
  it('never puts an or-filter on a MUTATION, on any table', async () => {
    process.env.VERCEL_ENV = 'production'
    await GET(req(`Bearer ${SECRET}`))
    const offenders = sweeps
      .filter((s) => s.update)
      .filter((s) => s.filters.some((f) => f.op === 'or'))
      .map((s) => s.table)
    expect(offenders).toEqual([])
  })
})

describe('AI Images stranded-generation sweep', () => {
  // The failure this sweep exists for: `/api/ai-images` charges upfront and marks failure only in
  // a per-row catch inside the same handler, so a killed invocation leaves a paid row at
  // `processing` forever. Two rows sat that way in prod for 70 days (2026-06-16 to 2026-08-25).
  const imageRow = (over: Record<string, unknown> = {}) => ({
    id: 'img-1',
    publisher_id: 'pub-1',
    credits_refunded: false,
    status: 'processing',
    created_at: minutesAgo(30),
    ...over,
  })

  const run = () => GET(req(`Bearer ${SECRET}`))
  const imageRead = () => sweeps.find((s) => s.table === 'ai_image_generations' && s.update === null)

  it('refunds a stranded row and closes it', async () => {
    mockRefundImage.mockResolvedValue(true)
    strandedImages = [imageRow({ model: 'seedream', quality: null })]
    strandedImageStates = { 'img-1': 'processing' }

    const res = await run()

    // ENG-1142: a Seedream row (no quality) is charged its fixed price, 9 cents of usage.
    expect(mockRefundImage).toHaveBeenCalledWith(expect.anything(), 'img-1', 'pub-1', 9, 'timeout')
    expect(imageWrites[0].update).toMatchObject({ status: 'failed' })
    expect((await res.json()).reaped.imagesRefunded).toBe(1)
  })

  it('does not refund a picture a person already cancelled', async () => {
    strandedImages = [imageRow({ status: 'cancelled', model: 'seedream', quality: null })]
    strandedImageStates = { 'img-1': 'cancelled' }

    const res = await run()

    expect(mockRefundImage).not.toHaveBeenCalled()
    expect((await res.json()).reaped.imagesRefunded).toBe(0)
  })

  it('refunds a stranded high-quality GPT image the whole $1.02 hold it never settled (ENG-1142)', async () => {
    mockRefundImage.mockResolvedValue(true)
    strandedImages = [imageRow({ model: 'gpt-image-2.5-flare', quality: 'high' })]
    strandedImageStates = { 'img-1': 'processing' }

    await run()

    expect(mockRefundImage).toHaveBeenCalledWith(expect.anything(), 'img-1', 'pub-1', 102, 'timeout')
  })

  it('refunds BEFORE marking failed, so a failed refund is retryable next tick', async () => {
    // Order is load-bearing: the RPC's idempotency guard needs the row still selectable.
    // Marking failed first would move it out of this sweep's own `status IN (pending, processing)`,
    // so a refund that then failed could never be retried by a later tick.
    //
    // Asserted by capturing how many status writes had landed AT THE MOMENT the refund ran — an
    // `order.push` after `await run()` would record the same sequence whatever the code did.
    let writesWhenRefundRan = -1
    mockRefundImage.mockImplementation(async () => {
      writesWhenRefundRan = imageWrites.length
      return true
    })
    strandedImages = [imageRow()]
    strandedImageStates = { 'img-1': 'processing' }

    await run()

    expect(writesWhenRefundRan).toBe(0)
    expect(imageWrites).toHaveLength(1)
  })

  it('does not refund a row already flagged refunded, but still closes it', async () => {
    strandedImages = [imageRow({ credits_refunded: true })]
    strandedImageStates = { 'img-1': 'processing' }

    const res = await run()

    expect(mockRefundImage).not.toHaveBeenCalled()
    // Still closed — a refunded row stuck at `processing` shows a shimmer placeholder forever
    // AND keeps consuming the route's per-user in-flight allowance.
    expect(imageWrites[0].update).toMatchObject({ status: 'failed' })
    const body = await res.json()
    expect(body.reaped.imagesRefunded).toBe(0)
    expect(body.reaped.imagesRefundFailed).toBe(0)
  })

  it('closes a targeted edit without a refund: its own billing row owns the usage (ENG-2374)', async () => {
    strandedImages = [imageRow(), imageRow({ id: 'edit-1' })]
    strandedImageStates = { 'img-1': 'processing', 'edit-1': 'processing' }
    seedreamEditIds = ['edit-1']
    mockRefundImage.mockResolvedValue(true)

    const body = await (await run()).json()

    expect(mockRefundImage.mock.calls.map((call) => call[1])).toEqual(['img-1'])
    expect(imageWrites.map((write) => [write.id, write.update.status])).toEqual([['img-1', 'failed'], ['edit-1', 'failed']])
    expect(body.reaped).toMatchObject({ imagesRefunded: 1, imagesRefundFailed: 0 })
  })

  it('leaves the rows for the next tick when it cannot tell which are edits (ENG-2374)', async () => {
    strandedImages = [imageRow()]
    strandedImageStates = { 'img-1': 'processing' }
    seedreamEditReadError = { message: 'down' }

    await run()

    expect(mockRefundImage).not.toHaveBeenCalled()
    expect(imageWrites).toHaveLength(0)
  })

  it('counts a failed refund separately — that user is still out of pocket', async () => {
    mockRefundImage.mockResolvedValue(false)
    strandedImages = [imageRow()]
    strandedImageStates = { 'img-1': 'processing' }

    const body = await (await run()).json()

    expect(body.reaped.imagesRefunded).toBe(0)
    expect(body.reaped.imagesRefundFailed).toBe(1)
  })

  it('counts a real refund even when the status write is rejected — the money already moved', async () => {
    mockRefundImage.mockResolvedValue(true)
    imageWriteError = { message: 'update rejected' }
    strandedImages = [imageRow()]
    strandedImageStates = { 'img-1': 'processing' }

    const body = await (await run()).json()

    expect(body.reaped.imagesRefunded).toBe(1)
  })

  it('leaves a generation that is merely SLOW alone', async () => {
    strandedImages = [imageRow({ created_at: minutesAgo(2) })]
    strandedImageStates = { 'img-1': 'processing' }

    await run()

    expect(mockRefundImage).not.toHaveBeenCalled()
    expect(imageWrites).toHaveLength(0)
  })

  it('bounds the sweep in SQL: only in-flight statuses, stalest first, one batch', async () => {
    strandedImages = [imageRow()]
    strandedImageStates = { 'img-1': 'processing' }

    await run()
    const read = imageRead()

    expect(read?.filters).toContainEqual(expect.objectContaining({ op: 'in', column: 'status', value: ['pending', 'processing'] }))
    expect(read?.filters).toContainEqual(expect.objectContaining({ op: 'lt', column: 'created_at' }))
    expect(read?.filters).toContainEqual(expect.objectContaining({ op: 'order', column: 'created_at', value: { ascending: true } }))
    expect(read?.filters).toContainEqual(expect.objectContaining({ op: 'limit', value: 25 }))
  })

  it('never overwrites a terminal status the route itself just wrote', async () => {
    mockRefundImage.mockResolvedValue(true)
    strandedImages = [imageRow()]
    // The route finished this row between our read and our write.
    strandedImageStates = { 'img-1': 'completed' }

    await run()

    expect(imageWrites[0].matched).toBe(false)
  })

  describe('a failed picture the route never refunded (ENG-2487)', () => {
    const unrefunded = (over: Record<string, unknown> = {}) =>
      imageRow({ status: 'failed', model: 'seedream', quality: null, media_request_id: 'mr-1', ...over })

    it('refunds a failed picture once, and writes no status', async () => {
      mockRefundImage.mockResolvedValue(true)
      strandedImages = [unrefunded()]

      const body = await (await run()).json()

      expect(mockRefundImage).toHaveBeenCalledTimes(1)
      expect(mockRefundImage).toHaveBeenCalledWith(expect.anything(), 'img-1', 'pub-1', 9, 'failed, not refunded')
      expect(imageWrites).toHaveLength(0)
      expect(body.reaped.imagesRefunded).toBe(1)
    })

    it('never refunds a picture a person cancelled: they were told its usage was not returned', async () => {
      mockRefundImage.mockResolvedValue(true)
      strandedImages = [unrefunded({ status: 'cancelled' })]

      await run()

      expect(mockRefundImage).not.toHaveBeenCalled()
    })

    it('old batch-refunded rows at the front of the queue never hold back a newer refundable one', async () => {
      // 30 pre-ENG-2487 rows, all older than the one that needs its refund, more than one refund batch.
      const old = Array.from({ length: 30 }, (_, i) =>
        unrefunded({ id: `old-${i}`, media_request_id: 'mr-old', created_at: minutesAgo(600 - i) }))
      strandedImages = [...old, unrefunded({ id: 'new-1', media_request_id: 'mr-new', created_at: minutesAgo(30) })]
      batchRefundedRequestIds = ['mr-old']
      mockRefundImage.mockResolvedValue(true)

      await run()

      expect(mockRefundImage.mock.calls.map((call) => call[1])).toEqual(['new-1'])
    })

    it('leaves a row already flagged refunded alone', async () => {
      strandedImages = [unrefunded({ credits_refunded: true })]

      await run()

      expect(mockRefundImage).not.toHaveBeenCalled()
    })

    it('never refunds a request the pre-ENG-2487 batch refund already paid back', async () => {
      // Those failed rows were refunded under their request, so their flag still reads false.
      strandedImages = [unrefunded(), unrefunded({ id: 'img-2', media_request_id: 'mr-2' })]
      batchRefundedRequestIds = ['mr-1']
      mockRefundImage.mockResolvedValue(true)

      await run()

      expect(mockRefundImage.mock.calls.map((call) => call[1])).toEqual(['img-2'])
    })

    it('never refunds a row the image route did not make (no media request: Story Studio refunds its own)', async () => {
      strandedImages = [unrefunded({ media_request_id: null })]

      await run()

      expect(mockRefundImage).not.toHaveBeenCalled()
    })

    it('never refunds a targeted edit: its own billing row owns the usage', async () => {
      strandedImages = [unrefunded({ id: 'edit-1' })]
      seedreamEditIds = ['edit-1']

      await run()

      expect(mockRefundImage).not.toHaveBeenCalled()
    })

    it('refunds nothing when it cannot read the ledger, and tries again next tick', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      strandedImages = [unrefunded()]
      ledgerReadError = { message: 'down' }

      await run()

      expect(mockRefundImage).not.toHaveBeenCalled()
      errorSpy.mockRestore()
    })

    it('leaves a picture the route may still be refunding (under 15 minutes old) alone', async () => {
      strandedImages = [unrefunded({ created_at: minutesAgo(2) })]

      await run()

      expect(mockRefundImage).not.toHaveBeenCalled()
    })

    it('stops retrying after a day, so a refund that keeps refusing does not alert for ever', async () => {
      strandedImages = [unrefunded({ created_at: minutesAgo(25 * 60) })]

      await run()

      expect(mockRefundImage).not.toHaveBeenCalled()
    })
  })

  it('reports a rejected read instead of reading it as an empty queue', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    imageReadError = { message: 'permission denied' }

    await run()

    expect(errorSpy).toHaveBeenCalledWith('[reap-stranded] ai_image read failed:', 'permission denied')
    errorSpy.mockRestore()
  })
})
