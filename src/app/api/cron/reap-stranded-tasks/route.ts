/**
 * Release RUNS and media work that a killed function left mid-flight (2026-07-26).
 *
 * ── The failure this exists for ──
 * A worker writes a terminal status at the END of its job. When Vercel kills the function at its
 * 300s ceiling — which a slow image render makes routine — that write never happens, and the row
 * stays `generating` (or `rendering`, or `processing`) forever. For the charged tables that also
 * means the refund, which lives in the same handler's `catch`, dies with it: real money left
 * deducted. Two `ai_image_generations` rows sat that way for 70 days.
 *
 * ── Why a reaper rather than "just make the job faster" ──
 * Faster jobs shrink the window; they do not close it. Any process that can be killed without
 * running its own cleanup needs something OUTSIDE it to notice — a deploy mid-job, an OOM, a
 * provider hang.
 *
 * ── Choosing the age ──
 * Deliberately generous, and the two failure directions are not symmetric: reaping too late leaves a
 * row stale for a few more minutes, while reaping too early kills live work and loses content the
 * operator is waiting for. Each sweep is therefore sized to a comfortable multiple of the longest
 * its own work can physically take, and CAS'd on the status it expects, so a slow-but-healthy job is
 * never overwritten by this cron.
 *
 * ── What this cron deliberately does NOT do (ENG-427, 2026-08-27) ──
 * It does not touch `agent_tasks`. Every non-terminal agent-task status belongs to
 * `/api/cron/agent-reconcile`, which runs every minute and settles from the Workflow runtime's own
 * verdict rather than from age. The long note at the former sweep site records why age is the wrong
 * instrument there and what the vacuous version of it cost.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { dispatchAudioSceneGeneration } from '@/lib/ai/audio-scene-dispatch'
import { settleFailedAudioSceneGeneration } from '@/lib/ai/process-audio-scene'
import { dispatchMusicGeneration } from '@/lib/ai/music-dispatch'
import { markMusicIndeterminate, settleFailedMusicGeneration } from '@/lib/ai/process-music'
import { settleMediaJob } from '@/lib/media-job/settle-media-job'
import { imageCreditsPerImage, imageModelIdFromStored } from '@/lib/ai/ai-image-models'
import { getDashScopeVoiceCloneAdapter, isDashScopeVoiceNotFound } from '@/lib/ai/dashscope-tts'
import { queryQwenAudioVoice } from '@/lib/ai/dashscope-qwen-audio-voice-clones'
import { deleteVoiceCloneSample, PRIVATE_VOICE_CLONE_BUCKET } from '@/lib/ai/voice-clone-storage'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { reapStrandedRenderVariants } from '@/lib/content/reap-stranded-render-variants'
import { closeStrandedRun } from '@/lib/agent/durable/stopped-task-runs'

export const maxDuration = 60

/**
 * How long past its start a task must be before it is considered dead.
 *
 * The serverless ceiling is 300s, so 15 minutes is three times the longest a turn can physically
 * run. Nothing legitimate lives here.
 */
function envInt(name: string, fallback: number): number {
  const n = parseInt(process.env[name] || '', 10)
  return Number.isFinite(n) && n > 0 ? n : fallback
}
const STRANDED_AFTER_MS = envInt('STRANDED_TASK_MINUTES', 15) * 60 * 1000

/**
 * AI Voice generations whose invocation died after the credit deduction.
 *
 * `/api/ai-voice` is synchronous: it charges upfront and refunds from a `catch` in
 * the same handler, so anything that stops the handler from running — the 300s
 * ceiling, a deploy mid-request, an OOM — takes the refund with it and leaves the
 * row `pending`/`processing` forever with the user's credits gone. The route now
 * bounds the provider call so it aborts with time to refund, which closes the
 * common cause; this is the backstop for every other one, because a process that
 * can be killed before its own cleanup needs something OUTSIDE it to notice.
 *
 * 15 minutes is three times the longest the route can physically run.
 */
const STRANDED_VOICE_AFTER_MS = envInt('STRANDED_VOICE_MINUTES', 15) * 60 * 1000

/** Bounded — each row costs a refund RPC plus a write. */
const STRANDED_VOICE_BATCH = envInt('STRANDED_VOICE_BATCH', 25)

/**
 * AI Image generations whose invocation died after the credit deduction.
 *
 * Identical shape to the voice sweep above, and it exists for the identical reason:
 * `/api/ai-images` charges upfront and records failure only in a per-row `catch` inside
 * the same handler, so anything that stops the handler — the 300s ceiling, a deploy
 * mid-request, an OOM — takes the refund with it and leaves the row `processing`
 * forever with the credits gone. The stranded rows then keep consuming that user's
 * per-user in-flight allowance, so the same user is refused on every later request.
 *
 * Two rows sat that way in production for 70 days (2026-06-16 to 2026-08-25) before a
 * hand-written census found them. Capping the slow models at one image per request
 * (`maxBatchFor`) removed the likely CAUSE; it cannot remove the failure, because a
 * process that can be killed before its own cleanup needs something OUTSIDE it to
 * notice. This is that something.
 *
 * 15 minutes is three times the longest the route can physically run (300s).
 */
const STRANDED_IMAGE_AFTER_MS = envInt('STRANDED_IMAGE_MINUTES', 15) * 60 * 1000

/** Bounded like the voice sweep — each row costs a refund RPC plus a write. */
const STRANDED_IMAGE_BATCH = envInt('STRANDED_IMAGE_BATCH', 25)

/**
 * ENG-2487 — how far back the sweep looks for a failed or cancelled picture the route never refunded.
 * A day is far longer than any route run, and keeps a row the refund keeps refusing (an alert each
 * tick) from being retried for ever.
 */
const UNREFUNDED_IMAGE_LOOKBACK_MS = 24 * 60 * 60 * 1000

/**
 * The description of the batch refund `/api/ai-images` made for failed pictures before ENG-2487.
 * It refunded them under their request, not their row, so their `credits_refunded` still reads
 * false: a request with this refund on its ledger is already paid back and is skipped. Only rows
 * made by a route deployed before ENG-2487 can match, so this is safe to delete a day after it is
 * live everywhere.
 */
const PRE_ENG_2487_BATCH_REFUND = 'AI Image refund: % image(s) failed'

/**
 * How many unrefunded failed pictures one tick reads before it drops the ones it must skip (old
 * batch-refunded requests, targeted edits). Wider than the refund batch, so skipped rows at the
 * front of the queue cannot hold back newer refundable ones for the whole lookback.
 */
