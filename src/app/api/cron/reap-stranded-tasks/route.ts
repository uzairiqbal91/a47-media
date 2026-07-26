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
import { RUN_STATUS_AWAITING_IMAGE, RUN_STATUS_RENDERING } from '@/lib/content/graphics-queue-status'
import { readGraphicsQueueMeta, resolveStrandedGraphicRun, resolveStrandedQueuedGraphicRun } from '@/lib/content/graphics-queue'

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

/** Statuses that consume a concurrency slot — the same list the chat route counts. */
const IN_FLIGHT_TASK_STATUSES = ['pending', 'processing', 'executing'] as const

const STRANDED_ERROR =
  'Stranded: the function was killed before it could write a terminal status (usually the 300s ' +
  'serverless ceiling). Released automatically so it stops holding a concurrency slot.'

export async function GET(request: NextRequest) {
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
  const { data: staleRuns } = await client
    .from('runs')
    .select('id')
    .eq('status', 'generating')
    .lt('created_at', cutoff)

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

  // Oldest first, and only a slice. The ordering is not cosmetic: PostgREST caps a response at
  // `db.max_rows` (1000 by default), so an unordered read of a deep backlog returns an ARBITRARY
  // subset — one row could be skipped tick after tick while its neighbours were resolved.
  const { data: awaitingRuns } = await client
    .from('runs')
    .select('id, created_at, metadata, conversation_id, client_workspace_id')
    .eq('status', RUN_STATUS_AWAITING_IMAGE)
    .order('created_at', { ascending: true })
    .limit(STRANDED_QUEUE_BATCH)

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
   * The evidence is a claim newer than the cutoff. Every claim stamps `rendering_started_at` in the
   * same statement that sets `rendering`, so one recent stamp anywhere proves the drain was alive
   * inside the window — and if it was alive, a row that has waited this long is waiting behind depth,
   * not stranded. The comparison is a text `gt` on the jsonb path, which is exact for the
   * `toISOString()` form every writer uses (lexicographic order over identical-format UTC strings is
   * chronological order).
   *
   * A probe that ERRORS counts as alive. Reaping is the irreversible direction, so the one thing this
   * must never do is treat "I could not find out" as "it is dead".
   */
  if (staleQueuedGraphics.length > 0) {
    const { data: recentClaims, error: claimProbeError } = await client
      .from('runs')
      .select('id')
      .gt('metadata->graphics_queue->>rendering_started_at', new Date(graphicQueueCutoffMs).toISOString())
      .limit(1)

    const drainLooksDead = !claimProbeError && (recentClaims ?? []).length === 0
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
        // A lost CAS is its own outcome and gets its own counter. Folded into nothing, it was
        // invisible: the row the drain rescued in the same instant looked identical to a row this
        // sweep never reached, and the 200 said the tick did no work either way.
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
    queuedGraphicsSkipped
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
    },
  })
}
