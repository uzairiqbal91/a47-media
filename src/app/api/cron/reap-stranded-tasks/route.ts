/**
 * Release agent tasks and runs that a killed function left mid-flight (2026-07-26).
 *
 * ── The failure this exists for ──
 * `runAgentLoop` writes a terminal status at the END of a turn. When Vercel kills the function at its
 * 300s ceiling — which a slow image render makes routine — that write never happens, and the row
 * stays `executing` (or `generating`) forever.
 *
 * That is not merely untidy. The chat route caps a workspace at THREE concurrent tasks to stop cost
 * amplification, counting exactly these statuses. Measured on 2026-07-26: three stranded tasks aged
 * 15, 44 and 47 minutes had pinned a workspace at its ceiling, and every new message came back 429
 * "Too many active tasks". Nothing would ever have cleared them, so the workspace was bricked for
 * chat until someone edited the database by hand. The same rows also inflate the in-flight count the
 * content library now shows, which is how an operator sees "four generating" with three chats.
 *
 * ── Why a reaper rather than "just make the turn faster" ──
 * Faster turns shrink the window; they do not close it. Any process that can be killed without
 * running its own cleanup needs something OUTSIDE it to notice. The image work moving to a
 * background job removes the main cause, and this stays as the backstop for every other cause —
 * a deploy mid-turn, an OOM, a provider hang.
 *
 * ── Choosing the age ──
 * Deliberately generous. A turn that is genuinely still running must never be reaped out from under
 * a working stream, and the two failure directions are not symmetric: reaping too late leaves a slot
 * blocked for a few more minutes, while reaping too early kills live work and loses content the
 * operator is waiting for. `runAgentLoop` cannot outlive the function ceiling, so anything past a
 * comfortable multiple of it is provably dead rather than probably dead.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { refundVoiceCredits } from '@/lib/credits/refund-voice-credits'
import { refundCloneCredits } from '@/lib/credits/refund-clone-credits'
import { deleteDashScopeVoice, isDashScopeVoiceNotFound } from '@/lib/ai/dashscope-tts'
import {
  VOICE_CLONE_PROVIDER_ALERTED_MARKER,
  VOICE_CLONE_PROVIDER_ALERTING_MARKER,
  VOICE_CLONE_PROVIDER_ATTEMPT_MARKER,
} from '@/lib/ai/voice-clones'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { RUN_STATUS_AWAITING_IMAGE, RUN_STATUS_RENDERING } from '@/lib/content/graphics-queue-status'
import {
  LAST_CLAIM_AT_PATH,
  MIN_PLAUSIBLE_QUEUE_CLOCK,
  QUEUED_AT_PATH,
  readGraphicsQueueMeta,
  resolveStrandedGraphicRun,
  resolveStrandedQueuedGraphicRun,
} from '@/lib/content/graphics-queue'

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
 * ENG-179 KTD4 — the graphics queue's own window, and the two directions it must get right.
 *
 * `awaiting_image` is swept on its OWN longer window (ENG-184), because a disabled or misconfigured
 * cron leaves rows here forever and blocks automation's in-progress guard. But age ALONE cannot tell
 * the two cases apart, and this is the direction that destroys work: the drain claims one graphic per
 * minute (`MAX_GRAPHICS_PER_TICK` = 1, `vercel.json` runs it `* * * * *`), so a burst deeper than
 * ~60 rows leaves its tail past a 60-minute cutoff while the queue is draining perfectly healthily —
 * and because the drain serves oldest-first, the rows that age out are the ones about to be rendered.
 * So the sweep additionally demands POSITIVE EVIDENCE THAT THE DRAIN IS DEAD (`graphicsDrainLooksDead`
 * below). A long queue is not a stranded queue.
 *
 * `rendering` IS swept, because a worker killed mid-render leaves exactly that state and nothing
 * else will ever move it. The window is sized to the render's worst case with room to spare: the
 * render bounds itself at 270s and the route at 300s, so 30 minutes is six times the longest a
 * render can physically take.
 *
 * Both clocks live in `metadata.graphics_queue` — `queued_at` for the queue wait,
 * `rendering_started_at` for the claim — NOT in `runs.created_at`. A graphic that failed, sat failed
 * for an hour and was then retried would be older than any sensible window the moment it re-enters
 * either state, so a `created_at` cutoff would kill healthy work on its very first tick. The queue
 * sweep therefore has NO `created_at` fallback at all: an unstamped row is left for a human, exactly
 * like the unparseable clock below it. Verified on prod 2026-07-26 before removing it — zero
 * `awaiting_image` rows exist and no run has ever carried a `rendering_started_at` — so nothing is
 * abandoned by refusing to guess. A future population that needs sweeping gets a backfill stamping
 * `queued_at`, never a fallback that reads a clock this module's own doc comments forbid.
 */