const UNREFUNDED_IMAGE_SCAN = envInt('UNREFUNDED_IMAGE_SCAN', 500)

/** Detect only: Task 3 owns reconciliation, cleanup, and any proven-credit refund. */
const STRANDED_CLONE_PROVIDER_AFTER_MS = envInt('STRANDED_CLONE_PROVIDER_MINUTES', 15) * 60 * 1000
const STRANDED_CLONE_PROVIDER_BATCH = envInt('STRANDED_CLONE_PROVIDER_BATCH', 25)
const STRANDED_CLONE_ALERT_LEASE_MS = 5 * 60 * 1000

/** Cleanup work is leased separately from provider-attempt reconciliation. */
const STRANDED_CLONE_BATCH = envInt('STRANDED_CLONE_BATCH', 25)
const STRANDED_CLONE_CLAIM_LEASE_MS = 5 * 60 * 1000
const CLONE_CLEANUP_ITEM_MAX_MS = 15_000
const CLONE_CLEANUP_HEADROOM_MS = 10_000
/**
 * Below this much remaining budget the clone sweeps do not CLAIM at all.
 *
 * They run last, behind sweeps this file already documents as able to spend the whole ceiling. A
 * starved tick that still claims gets a cleanup deadline already in the past, aborts every provider
 * call instantly, and raises a `voice_clone_cleanup_failure` alert for all 25 rows — every tick,
 * forever, for clones that were never actually attempted. Not claiming is strictly better: the rows
 * stay unclaimed and the next tick, which starts with a fresh budget, picks them up.
 */
const CLONE_SWEEP_MIN_BUDGET_MS = 12_000
/** Concurrent provider + storage calls per sweep. 25-wide was one claim batch's worth in flight. */
const CLONE_SWEEP_CONCURRENCY = envInt('CLONE_SWEEP_CONCURRENCY', 5)

/**
 * Run `worker` over `items` with at most `limit` in flight.
 *
 * A throwing item is logged and skipped rather than propagated. Every row here has already been
 * CLAIMED, and the sweeps that follow have their own claimed rows: letting one unexpected throw
 * escape would abandon every remaining row mid-lease and 500 the whole cron tick. Each worker
 * already reports its own failures (ops alerts, counters); this is the backstop for the throw
 * nobody predicted.
 */
async function mapWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0
  const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor++]
      try {
        await worker(item)
      } catch (error) {
        console.error('[reap-stranded] sweep item threw:', error instanceof Error ? error.message : error)
      }
    }
  })
  await Promise.all(runners)
}

type StrandedCloneClaim = {
  id: string
  publisher_id: string
  dashscope_voice_id: string | null
  provider_adapter: 'qwen_tts_legacy' | 'qwen_audio'
  provider_status: 'deploying' | 'ok' | 'rejected' | 'unknown' | null
  ref_audio_path: string | null
  ref_audio_bucket: string | null
  credits_charged: number
  credits_refunded: boolean
  debit_confirmed: boolean
  billing_id: string
  recovery_action: 'commit' | 'release'
  claim_token: string
  claim_marker: string
}

type QwenAudioDeploymentClaim = {
  id: string
  publisher_id: string
  dashscope_voice_id: string
  provider_status: 'deploying' | 'unknown'
  ref_audio_path: string | null
  ref_audio_bucket: string | null
}

type QwenAudioRejectionClaim = {
  id: string
  publisher_id: string
  dashscope_voice_id: string
  ref_audio_path: string | null
  ref_audio_bucket: string | null
  claim_token: string
}

/** The `generating` runs sweep, bounded for the same reason. */
const STRANDED_RUNS_BATCH = envInt('STRANDED_RUNS_BATCH', 100)

const STRANDED_ERROR =
  'Stranded: the function was killed before it could write a terminal status (usually the 300s ' +
  'serverless ceiling). Released automatically so it stops holding a concurrency slot.'

function cleanupController(deadlineMs: number): { controller: AbortController; cancel: () => void } {
  const controller = new AbortController()
  const delayMs = deadlineMs - Date.now()
  if (delayMs <= 0) {
    controller.abort(new Error('Voice clone cleanup deadline expired'))
    return { controller, cancel: () => {} }
  }
  const timeout = setTimeout(
    () => controller.abort(new Error('Voice clone cleanup deadline expired')),
    delayMs,
  )
  return { controller, cancel: () => clearTimeout(timeout) }
}

async function cleanupCloneResources(
  row: Pick<StrandedCloneClaim,
    'publisher_id' | 'dashscope_voice_id' | 'provider_adapter' | 'ref_audio_path' | 'ref_audio_bucket'>,
  deadlineMs: number,
  providerMissing = false,
): Promise<boolean> {
  let complete = true
  const { controller, cancel } = cleanupController(deadlineMs)
  try {
    if (row.dashscope_voice_id && !providerMissing) {
      try {
        await getDashScopeVoiceCloneAdapter(row.provider_adapter)
          .deleteVoice(row.dashscope_voice_id, { signal: controller.signal })
      } catch (error) {
        if (!isDashScopeVoiceNotFound(error)) complete = false
      }
    }
    if (row.ref_audio_path) {
      if (!row.ref_audio_path.startsWith(`${row.publisher_id}/`)) {
        complete = false
      } else {
        try {
          await deleteVoiceCloneSample(
            row.ref_audio_bucket || PRIVATE_VOICE_CLONE_BUCKET,
            row.ref_audio_path,
            controller.signal,
          )
        } catch {
          complete = false
        }
      }
    }
  } finally {
    cancel()
  }
  return complete
}