const GRAPHIC_RENDER_STRANDED_AFTER_MS = envInt('STRANDED_GRAPHIC_MINUTES', 30) * 60 * 1000
const GRAPHIC_QUEUE_STRANDED_AFTER_MS = envInt('STRANDED_GRAPHIC_QUEUE_MINUTES', 60) * 60 * 1000

/**
 * How many stranded queue rows one tick resolves.
 *
 * The `rendering` sweep needs no bound — one graphic renders per tick, so that status holds a handful
 * of rows. `awaiting_image` is the opposite: its whole reason for existing in this cron is the case
 * where the drain has STOPPED, which is precisely when it grows without limit. Each row here costs up
 * to five sequential round trips (output read, run CAS, card read-modify-write, conversation check,
 * chat insert), so an unbounded backlog inside `maxDuration = 60` gets the function killed partway
 * through — starving the two sweeps below it, which are this endpoint's original purpose. A bounded
 * slice per tick still drains: the cron runs every 5 minutes and each row is taken by CAS.
 */
const STRANDED_QUEUE_BATCH = envInt('STRANDED_GRAPHIC_QUEUE_BATCH', 25)

/**
 * How many claim receipts the liveness probe examines.
 *
 * The probe pre-filters in the query and then validates in JS, because a jsonb comparison is
 * LEXICOGRAPHIC: one malformed or far-future value (`'9999-...'`, a stray letter) sorts above every
 * cutoff and would stand as proof of life forever, permanently disabling the recovery this sweep
 * exists to perform. Parsing a bounded candidate set means no single bad row can vouch for the drain.
 * Missing a genuine recent claim would require this many corrupt rows all sorting above the cutoff;
 * `runs.metadata` is service-role-only and every writer uses `toISOString()`, so that is corruption,
 * not input.
 */
const CLAIM_PROBE_CANDIDATES = 50

/**
 * How far ahead of this function's clock a claim receipt may sit and still count.
 *
 * The receipt is written by a DIFFERENT serverless instance, so a few seconds of skew is ordinary and
 * must not be read as corruption — rejecting a stamp written moments ago would declare a live drain
 * dead and fail the backlog it is actively serving. Anything beyond this is not skew, and treating it
 * as proof of life would suppress recovery indefinitely.
 */
const CLAIM_SKEW_TOLERANCE_MS = 5 * 60 * 1000

/** Statuses that consume a concurrency slot — the same list the chat route counts. */
const IN_FLIGHT_TASK_STATUSES = ['pending', 'processing', 'executing'] as const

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

/** Bounded like the graphics sweep — each row costs a refund RPC plus a write. */
const STRANDED_VOICE_BATCH = envInt('STRANDED_VOICE_BATCH', 25)

/** Detect only: Task 3 owns reconciliation, cleanup, and any proven-credit refund. */
const STRANDED_CLONE_PROVIDER_AFTER_MS = envInt('STRANDED_CLONE_PROVIDER_MINUTES', 15) * 60 * 1000
const STRANDED_CLONE_PROVIDER_BATCH = envInt('STRANDED_CLONE_PROVIDER_BATCH', 25)
const STRANDED_CLONE_ALERT_LEASE_MS = 5 * 60 * 1000

/** Cleanup work is leased separately from provider-attempt reconciliation. */
const STRANDED_CLONE_BATCH = envInt('STRANDED_CLONE_BATCH', 25)
const STRANDED_CLONE_CLAIM_LEASE_MS = 5 * 60 * 1000
const VOICE_CLONE_TIMEOUT = 'clone_registration_timeout'
const VOICE_CLONE_BUCKET = 'voice-clone-samples'
const CLONE_CLEANUP_ITEM_MAX_MS = 15_000
const CLONE_CLEANUP_HEADROOM_MS = 10_000

type StrandedCloneClaim = {
  id: string
  publisher_id: string
  dashscope_voice_id: string | null
  ref_audio_path: string | null
  credits_charged: number
  credits_refunded: boolean
  debit_confirmed: boolean
  claim_marker: string
}

/** The `generating` runs sweep, bounded for the same reason. */
const STRANDED_RUNS_BATCH = envInt('STRANDED_RUNS_BATCH', 100)

const STRANDED_ERROR =
  'Stranded: the function was killed before it could write a terminal status (usually the 300s ' +
  'serverless ceiling). Released automatically so it stops holding a concurrency slot.'

async function deleteCloneSample(path: string, signal: AbortSignal): Promise<void> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceKey) throw new Error('Supabase storage cleanup is not configured')

  const response = await fetch(
    `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/${encodeURIComponent(VOICE_CLONE_BUCKET)}`,
    {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${serviceKey}`,
        'apikey': serviceKey,
      },
      body: JSON.stringify({ prefixes: [path] }),
      signal,
    },
  )
  if (response.ok) return

  const text = await response.text().catch(() => '')
  let body: { code?: unknown; resource?: unknown; message?: unknown } = {}
  try { body = JSON.parse(text) } catch { /* non-JSON gateway/proxy body */ }
  const exactResource = body.resource === path || body.resource === `${VOICE_CLONE_BUCKET}/${path}`
  if (response.status === 404 && body.code === 'NoSuchKey' && body.message === 'Object not found' && exactResource) {
    return
  }
  throw new Error(`Clone sample delete failed (${response.status}, ${String(body.code ?? 'unstructured')})`)
}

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

  // Tasks first: these are what block new chat, so they are the ones an operator feels.
  const { data: tasks, error: taskError } = await client
    .from('agent_tasks')
    .update({ status: 'failed', error: STRANDED_ERROR })
    .in('status', IN_FLIGHT_TASK_STATUSES)
    .lt('created_at', cutoff)
    .select('id, workspace_id')

  if (taskError) {
    console.error('[reap-stranded] task sweep failed:', taskError.message)
  }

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
  const { data: staleRuns } = await client
    .from('runs')
    .select('id')
    .eq('status', 'generating')
    .lt('created_at', cutoff)
    .order('created_at', { ascending: true })
    .limit(STRANDED_RUNS_BATCH)

  /**
   * ENG-179/ENG-184: graphics whose worker was killed mid-render, or whose queue never picked them
   * up. Swept on their OWN longer windows and CAS'd on their current status, so a live render or a
   * freshly queued graphic that is merely slow is untouched.
   *
   * These runs always have a content_output (the row landed before the image), so the `produced`
   * branch below would mark them `completed` — a lie about a graphic with no picture. They are
   * resolved explicitly instead, on whether the PICTURE landed rather than on whether a row exists.
   */
  //
  // Age is computed HERE rather than in the query, because the clocks live inside jsonb the
  // PostgREST filter cannot compare as a timestamp. That is affordable for `rendering` — at most one
  // graphic renders per tick, so it is a handful of rows — and made affordable for `awaiting_image` by
  // reading only `STRANDED_QUEUE_BATCH` oldest rows per tick.
  const graphicRenderCutoffMs = Date.now() - GRAPHIC_RENDER_STRANDED_AFTER_MS
  const graphicQueueCutoffMs = Date.now() - GRAPHIC_QUEUE_STRANDED_AFTER_MS
  const { data: renderingRuns } = await client
    .from('runs')
    // `conversation_id` and `client_workspace_id` come along because the terminal write is the
    // WORKER's `resolveStrandedGraphicRun`, which also posts the one-per-run chat notice. Selecting
    // them here is what lets the reaper reuse that writer instead of keeping a second, thinner copy.
    .select('id, created_at, metadata, conversation_id, client_workspace_id')
    .eq('status', RUN_STATUS_RENDERING)

  // Stalest first, and only a slice — ordered and filtered by the SAME clock the staleness test uses.
  //
  // Both details are load-bearing. Ordering by `created_at` while measuring `queued_at` meant the
  // window held the oldest-CREATED rows, which are not the stalest by queue wait; and because the
  // unstamped-row check ran in JS AFTER the read, 25 unstamped rows at the front of that order would
  // occupy every batch forever and no stranded row behind them would ever be examined — the strand
  // this sweep exists to end, reintroduced by its own bound. Excluding them in the QUERY means the
  // slice is only ever spent on rows that are actually candidates. Ordering also guards the
  // `db.max_rows` cap (1000 by default), which would otherwise hand back an arbitrary subset.
  const { data: awaitingRuns, error: awaitingError } = await client
    .from('runs')
    .select('id, created_at, metadata, conversation_id, client_workspace_id')
    .eq('status', RUN_STATUS_AWAITING_IMAGE)
    // BOTH ends of the staleness test live in SQL, so the bounded window can only ever hold plausible,
    // genuinely-stale candidates. `->>` extracts any non-null scalar as text and the comparison is
    // lexicographic: a malformed clock that sorts LOW (`'0000x'`, a bare number) would otherwise occupy
    // the stalest-first page every tick and be thrown away by the parse check below, starving the real
    // strands behind it. The floor drops those; the cutoff drops anything sorting high (a value
    // starting with a letter, since digits sort below letters), and nulls fail both.
    .gte(QUEUED_AT_PATH, MIN_PLAUSIBLE_QUEUE_CLOCK)
    .lt(QUEUED_AT_PATH, new Date(graphicQueueCutoffMs).toISOString())
    .order(QUEUED_AT_PATH, { ascending: true })
    .limit(STRANDED_QUEUE_BATCH)

  if (awaitingError) {
    // Loud. Unreported, a rejected read looked exactly like an empty queue: the tick returned a healthy
    // 200 with every counter at zero while stranded rows kept blocking automation.
    console.error('[reap-stranded] graphics queue read failed:', awaitingError.message)
  }

  const staleGraphics = (renderingRuns ?? []).filter((run) => {
    // Fall back to `created_at` only when the claim's stamp is somehow absent — the claim writes it
    // in the same statement that sets `rendering`, so this is a corruption path, not a normal one.
    const startedAt = readGraphicsQueueMeta(run.metadata).rendering_started_at ?? (run.created_at as string | null)
    const startedMs = startedAt ? Date.parse(startedAt) : NaN
    // An unparseable clock must not silently reap: leave the row for a human rather than guess.
    return Number.isFinite(startedMs) && startedMs < graphicRenderCutoffMs
  })

  // The observed `queued_at` travels WITH the row, because the terminal write CAS's on it. Between
  // this read and that write a drain tick can claim the row, fail fast and requeue it with a fresh
  // stamp — back in `awaiting_image`, where a status-only CAS would still match and kill live retry
  // work on the strength of a clock that no longer exists.
  const staleQueuedGraphics = (awaitingRuns ?? []).flatMap((run) => {
    const queuedAt = readGraphicsQueueMeta(run.metadata).queued_at
    const queuedMs = queuedAt ? Date.parse(queuedAt) : NaN
    if (!queuedAt || !Number.isFinite(queuedMs) || queuedMs >= graphicQueueCutoffMs) return []
    return [{ run, queuedAt }]
  })

  let runsCompleted = 0
  let runsFailed = 0
  let graphicsFailed = 0
  let graphicsCompleted = 0
  let graphicsRequeued = 0
  let queuedGraphicsFailed = 0
  let queuedGraphicsCompleted = 0
  let queuedGraphicsSkipped = 0
  let queuedGraphicsUnresolved = 0

  for (const run of staleGraphics) {
    // The terminal write belongs to the graphics-queue module, not to this cron.
    //
    // This loop used to flip `runs.status` alone. But every surface the operator sees — the feed
    // card, the detail panel, and the Retry button that this cron's own message tells them to press
    // — reads `content_outputs.infographic_image.status`, which stayed `rendering` forever. The
    // reaped graphic showed a permanent spinner with no retry, and no tick would ever pick it up
    // again. Two writers of one terminal state had already drifted apart; there is now one.
    //
    // It also resolves the case this loop could not see: a render whose image landed but whose
    // completion write was lost is `completed`, not a failure.
    const outcome = await resolveStrandedGraphicRun(
      client,
      run as { id: string; metadata: unknown; conversation_id?: string | null; client_workspace_id?: string | null },
      'the worker was killed mid-render and never wrote a terminal status. ' +
        'Retry the image from the card in your feed.',
    )
    if (outcome === 'failed') graphicsFailed++
    else if (outcome === 'completed') graphicsCompleted++
    else if (outcome === 'requeued') graphicsRequeued++
  }

  for (const run of staleRuns ?? []) {
    const { count } = await client
      .from('content_outputs')
      .select('id', { count: 'exact', head: true })
      .eq('run_id', run.id)

    const produced = (count ?? 0) > 0
    const { error } = await client
      .from('runs')
      .update({ status: produced ? 'completed' : 'failed' })
      .eq('id', run.id)
      .eq('status', 'generating') // CAS: never overwrite a status the real path just wrote
    if (error) continue
    if (produced) runsCompleted++
    else runsFailed++
  }

  /**
   * The queue sweep runs LAST, and only against a drain that looks dead.
   *
   * Last, because the two sweeps above are what this endpoint was built for and they are bounded by
   * construction; a queue backlog must never spend their budget. Only-if-dead, because age cannot
   * distinguish "the cron is off" from "the cron is working through a burst", and one of those two
   * answers destroys work an operator is waiting for.
   *
   * The evidence is `graphics_queue.last_claim_at` — the STICKY receipt the drain's claim writes.
   * `rendering_started_at` cannot serve: every write that ends a render rebuilds `graphics_queue` from
   * its whitelist and erases that stamp, so probing it asks "is something rendering in this exact
   * instant", which a drain that is alive but between renders answers NO. Renders that fail fast (a
   * provider refusal, an oversized image, a missing storyboard) leave no trace at all, and the
   * `rendering` sweep above erases stamps immediately before this read — so the probe would have
   * declared a healthy backlog stranded exactly when the queue was busiest.
   *
   * Values are parsed and compared NUMERICALLY rather than trusted as a jsonb text comparison, and a
   * future-dated stamp is treated as corruption rather than as proof of life.
   *
   * A probe that ERRORS counts as alive. Reaping is the irreversible direction, so the one thing this
   * must never do is treat "I could not find out" as "it is dead".
   */
  if (staleQueuedGraphics.length > 0) {
    const probedAt = Date.now()
    const probeFloor = new Date(graphicQueueCutoffMs).toISOString()
    const { data: claimRows, error: claimProbeError } = await client
      .from('runs')
      .select('metadata')
      .gt(LAST_CLAIM_AT_PATH, probeFloor)
      // ASCENDING, and that is the load-bearing half of the bound. The page is capped, so the question
      // is what can be pushed OUT of it: a far-future or letter-leading value sorts above every real
      // stamp, so oldest-first puts corruption at the BACK and a genuine receipt can never be crowded
      // out by it. Getting this wrong takes the unsafe direction — the drain looks dead and a healthy
      // backlog is failed. An explicit upper bound would be redundant on top of this ordering, and the
      // numeric check below is what actually refuses to treat a future stamp as proof of life.
      .order(LAST_CLAIM_AT_PATH, { ascending: true })
      .limit(CLAIM_PROBE_CANDIDATES)

    const drainClaimedRecently = (claimRows ?? []).some((r) => {
      const at = readGraphicsQueueMeta(r.metadata).last_claim_at
      const ms = at ? Date.parse(at) : NaN
      // Skew is ordinary — the receipt is written by a different instance — but a stamp beyond the
      // tolerance is corruption, and treating it as proof of life would suppress recovery for good.
      return Number.isFinite(ms) && ms <= probedAt + CLAIM_SKEW_TOLERANCE_MS && ms > graphicQueueCutoffMs
    })

    const drainLooksDead = !claimProbeError && !drainClaimedRecently
    if (claimProbeError) {
      console.error(
        '[reap-stranded] graphics-drain liveness probe failed; leaving the queue alone:',
        claimProbeError.message,
      )
    }

    if (drainLooksDead) {
      for (const { run, queuedAt } of staleQueuedGraphics) {
        const outcome = await resolveStrandedQueuedGraphicRun(
          client,
          run as {
            id: string
            metadata: unknown
            conversation_id?: string | null
            client_workspace_id?: string | null
          },
          queuedAt,
          'the graphics queue never picked this up.',
        )
        if (outcome === 'failed') queuedGraphicsFailed++
        else if (outcome === 'completed') queuedGraphicsCompleted++
        // A lost CAS and a rejected write are DIFFERENT faults and must not share a counter — the
        // drain's own `unresolved` doc makes this argument. One means another writer won the row
        // (routine); the other means our writes are failing, which is not. Folded into nothing at
        // all, as they were, both looked identical to a tick that simply found no work.
        else if (outcome === 'unresolved') queuedGraphicsUnresolved++
        else queuedGraphicsSkipped++
      }
    } else if (!claimProbeError) {
      // Say so. A gate that silently declines to act is indistinguishable from a sweep that found
      // nothing, and the operator asking "why is this run still queued?" would have no answer.
      console.warn('[reap-stranded] stale queued graphics left alone — the drain claimed work recently', {
        staleQueued: staleQueuedGraphics.length,
        queuedGraphicsOlderThanMinutes: GRAPHIC_QUEUE_STRANDED_AFTER_MS / 60_000,
      })
    }
  }

  /**
   * Consumer voice clones: a hard crash after DashScope accepts enrollment can leave only the
   * durable pre-call marker. No later POST is required to surface that gap: this existing cron
   * raises the actionable, deduplicated alert. Task 3 deliberately retains ownership of provider
   * reconciliation and cleanup, so this overlap stays detection-only.
   */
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
    const alerted = await reportOpsAlert(client, {
      kind: 'voice_clone_provider_reconciliation',
      dedupeKey: row.preferred_name,
      message: `Provider enrollment ${row.preferred_name} requires reconciliation`,
      context: {
        cloneId: row.id,
        publisherId: row.publisher_id,
        preferredName: row.preferred_name,
        lifecycleMarker: row.attempt_marker,
        action: 'Search DashScope by preferred_name, then attach or delete the result before retrying.',
        runbook: 'docs/runbooks/voice-clone-provider-reconciliation.md',
      },
    })
    const retryTimestamp = new Date(Date.parse(cloneProviderCutoff) - 1).toISOString()
    const { error: finishAlertError } = await client
      .from('cloned_voices')
      .update({
        error_message: alerted ? VOICE_CLONE_PROVIDER_ALERTED_MARKER : VOICE_CLONE_PROVIDER_ATTEMPT_MARKER,
        updated_at: alerted ? new Date().toISOString() : retryTimestamp,
      })
      .eq('id', row.id)
      .eq('publisher_id', row.publisher_id)
      .eq('status', 'registering')
      .eq('error_message', VOICE_CLONE_PROVIDER_ALERTING_MARKER)
      .is('dashscope_voice_id', null)
    if (finishAlertError) {
      console.error(`[reap-stranded] voice-clone alert finalization failed for ${row.id}:`, finishAlertError.message)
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
      : await refundVoiceCredits(client, row.id, row.publisher_id, charged, 'timeout')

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
   * Interrupted clone registrations run after the existing AI Voice refund sweep so provider
   * cleanup can never delay the cron's established money-return path. The RPC both selects and
   * moves each row to a failed lease under `FOR UPDATE SKIP LOCKED`; no external effect below is
   * driven by a stale registering-row read.
   *
   * Provider-attempt rows without an ID are intentionally absent from this claim. DashScope has no
   * lookup/idempotency contract for that crash window, so the alert claim above remains their only
   * automated action and no refund can imply that provider cleanup succeeded.
   */
  let cloneRegistrationsFailed = 0
  let cloneRefunded = 0
  let cloneRefundFailed = 0
  let cloneCleanupFailed = 0
  let cloneCreditUnconfirmed = 0
  const cloneCutoff = new Date(Date.now() - STRANDED_VOICE_AFTER_MS).toISOString()
  const cloneClaimLeaseCutoff = new Date(Date.now() - STRANDED_CLONE_CLAIM_LEASE_MS).toISOString()
  const { data: strandedClones, error: cloneClaimError } = await client.rpc('claim_stale_voice_clone_reaps', {
    p_stale_before: cloneCutoff,
    p_claim_stale_before: cloneClaimLeaseCutoff,
    p_limit: STRANDED_CLONE_BATCH,
  })

  if (cloneClaimError) {
    console.error('[reap-stranded] voice-clone reap claim failed:', cloneClaimError.message)
  }

  // Rows are independent and already leased. Running a bounded page concurrently keeps 25 provider
  // deletions inside this endpoint's 60-second budget instead of making their latencies additive.
  await Promise.all(((strandedClones ?? []) as StrandedCloneClaim[]).map(async (row) => {
    if (!row.debit_confirmed || row.credits_charged <= 0) {
      cloneCreditUnconfirmed++
      await reportOpsAlert(client, {
        kind: 'voice_clone_credit_reconciliation',
        dedupeKey: row.id,
        message: `Voice clone ${row.id} was returned by the paid-recovery claim without debit proof`,
        context: {
          publisherId: row.publisher_id,
          amount: row.credits_charged,
          phase: 'interrupted-registration-reap-claim',
        },
      })
      return
    }

    let cleanupError: unknown = null
    const cleanupDeadlineMs = Math.min(
      cronDeadlineMs - CLONE_CLEANUP_HEADROOM_MS,
      Date.now() + CLONE_CLEANUP_ITEM_MAX_MS,
    )
    const { controller, cancel } = cleanupController(cleanupDeadlineMs)

    try {
      if (row.dashscope_voice_id) {
        try {
          await deleteDashScopeVoice(row.dashscope_voice_id, { signal: controller.signal })
        } catch (error) {
          if (!isDashScopeVoiceNotFound(error)) cleanupError = error
        }
      }

      if (row.ref_audio_path) {
        if (!row.ref_audio_path.startsWith(`${row.publisher_id}/`)) {
          cleanupError ??= new Error('Sample path is outside the publisher prefix')
        } else {
          try {
            await deleteCloneSample(row.ref_audio_path, controller.signal)
          } catch (error) {
            cleanupError ??= error
          }
        }
      }
    } finally {
      cancel()
    }

    if (cleanupError) {
      cloneCleanupFailed++
      await reportOpsAlert(client, {
        kind: 'voice_clone_cleanup_failure',
        dedupeKey: row.id,
        message: `Voice clone ${row.id} has interrupted-registration cleanup remaining`,
        context: {
          publisherId: row.publisher_id,
          providerVoiceId: row.dashscope_voice_id,
          samplePath: row.ref_audio_path,
          error: cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
        },
      })
      return
    }

    if (!row.credits_refunded) {
      const refundOutcome = await refundCloneCredits(
        client,
        row.id,
        row.publisher_id,
        row.credits_charged,
        'timeout',
      )
      if (refundOutcome === 'not_chargeable') {
        await reportOpsAlert(client, {
          kind: 'voice_clone_credit_reconciliation',
          dedupeKey: row.id,
          message: `Voice clone ${row.id} became non-chargeable during paid recovery`,
          context: {
            publisherId: row.publisher_id,
            amount: row.credits_charged,
            phase: 'interrupted-registration-refund',
          },
        })
        cloneRefundFailed++
        return
      }
      if (refundOutcome === 'failed') {
        // refundCloneCredits has already emitted the durable refund-failure alert. Keeping the lease
        // marker makes the row reclaimable after expiry without exposing it as successfully closed.
        cloneRefundFailed++
        return
      }
      if (refundOutcome === 'refunded') cloneRefunded++
    }

    const { data: finalized, error: finishError } = await client
      .from('cloned_voices')
      .update({
        error_code: 'timeout',
        error_message: VOICE_CLONE_TIMEOUT,
        dashscope_voice_id: null,
        ref_audio_path: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id)
      .eq('publisher_id', row.publisher_id)
      .eq('status', 'failed')
      // The refund RPC updates this row's `updated_at`, so a timestamp cannot fence finalization.
      // The per-claim token survives that legitimate side effect and rejects an expired worker after
      // another tick reclaims the lease.
      .eq('error_message', row.claim_marker)
      .select('id')
      .maybeSingle()

    if (finishError) {
      console.error(`[reap-stranded] voice-clone finalization failed for ${row.id}:`, finishError.message)
    } else if (finalized) {
      cloneRegistrationsFailed++
    }
  }))

  const reapedTasks = tasks?.length ?? 0
  if (
    reapedTasks ||
    runsFailed ||
    runsCompleted ||
    graphicsFailed ||
    graphicsCompleted ||
    graphicsRequeued ||
    queuedGraphicsFailed ||
    queuedGraphicsCompleted ||
    queuedGraphicsSkipped ||
    queuedGraphicsUnresolved ||
    voiceRefunded ||
    voiceRefundFailed ||
    cloneProviderAttemptsAlerted ||
    cloneRegistrationsFailed ||
    cloneRefunded ||
    cloneRefundFailed ||
    cloneCleanupFailed ||
    cloneCreditUnconfirmed
  ) {
    console.warn('[reap-stranded] released', {
      tasks: reapedTasks,
      workspaces: Array.from(new Set((tasks ?? []).map((t) => t.workspace_id))).length,
      runsFailed,
      runsCompleted,
      graphicsFailed,
      // Worth its own counter rather than folding into `graphicsFailed`: a non-zero value here means
      // renders are landing while their completion write is not, which is a different fault from a
      // render dying and needs a different investigation.
      graphicsCompleted,
      // A killed render with budget left goes back on the queue rather than being declared dead.
      graphicsRequeued,
      queuedGraphicsFailed,
      queuedGraphicsCompleted,
      // Non-zero means the drain and this sweep reached for the same row. Expected occasionally;
      // a trend means the queue window is too tight for how long renders are actually taking.
      queuedGraphicsSkipped,
      // Not routine: our own terminal write was rejected. Distinct from a lost CAS on purpose.
      queuedGraphicsUnresolved,
      voiceRefunded,
      // Not routine: the user is still out of pocket and a refund alert was raised.
      voiceRefundFailed,
      cloneProviderAttemptsAlerted,
      cloneRegistrationsFailed,
      cloneRefunded,
      cloneRefundFailed,
      cloneCleanupFailed,
      cloneCreditUnconfirmed,
      olderThanMinutes: STRANDED_AFTER_MS / 60_000,
      graphicsOlderThanMinutes: GRAPHIC_RENDER_STRANDED_AFTER_MS / 60_000,
      queuedGraphicsOlderThanMinutes: GRAPHIC_QUEUE_STRANDED_AFTER_MS / 60_000,
      queuedGraphicsBatch: STRANDED_QUEUE_BATCH,
    })
  }

  // `ok` reflects the PRIMARY sweep, not merely "the handler returned". A failing `agent_tasks`
  // update was logged and then reported as a healthy 200, so the one signal a monitor watches would
  // stay green while stranded tasks kept holding concurrency slots — the condition this cron exists
  // to clear, invisible for exactly as long as it matters.
  return NextResponse.json({
    ok: !taskError,
    ...(taskError ? { error: taskError.message } : {}),
    reaped: {
      tasks: reapedTasks,
      runsFailed,
      runsCompleted,
      graphicsFailed,
      graphicsCompleted,
      graphicsRequeued,
      queuedGraphicsFailed,
      queuedGraphicsCompleted,
      queuedGraphicsSkipped,
      queuedGraphicsUnresolved,
      voiceRefunded,
      voiceRefundFailed,
      cloneProviderAttemptsAlerted,
      cloneRegistrationsFailed,
      cloneRefunded,
      cloneRefundFailed,
      cloneCleanupFailed,
      cloneCreditUnconfirmed,
    },
  })
}