export async function GET(request: NextRequest) {
  const cronDeadlineMs = Date.now() + maxDuration * 1_000
  // The `!cronSecret` arm is the load-bearing half, and it is the repo's standing pattern (see
  // `chat-attachments-cleanup`, `feed-build`, `poll-postforme-posts`). Without it an UNSET
  // `CRON_SECRET` interpolates to the literal string `Bearer undefined`, which any caller can send —
  // so the environment most likely to be misconfigured is exactly the one where this endpoint, which
  // fails live agent tasks and runs, becomes unauthenticated.
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = await createServiceClient()
  const cutoff = new Date(Date.now() - STRANDED_AFTER_MS).toISOString()
  let audioScenesDispatched = 0
  let audioScenesAlerted = 0
  let audioScenesRefunded = 0
  let audioSceneRecoveryFailed = false
  try {
    const { data: unsettled, error } = await client.from('audio_scene_generations')
      .select('id').eq('status', 'failed').eq('credits_refunded', false)
      .order('updated_at', { ascending: true }).order('id', { ascending: true }).limit(25)
    if (error) throw new Error('refund read')
    for (const row of unsettled ?? []) {
      if (Date.now() >= cronDeadlineMs - 12_000) break
      try {
        const result = await settleFailedAudioSceneGeneration(row.id)
        if (result.status === 'failed' && result.refunded) audioScenesRefunded += 1
      } catch {
        audioSceneRecoveryFailed = true
        console.error('[audio-scene] refund settlement deferred', { generationId: row.id })
      }
    }
  } catch {
    audioSceneRecoveryFailed = true
    console.error('[audio-scene] refund settlement sweep unavailable')
  }
  try { // rpc-trycatch-ok: { error } checked below; the try keeps one sweep from stopping the cron
    const audioCutoff = new Date(Date.now() - 15 * 60_000).toISOString()
    const { data: alerts, error: alertError } = await client.rpc('claim_stale_audio_scene_indeterminate_alerts', {
      p_stale_before: audioCutoff, p_limit: 25,
    })
    if (alertError) throw new Error('alert claim')
    for (const row of alerts ?? []) {
      console.error('[audio-scene] outcome requires reconciliation', {
        generationId: row.id, providerRequestId: row.provider_request_id,
        ageMs: Math.max(0, Date.now() - Date.parse(row.updated_at)), status: 'indeterminate',
      })
      audioScenesAlerted += 1
    }
    const { data: queued, error: queuedError } = await client.from('audio_scene_generations')
      .select('id').eq('status', 'queued').lt('updated_at', audioCutoff)
      .order('updated_at', { ascending: true }).order('id', { ascending: true }).limit(5)
    if (queuedError) throw new Error('queued read')
    // Reserve most of the tick for the existing billing/cleanup sweeps. Enqueue itself is bounded.
    const dispatchDeadline = Math.min(Date.now() + 15_000, cronDeadlineMs - 12_000)
    for (const row of queued ?? []) {
      if (Date.now() >= dispatchDeadline) break
      try {
        const dispatched = await dispatchAudioSceneGeneration(client, row.id)
        if (dispatched.started) audioScenesDispatched += 1
      } catch {
        audioSceneRecoveryFailed = true
        console.error('[audio-scene] queued dispatch deferred', { generationId: row.id })
      }
    }
  } catch {
    audioSceneRecoveryFailed = true
    console.error('[audio-scene] recovery sweep unavailable')
  }

  let musicDispatched = 0
  let musicAlerted = 0
  let musicRefunded = 0
  let musicMarkedIndeterminate = 0
  let musicRecoveryFailed = false
  try { // rpc-trycatch-ok: the recovery sweep checks every RPC error and catches transport failures.
    const musicCutoff = new Date(Date.now() - 15 * 60_000).toISOString()
    const { data: failed, error: failedError } = await client.from('music_generations')
      .select('id').eq('status', 'failed').eq('credits_refunded', false)
      .order('updated_at', { ascending: true }).order('id', { ascending: true }).limit(25)
    if (failedError) throw new Error('Music refund read')
    for (const row of failed ?? []) {
      if (Date.now() >= cronDeadlineMs - 12_000) break
      try {
        const result = await settleFailedMusicGeneration(row.id)
        if (result.status === 'failed' && result.refunded) musicRefunded += 1
      } catch {
        musicRecoveryFailed = true
        console.error('[music] refund settlement deferred', { generationId: row.id })
      }
    }

    const { data: dead, error: deadError } = await client.from('music_generations')
      .select('id,workflow_run_id').eq('status', 'generating').lt('updated_at', musicCutoff)
      .order('updated_at', { ascending: true }).order('id', { ascending: true }).limit(25)
    if (deadError) throw new Error('Music generating read')
    for (const row of dead ?? []) {
      if (Date.now() >= cronDeadlineMs - 12_000) break
      if (!row.workflow_run_id) continue
      try {
        const result = await markMusicIndeterminate({ generationId: row.id, workflowRunId: row.workflow_run_id })
        if (result.status === 'indeterminate') musicMarkedIndeterminate += 1
      } catch {
        musicRecoveryFailed = true
        console.error('[music] uncertain outcome marking deferred', { generationId: row.id })
      }
    }

    const { data: alerts, error: alertError } = await client.rpc('claim_stale_music_indeterminate_alerts', {
      p_stale_before: musicCutoff, p_limit: 25,
    })
    if (alertError) throw new Error('Music alert claim')
    for (const row of alerts ?? []) {
      console.error('[music] outcome requires reconciliation', {
        generationId: row.id, interactionId: row.interaction_id,
        ageMs: Math.max(0, Date.now() - Date.parse(row.updated_at)), status: 'indeterminate',
      })
      await reportOpsAlert(client, { kind: 'music_indeterminate', dedupeKey: row.id,
        message: 'Music generation needs provider outcome review',
        context: { generationId: row.id, interactionId: row.interaction_id } })
      musicAlerted += 1
    }

    const { data: queued, error: queuedError } = await client.from('music_generations')
      .select('id').eq('status', 'queued').lt('updated_at', musicCutoff)
      .order('updated_at', { ascending: true }).order('id', { ascending: true }).limit(5)
    if (queuedError) throw new Error('Music queued read')
    const dispatchDeadline = Math.min(Date.now() + 15_000, cronDeadlineMs - 12_000)
    for (const row of queued ?? []) {
      if (Date.now() >= dispatchDeadline) break
      try {
        const dispatched = await dispatchMusicGeneration(client, row.id)
        if (dispatched.started) musicDispatched += 1
      } catch {
        musicRecoveryFailed = true
        console.error('[music] queued dispatch deferred', { generationId: row.id })
      }
    }
  } catch {
    musicRecoveryFailed = true
    console.error('[music] recovery sweep unavailable')
  }

  /**
   * There is deliberately NO agent-task sweep here any more (ENG-427, 2026-08-27).
   *
   * ── What was here, and why it did nothing ──
   * This cron used to age `agent_tasks` rows in `['pending', 'processing', 'executing']` to `failed`.
   * Those three statuses no longer exist. `AgentTaskStatus` (`durable/contracts.ts`) is
   * `queued | dispatching | running | waiting | cancelling | completed | failed | cancelled |
   * needs_reconciliation`; no code path writes the old three, and a census of `agent_tasks` on
   * 2026-08-27 returned ZERO rows carrying any of them across 658 rows. The list was written on
   * 2026-07-26 for `runAgentLoop`, the request-bound turn the durable runtime replaced — that
   * function no longer exists in the tree. The sweep had matched nothing since.
   *
   * A vacuous guard is worse than no guard, because it reads as a live backstop: the docblock above
   * still promised to rescue a workspace "bricked for chat" through a three-concurrent-task gate the
   * chat route no longer has, and `ok` was computed from this arm's error — so the one signal a
   * monitor watches was structurally `true`.
   *
   * ── Why it is deleted rather than repointed at `running` ──
   * `/api/cron/agent-reconcile` already owns every non-terminal status, every minute, and settles
   * from a BETTER signal than age: it asks the Workflow runtime for the run's real status
   * (`reconciler.ts`, `getWorkflowRunStatus`) and mirrors a terminal verdict. Age cannot beat that.
   *
   * And age here would actively destroy work. A durable turn's wall clock is bounded by
   * `MAX_ACTIVE_EXECUTION_MS` (30 min) accumulated across steps, ENFORCED AT STEP BOUNDARIES — so a
   * single slow step carries a turn well past it before the cap can fire. Measured on the ENG-427
   * incident: task `c0c74b65` held `running` for 64 minutes and `ef0442a4` for 52+, both alive and
   * emitting step events throughout. Against this file's 15-minute window both would have been
   * killed mid-turn, losing content the operator was waiting for — the failure direction the "Choosing
   * the age" note above names as the worse one.
   *
   * The environment scope that guarded this sweep lives on in the reconciler's own candidate load
   * (`origin-env.ts`), so nothing was lost with it. `agent-turn-status-ownership.test.ts` pins the
   * invariant that made this rot silent: every non-terminal status must have a settler.
   */

  /**
   * Runs are swept SEPARATELY, not as a side effect of their task.
   *
   * A run can strand without its task doing so (the automation/cron path has runs and no agent task
   * at all), and a run that already produced its content output is NOT a failure — the work landed
   * and only the status write was lost. Marking that one `failed` would record a lie about a piece
   * that exists and is sitting in the operator's feed, so it is completed instead.
   */
  // Bounded and ordered. Each row below costs two sequential round trips, and this
  // loop sits AHEAD of the AI Voice sweep that returns real money — an unbounded
  // backlog here (produced by exactly the incident that strands voice charges) could
  // spend the whole 60s ceiling and silently starve it. Oldest-first so the bound
  // drains deterministically rather than handing back an arbitrary subset.
  const { data: staleRuns, error: staleRunsError } = await client
    .from('runs')
    .select('id')
    .eq('status', 'generating')
    .lt('created_at', cutoff)
    .order('created_at', { ascending: true })
    .limit(STRANDED_RUNS_BATCH)

  let runsCompleted = 0
  let runsFailed = 0

  for (const run of staleRuns ?? []) {
    // ENG-1022 — one rule, shared with the Stop paths: `completed` if it produced a piece.
    const closed = await closeStrandedRun(client, run.id)
    if (closed === 'completed') runsCompleted++
    else if (closed === 'failed') runsFailed++
  }

  // ENG-1022 — effect rows a Stop left `claimed` on an already-`cancelled` task. The rule (lease
  // expired 15+ minutes ago, zero credits, no tracked submission in flight) lives in the function, which reads
  // `agent_tasks` but writes only the private effect ledger. Best-effort: a miss waits a minute.
  let stoppedEffectsSettled = 0
  try { // rpc-trycatch-ok: { error } logged below; the try keeps one sweep from stopping the cron
    const { data, error } = await client.rpc('settle_stale_claimed_effects_of_cancelled_tasks', {
      p_limit: STRANDED_RUNS_BATCH,
    })
    if (error) console.error('[reap-stranded] stopped-task effect sweep failed:', error.message)
    else stoppedEffectsSettled = typeof data === 'number' ? data : 0
  } catch (error) {
    console.error('[reap-stranded] stopped-task effect sweep failed:', error instanceof Error ? error.message : error)
  }

  /** A process death after the provider call is first converted into the same
   * authoritative billing reconciliation state as an in-process timeout. Alert
   * delivery is then leased from the billing row, independently of clone status. */
  let cloneProviderAttemptsAlerted = 0
  const cloneProviderCutoff = new Date(Date.now() - STRANDED_CLONE_PROVIDER_AFTER_MS).toISOString()
  const alertLeaseCutoff = new Date(Date.now() - STRANDED_CLONE_ALERT_LEASE_MS).toISOString()
  const { data: strandedCloneAttempts, error: cloneAttemptReadError } = await client.rpc(
    'claim_stale_voice_clone_provider_alerts',
    {
      p_provider_stale_before: cloneProviderCutoff,
      p_alert_claim_stale_before: alertLeaseCutoff,
      p_limit: STRANDED_CLONE_PROVIDER_BATCH,
    },
  )

  if (cloneAttemptReadError) {
    console.error('[reap-stranded] voice-clone provider-attempt read failed:', cloneAttemptReadError.message)
  }
  for (const row of strandedCloneAttempts ?? []) {
    const { error: markUnknownError } = await client.rpc('mark_voice_clone_provider_unknown', {
      p_clone_id: row.id,
      p_publisher_id: row.publisher_id,
      p_error_code: 'timeout',
      p_provider_voice_id: null,
      p_provider_model: null,
    })
    if (markUnknownError) {
      console.error(`[reap-stranded] voice-clone unknown-outcome transition failed for ${row.id}:`, markUnknownError.message)
    }
  }

  const { data: reconciliationAlerts, error: reconciliationAlertError } = await client.rpc(
    'claim_voice_clone_reconciliation_alerts',
    { p_claim_stale_before: alertLeaseCutoff, p_limit: STRANDED_CLONE_PROVIDER_BATCH },
  )
  if (reconciliationAlertError) {
    console.error('[reap-stranded] voice-clone reconciliation alert claim failed:', reconciliationAlertError.message)
  }
  for (const row of reconciliationAlerts ?? []) {
    const alertResult = await reportOpsAlert(client, {
      kind: 'voice_clone_provider_reconciliation',
      dedupeKey: row.preferred_name,
      message: `Provider enrollment ${row.preferred_name} requires reconciliation`,
      context: {
        cloneId: row.clone_id,
        publisherId: row.publisher_id,
        preferredName: row.preferred_name,
        lifecycleMarker: 'provider_registration_started',
        action: 'Search DashScope by preferred_name, then attach or delete the result before retrying.',
        runbook: 'docs/operations/runbooks/voice-clone-provider-reconciliation.md',
      },
    })
    // An ALLOWLIST, not `!== 'dropped'`. Only these three outcomes mean an alert row is live; anything
    // else — the reporter's best-effort swallow, or an outcome a future change adds — releases the
    // lease so the next tick retries. That is the safe direction: re-alerting is noise, but marking an
    // undelivered alert delivered strands the clone with nobody told. See report-ops-alert.ts.
    const alerted = alertResult?.outcome === 'inserted'
      || alertResult?.outcome === 'bumped'
      || alertResult?.outcome === 'reopened'
    const { error: finishAlertError } = await client.rpc('complete_voice_clone_reconciliation_alert', {
      p_billing_id: row.billing_id,
      p_claim_token: row.claim_token,
      p_delivered: alerted,
    })
    if (finishAlertError) {
      console.error(`[reap-stranded] voice-clone alert finalization failed for ${row.clone_id}:`, finishAlertError.message)
    }
    if (alerted) cloneProviderAttemptsAlerted++
  }

  /**
   * AI Voice: refund first, THEN mark failed.
   *
   * That order is load-bearing. `refund_voice_credits` is made idempotent by
   * flipping `credits_refunded` on the row itself, so the row must still exist and
   * still be unrefunded when the refund runs — marking it failed first would be
   * harmless, but deleting or losing it is not, and the refund's own guard is what
   * makes a second sweep a no-op rather than a double credit.
   *
   * Only rows whose refund SUCCEEDS are described as refunded, for the same reason
   * the route no longer asserts it: `refundVoiceCredits` returns false on an RPC
   * error, a missing credits row, and the balance ceiling, and it has already
   * raised an alert in those cases.
   *
   * A person can cancel a stuck reading without a refund. This sweep does not
   * read cancelled rows, so that cancel is not refunded here. A stuck reading
   * that is still pending or processing is marked failed and refunded once.
   */
  let voiceRefunded = 0
  let voiceRefundFailed = 0
  const voiceCutoff = new Date(Date.now() - STRANDED_VOICE_AFTER_MS).toISOString()
  const { data: strandedVoice, error: voiceReadError } = await client
    .from('ai_voice_generations')
    .select('id, publisher_id, credits_charged, credits_refunded')
    .in('status', ['pending', 'processing'])
    .lt('created_at', voiceCutoff)
    .order('created_at', { ascending: true })
    .limit(STRANDED_VOICE_BATCH)

  if (voiceReadError) {
    // Loud, for the same reason as the graphics read: an unreported rejected read
    // is indistinguishable from an empty queue, and this one is holding credits.
    console.error('[reap-stranded] ai_voice read failed:', voiceReadError.message)
  }

  for (const row of strandedVoice ?? []) {
    // Three distinct cases, and they must not be collapsed:
    //  - nothing was ever charged (or it is already returned) → no refund to make
    //  - the refund succeeds now
    //  - the refund fails, which is the only one that means the user is out of pocket
    const charged = row.credits_charged ?? 0
    const nothingToRefund = row.credits_refunded || charged <= 0
    const refunded = nothingToRefund
      ? false
      : await settleMediaJob(
        client,
        'voice',
        // No status passed: the settle re-reads the row, so one the route finalized since this
        // batch was selected reads `completed` and is never refunded (ENG-2487).
        { id: row.id, publisherId: row.publisher_id, amount: charged },
        { kind: 'failed', reason: 'timeout' },
      ) === 'refunded'

    const { error: markError } = await client
      .from('ai_voice_generations')
      .update({
        status: 'failed',
        error_code: 'timeout',
        // The FAILURE REASON only. Refund state is rendered from `credits_refunded`
        // — the column the refund itself sets — so it stays true after an operator
        // remediates, and the UI never prints the verdict twice.
        error_message: 'Generation was interrupted and did not finish.',
      })
      .eq('id', row.id)
      // CAS: never overwrite a terminal status the route itself just wrote.
      .in('status', ['pending', 'processing'])

    // Counted BEFORE the mark-failed result is inspected: the money already moved,
    // and a rejected status write must not make a real refund invisible in the
    // tick that performed it.
    if (refunded) voiceRefunded++
    else if (!nothingToRefund) voiceRefundFailed++

    if (markError) {
      console.error(`[reap-stranded] ai_voice mark-failed rejected for ${row.id}:`, markError.message)
    }
  }

  /**
   * AI Images: refund first, THEN mark failed — the same order, and load-bearing for the
   * same reason as the voice sweep above. A cancelled picture is not selected, so a
   * stuck picture a person already stopped is not refunded here. A stuck picture that
   * is still pending or processing is marked failed and refunded once. `refund_image_credits` is made idempotent by
   * flipping `credits_refunded` on the row itself, so the row must still exist and still
   * be unrefunded when the refund runs. Marking failed first would not double-refund, but
   * it would move the row out of this sweep's own selection, so a refund that then failed
   * could never be retried by a later tick.
   *
   * The amount is `imageCreditsPerImage(model, row.quality)` (usage cents, ENG-1142), not a stored
   * per-row charge, because the route deducts exactly that per inserted row (priced by model and
   * quality; a GPT image's hold only settles down once it COMPLETES, so a stranded one still holds
   * all of it) and this table has no `credits_charged` column. **If image pricing ever depends on anything the
   * row does not store, add `credits_charged` to the row and read it here** — refunding less
   * than the route charged silently short-changes the user.
   */
  let imagesRefunded = 0
  let imagesRefundFailed = 0
  const imageCutoff = new Date(Date.now() - STRANDED_IMAGE_AFTER_MS).toISOString()
  const { data: strandedImages, error: imageReadError } = await client
    .from('ai_image_generations')
    .select('id, publisher_id, credits_refunded, quality, model')
    .in('status', ['pending', 'processing'])
    .lt('created_at', imageCutoff)
    .order('created_at', { ascending: true })
    .limit(STRANDED_IMAGE_BATCH)

  if (imageReadError) {
    // Loud, for the same reason as the voice read: an unreported rejected read is
    // indistinguishable from an empty queue, and this one is holding credits.
    console.error('[reap-stranded] ai_image read failed:', imageReadError.message)
  }

  // ENG-2374: a targeted edit's row carries the edit's id. Its usage is held, charged and released on
  // `seedream_image_edit_billing` (ref `se:<billing id>`), so this sweep closes the row and refunds nothing.
  let seedreamEditIds: Set<string> | null = new Set()
  if (strandedImages?.length) {
    const { data: edits, error: editReadError } = await client
      .from('seedream_image_edits')
      .select('id')
      .in('id', strandedImages.map(row => row.id))
    if (editReadError || !edits) {
      console.error('[reap-stranded] seedream edit read failed:', editReadError?.message ?? 'no data')
      seedreamEditIds = null
    } else {
      seedreamEditIds = new Set(edits.map(edit => edit.id))
    }
  }

  // Unknown which rows are edits: leave them all for the next tick.
  /** ENG-2487 — rows this sweep handled; the unrefunded-failed sweep below skips them this tick. */
  const sweptImageIds = new Set<string>((strandedImages ?? []).map(row => row.id))
  for (const row of seedreamEditIds ? strandedImages ?? [] : []) {
    const nothingToRefund = row.credits_refunded === true || seedreamEditIds?.has(row.id) === true
    const refunded = nothingToRefund
      ? false
      : await settleMediaJob(
        client,
        'image',
        {
          id: row.id,
          publisherId: row.publisher_id,
          amount: imageCreditsPerImage(imageModelIdFromStored(row.model) ?? row.model ?? '', row.quality),
          // No status: re-read, as the voice sweep above.
        },
        { kind: 'failed', reason: 'timeout' },
      ) === 'refunded'

    const { error: markError } = await client
      .from('ai_image_generations')
      .update({
        status: 'failed',
        // The FAILURE REASON only. Refund state is rendered from `credits_refunded` — the
        // column the refund itself sets — so it survives an operator remediation and the
        // UI never prints the verdict twice.
        error_message: 'Generation was interrupted and did not finish.',
      })
      .eq('id', row.id)
      // CAS: never overwrite a terminal status the route itself just wrote.
      .in('status', ['pending', 'processing'])

    // Counted BEFORE the mark-failed result is inspected: the money already moved, and a
    // rejected status write must not make a real refund invisible in the tick that made it.
    if (refunded) imagesRefunded++
    else if (!nothingToRefund) imagesRefundFailed++

    if (markError) {
      console.error(`[reap-stranded] ai_image mark-failed rejected for ${row.id}:`, markError.message)
    }
  }

  /**
   * ENG-2487 — a picture that already reads `failed` but was never refunded: the route was killed
   * before its per-picture refund, that refund failed, or the route could not tell whether its own
   * `failed` write landed (ENG-1644) and left it here. Each is refunded once through
   * `refund_image_credits`, which flips `credits_refunded`; the status is already terminal, so
   * nothing is written. Only rows the image route made (they carry a `media_request_id`), never a
   * targeted edit (its own billing row owns the usage), and never a request the pre-ENG-2487 batch
   * refund already paid back. `cancelled` is never read: a person who stops a stuck picture is told
   * its usage was not returned (`cancel-rule.ts`), and the route refunds the pictures it cancels
   * itself. Rows the sweep above handled this tick are skipped. A read that fails leaves every row
   * for the next tick.
   */
  const { data: unrefundedImages, error: unrefundedReadError } = await client
    .from('ai_image_generations')
    .select('id, publisher_id, status, quality, model, media_request_id')
    .eq('status', 'failed')
    .eq('credits_refunded', false)
    .not('media_request_id', 'is', null)
    .gte('created_at', new Date(Date.now() - UNREFUNDED_IMAGE_LOOKBACK_MS).toISOString())
    .lt('created_at', imageCutoff)
    .order('created_at', { ascending: true })
    .limit(UNREFUNDED_IMAGE_SCAN)
  if (unrefundedReadError) {
    console.error('[reap-stranded] unrefunded ai_image read failed:', unrefundedReadError.message)
  }

  let refundable: typeof unrefundedImages = []
  if (unrefundedImages?.length) {
    const ids = unrefundedImages.map(row => row.id)
    const requestIds = [...new Set(unrefundedImages.map(row => String(row.media_request_id)))]
    const [{ data: edits, error: editError }, { data: batchRefunds, error: ledgerError }] = await Promise.all([
      client.from('seedream_image_edits').select('id').in('id', ids),
      client
        .from('credit_transactions')
        .select('media_request_id')
        .eq('type', 'refund')
        .in('media_request_id', requestIds)
        .like('description', PRE_ENG_2487_BATCH_REFUND),
    ])
    if (editError || !edits || ledgerError || !batchRefunds) {
      console.error('[reap-stranded] unrefunded ai_image checks failed:', editError?.message ?? ledgerError?.message ?? 'no data')
    } else {
      const editIds = new Set(edits.map(edit => edit.id))
      const paidBack = new Set(batchRefunds.map(refund => String(refund.media_request_id)))
      refundable = unrefundedImages
        .filter(row => !editIds.has(row.id) && !paidBack.has(String(row.media_request_id)) && !sweptImageIds.has(row.id))
        .slice(0, STRANDED_IMAGE_BATCH)
    }
  }

  for (const row of refundable) {
    const refunded = await settleMediaJob(
      client,
      'image',
      {
        id: row.id,
        publisherId: row.publisher_id,
        amount: imageCreditsPerImage(imageModelIdFromStored(row.model) ?? row.model ?? '', row.quality),
        status: row.status,
      },
      { kind: 'failed', reason: 'failed, not refunded' },
    ) === 'refunded'
    if (refunded) imagesRefunded++
    else imagesRefundFailed++
  }

  /** Reserved registrations are recovered from the domain ledger. A persisted
   * provider acceptance is committed; a definitely pre-provider strand is cleaned
   * and released. Unknown provider outcomes are never present in this claim. */
  let cloneRegistrationsFailed = 0
  let cloneRegistrationsRecovered = 0
  /**
   * MONEY counters, not RPC counters. `cloneRefunded` moves only when a completion RPC reports the
   * reservation reached `released` — i.e. the credits are back on the balance. `cloneRefundFailed`
   * moves only when the RPC errored, which is the one case where the money state is unknown and a
   * human has to look. Reading an RPC error as "refund failed" (or leaving `cloneRefunded` at a
   * hardcoded zero) makes the endpoint report 0 refunds during an incident where refunds ARE landing.
   */
  const REFUND_RELEASED_OUTCOME = 'released'
  /** True while there is enough of the 60s ceiling left for a clone sweep to do real provider work. */
  const hasCloneSweepBudget = () =>
    cronDeadlineMs - CLONE_CLEANUP_HEADROOM_MS - Date.now() >= CLONE_SWEEP_MIN_BUDGET_MS
  let cloneSweepsSkipped = 0
  const skipCloneSweep = (sweep: string) => {
    cloneSweepsSkipped++
    console.warn(`[reap-stranded] skipping ${sweep}: earlier sweeps consumed the tick budget`)
  }
  const rpcOutcome = (result: { data: unknown }): string | null => {
    const row = (Array.isArray(result.data) ? result.data[0] : result.data) as { outcome?: unknown } | null
    return typeof row?.outcome === 'string' ? row.outcome : null
  }
  let cloneRefunded = 0
  let cloneRefundFailed = 0
  let cloneCleanupFailed = 0
  let cloneCreditUnconfirmed = 0
  const cloneCutoff = new Date(Date.now() - STRANDED_VOICE_AFTER_MS).toISOString()
  const cloneClaimLeaseCutoff = new Date(Date.now() - STRANDED_CLONE_CLAIM_LEASE_MS).toISOString()

  const settleQwenRejection = async (row: QwenAudioRejectionClaim, providerMissing = false) => {
    const cleanupComplete = await cleanupCloneResources({
      ...row,
      provider_adapter: 'qwen_audio',
    }, Math.min(
      cronDeadlineMs - CLONE_CLEANUP_HEADROOM_MS,
      Date.now() + CLONE_CLEANUP_ITEM_MAX_MS,
    ), providerMissing)
    const completed = await client.rpc('complete_qwen_audio_voice_rejection', {
      p_clone_id: row.id,
      p_publisher_id: row.publisher_id,
      p_claim_token: row.claim_token,
      p_cleanup_complete: cleanupComplete,
    })
    if (!cleanupComplete || completed.error) {
      if (!cleanupComplete) cloneCleanupFailed++
      if (completed.error) {
        cloneRefundFailed++
        console.error('[reap-stranded] Qwen-Audio cleanup completion failed:', completed.error.message)
      }
      await reportOpsAlert(client, {
        kind: 'voice_clone_cleanup_failure',
        dedupeKey: row.id,
        message: 'A rejected Qwen-Audio registration has cleanup remaining',
        context: { providerAdapter: 'qwen_audio' },
      })
      return
    }
    if (rpcOutcome(completed) === REFUND_RELEASED_OUTCOME) cloneRefunded++
    cloneRegistrationsFailed++
  }

  // Reclaim a rejection persisted by a refresh/reaper that died before it
  // could clean up, plus expired cleanup leases from interrupted attempts.
  if (!hasCloneSweepBudget()) skipCloneSweep('qwen-audio rejection cleanup')
  else {
    const { data: rejectedClaims, error: rejectedClaimError } = await client.rpc(
      'claim_stale_qwen_audio_voice_rejections',
      {
        p_stale_before: cloneCutoff,
        p_claim_stale_before: cloneClaimLeaseCutoff,
        p_limit: STRANDED_CLONE_BATCH,
      },
    )
    if (rejectedClaimError) {
      console.error('[reap-stranded] Qwen-Audio rejected cleanup claim failed')
    }
    await mapWithConcurrency(
      (rejectedClaims ?? []) as QwenAudioRejectionClaim[],
      CLONE_SWEEP_CONCURRENCY,
      (row) => settleQwenRejection(row),
    )
  }

  if (!hasCloneSweepBudget()) skipCloneSweep('qwen-audio deployment reconciliation')
  else {
  const { data: qwenDeployments, error: qwenDeploymentClaimError } = await client.rpc(
    'claim_stale_qwen_audio_voice_deployments',
    { p_stale_before: cloneCutoff, p_limit: STRANDED_CLONE_BATCH },
  )
  if (qwenDeploymentClaimError) {
    console.error('[reap-stranded] Qwen-Audio deployment claim failed')
  }
  await mapWithConcurrency((qwenDeployments ?? []) as QwenAudioDeploymentClaim[], CLONE_SWEEP_CONCURRENCY, (async (row) => {
    let providerStatus: 'deploying' | 'ok' | 'rejected' | 'unknown'
    let providerMissing = false
    try {
      providerStatus = (await queryQwenAudioVoice({
        voiceId: row.dashscope_voice_id,
        deadlineMs: Math.min(
          cronDeadlineMs - CLONE_CLEANUP_HEADROOM_MS,
          Date.now() + CLONE_CLEANUP_ITEM_MAX_MS,
        ),
      })).status
    } catch (error) {
      if (isDashScopeVoiceNotFound(error)) {
        providerStatus = 'rejected'
        providerMissing = true
      } else {
        console.error('[reap-stranded] Qwen-Audio deployment query failed')
        return
      }
    }

    const { data: persisted, error: statusError } = await client.from('cloned_voices').update({
      provider_status: providerStatus,
      updated_at: new Date().toISOString(),
    }).eq('id', row.id)
      .eq('publisher_id', row.publisher_id)
      .eq('status', 'registering')
      .eq('provider_adapter', 'qwen_audio')
      .eq('provider_status', row.provider_status)
      .eq('dashscope_voice_id', row.dashscope_voice_id)
      .select('id').maybeSingle()
    if (statusError) {
      console.error('[reap-stranded] Qwen-Audio deployment status persistence failed')
      return
    }
    if (!persisted || providerStatus === 'deploying' || providerStatus === 'unknown') return

    if (providerStatus === 'ok') {
      const committed = await client.rpc('commit_voice_clone_charge', {
        p_clone_id: row.id,
        p_publisher_id: row.publisher_id,
      })
      if (committed.error) {
        cloneCreditUnconfirmed++
        await reportOpsAlert(client, {
          kind: 'voice_clone_credit_reconciliation',
          dedupeKey: row.id,
          message: 'A Qwen-Audio provider acceptance is awaiting atomic commit',
          context: { phase: 'deployment-query-commit' },
        })
      } else cloneRegistrationsRecovered++
      return
    }

    const claimed = await client.rpc('claim_qwen_audio_voice_rejection', {
      p_clone_id: row.id,
      p_publisher_id: row.publisher_id,
      p_claim_stale_before: cloneClaimLeaseCutoff,
    })
    if (claimed.error) {
      console.error('[reap-stranded] Qwen-Audio rejected cleanup claim failed')
      return
    }
    const rejection = (Array.isArray(claimed.data) ? claimed.data[0] : claimed.data) as QwenAudioRejectionClaim | null
    if (rejection) await settleQwenRejection(rejection, providerMissing)
  }))
  }

  if (!hasCloneSweepBudget()) skipCloneSweep('stranded voice-clone recovery')
  else {
  const { data: strandedClones, error: cloneClaimError } = await client.rpc('claim_stale_voice_clone_reaps', {
    p_stale_before: cloneCutoff,
    p_claim_stale_before: cloneClaimLeaseCutoff,
    p_limit: STRANDED_CLONE_BATCH,
  })

  if (cloneClaimError) {
    console.error('[reap-stranded] voice-clone reap claim failed:', cloneClaimError.message)
  }

  await mapWithConcurrency((strandedClones ?? []) as StrandedCloneClaim[], CLONE_SWEEP_CONCURRENCY, (async (row) => {
    if (row.recovery_action === 'commit') {
      const committed = await client.rpc('complete_voice_clone_recovery', {
        p_clone_id: row.id,
        p_publisher_id: row.publisher_id,
        p_action: 'commit',
        p_claim_token: row.claim_token,
        p_cleanup_complete: false,
      })
      if (committed.error) {
        cloneCreditUnconfirmed++
        await reportOpsAlert(client, {
          kind: 'voice_clone_credit_reconciliation', dedupeKey: row.id,
          message: `Voice clone ${row.id} has a provider acceptance awaiting atomic commit`,
          context: { publisherId: row.publisher_id, billingId: row.billing_id, phase: 'reaper-commit' },
        })
      } else {
        cloneRegistrationsRecovered++
      }
      return
    }

    const cleanupDeadlineMs = Math.min(
      cronDeadlineMs - CLONE_CLEANUP_HEADROOM_MS,
      Date.now() + CLONE_CLEANUP_ITEM_MAX_MS,
    )
    const cleanupComplete = await cleanupCloneResources(row, cleanupDeadlineMs)

    if (!cleanupComplete) {
      cloneCleanupFailed++
      await reportOpsAlert(client, {
        kind: 'voice_clone_cleanup_failure',
        dedupeKey: row.id,
        message: 'A voice clone has interrupted-registration cleanup remaining',
        context: { providerAdapter: row.provider_adapter },
      })
      return
    }

    const released = await client.rpc('complete_voice_clone_recovery', {
      p_clone_id: row.id,
      p_publisher_id: row.publisher_id,
      p_action: 'release',
      p_claim_token: row.claim_token,
      p_cleanup_complete: true,
    })
    if (released.error) {
      cloneRefundFailed++
      console.error(`[reap-stranded] voice-clone reservation release failed for ${row.id}:`, released.error.message)
    } else {
      if (rpcOutcome(released) === REFUND_RELEASED_OUTCOME) cloneRefunded++
      cloneRegistrationsFailed++
    }
  }))
  }

  if (
    runsFailed ||
    runsCompleted ||
    stoppedEffectsSettled ||
    voiceRefunded ||
    voiceRefundFailed ||
    imagesRefunded ||
    imagesRefundFailed ||
    cloneProviderAttemptsAlerted ||
    cloneRegistrationsFailed ||
    cloneRegistrationsRecovered ||
    cloneRefunded ||
    cloneRefundFailed ||
    cloneCleanupFailed ||
    cloneCreditUnconfirmed
  ) {
    console.warn('[reap-stranded] released', {
      runsFailed,
      runsCompleted,
      stoppedEffectsSettled,
      voiceRefunded,
      // Not routine: the user is still out of pocket and a refund alert was raised.
      voiceRefundFailed,
      imagesRefunded,
      // Same: still out of pocket, alert already raised by the refund (settleMediaJob → refundImageCredits).
      imagesRefundFailed,
      cloneProviderAttemptsAlerted,
      cloneRegistrationsFailed,
      cloneRegistrationsRecovered,
      cloneRefunded,
      cloneRefundFailed,
      cloneCleanupFailed,
      cloneCreditUnconfirmed,
      olderThanMinutes: STRANDED_AFTER_MS / 60_000,
    })
  }

  // ENG-690 — carousel render variants a killed function left at `rendering` / `queued`. Failed
  // with `error: 'stranded'` once they are twenty minutes old (past every render ceiling; the
  // effect lease and the manual route are asserted in its test); never retried — the slide
  // credits are already spent. It reads only the variants table: this cron does not touch
  // `agent_tasks` (see the docblock). Last, on what is left of this function's budget (the clone
  // sweep above may have used most of it), so a backlog tick cannot overrun `maxDuration` and
  // lose the response with the primary `ok` in it.
  const strandedVariants = await reapStrandedRenderVariants(client, {
    deadlineMs: cronDeadlineMs - CLONE_CLEANUP_HEADROOM_MS,
  })

  // `ok` reflects the PRIMARY sweep, not merely "the handler returned". A failing sweep was once
  // logged and then reported as a healthy 200, so the one signal a monitor watches stayed green
  // while stranded rows kept accumulating — invisible for exactly as long as it matters.
  //
  // ENG-427 re-based this off the agent-task sweep, which had become vacuous: a query matching zero
  // rows never errors, so `ok` was structurally `true` and this comment was describing its own
  // failure. The stranded-`generating` runs sweep is the primary one now — it is first, it is what
  // an operator feels (a feed row stuck mid-generation), and unlike the arm it replaces its filter
  // matches rows that actually exist.
  //
  // The `tasks` counter is GONE from the payload rather than pinned at 0. A counter that can only
  // ever report zero is the same lie in a different shape, and a consumer reading it should break
  // loudly rather than quietly read calm.
  return NextResponse.json({
    ok: !staleRunsError && !audioSceneRecoveryFailed && !musicRecoveryFailed,
    ...(staleRunsError ? { error: staleRunsError.message } : {}),
    reaped: {
      audioScenesDispatched,
      audioScenesAlerted,
      audioScenesRefunded,
      musicDispatched,
      musicAlerted,
      musicRefunded,
      musicMarkedIndeterminate,
      runsFailed,
      runsCompleted,
      stoppedEffectsSettled,
      voiceRefunded,
      voiceRefundFailed,
      imagesRefunded,
      imagesRefundFailed,
      cloneProviderAttemptsAlerted,
      cloneRegistrationsFailed,
      cloneRegistrationsRecovered,
      cloneRefunded,
      cloneRefundFailed,
      cloneCleanupFailed,
      cloneCreditUnconfirmed,
      renderVariantsStranded: strandedVariants.reaped,
      ...(strandedVariants.error ? { renderVariantsError: strandedVariants.error } : {}),
    },
  })
}
