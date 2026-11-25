/**
 * U7 — hand an approved, fully-rendered multi-scene video off to the server-side stitch worker (the
 * managed ffmpeg service) to combine into one 9:16 MP4. Called from the reconcile pass once every
 * approved scene has rendered to a permanent URL.
 *
 * The worker downloads the ordered clip + narration URLs, combines them (matching the local-handover
 * recipe), uploads the final MP4, and PATCHes `content_outputs.video_status='completed'` itself (the
 * feed polls that row — no callback endpoint needed). This module just marks the item `stitching` and
 * POSTs the job.
 *
 * BACKWARD-COMPATIBLE: if `VIDEO_STITCH_WORKER_URL`/`_SECRET` are unset (or the handoff fails), the item
 * is left `rendered` — the pre-U7 terminal state (awaiting the local-ffmpeg handover) — so shipping this
 * code before the worker is wired changes nothing. The worker URL is our OWN configured env (not
 * user-supplied), so the outbound POST is not an SSRF surface.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { StoryboardSection } from './build-storyboard'
import { AGENT_VIDEO_STORYBOARD_KIND } from '@/lib/agent/media-bridge'
import { unusableScenes, unusableScenesMessage } from './scene-ownership'
import { withAdvisoryLock, hashLockKey } from '@/lib/api/advisory-lock'
import { studioUrlForVendorFetch, studioUrlForVendorFetchOptional } from '@/lib/storage/studio-signed-playback'
import { scenesAreOwn } from '@/lib/storage/piece-file-owner'
import { AGENT_VIDEO_SOURCE } from './agent-video-source'

export interface TriggerStitchResult {
  triggered: boolean
  reason?: string
  /** Trying again cannot help: a scene's video or file may not be used. */
  permanent?: boolean
}

/**
 * #380 — how long an item may sit at `video_status='stitching'` before the drain watchdog treats it as
 * stranded (a worker restart between accepting the job and PATCHing `completed`) and reverts it to
 * `rendering` so the reconcile leg re-triggers the stitch. Must exceed the worker's max single-job time.
 */
export const STITCH_STALE_MS = 10 * 60 * 1000

/**
 * U12 — how stale the worker's `content_outputs.stitch_heartbeat_at` may be before the watchdog
 * treats the job as dead. Applies ONLY once a heartbeat has been seen for the current job (column
 * non-null); a heartbeat-less job (old worker build, or the pre-DDL window) falls back to the
 * {@link STITCH_STALE_MS} `stitchStartedAt` rule. ~3 min = three missed 60s beats; NTP drift between
 * Railway and Postgres is seconds against this threshold.
 */
export const STITCH_HEARTBEAT_STALE_MS = 3 * 60 * 1000

/** R12 (U9) — durable provenance for an accepted-partial stitch, stamped under the advisory lock. */
export interface PartialAcceptStamp {
  /** Storyboard indexes of the failed scenes dropped from the final video — dropped for good. */
  droppedIndexes: number[]
  /** The human the accept is attributed to (route caller, or `agent_tasks.triggered_by`). */
  acceptedBy: string
  acceptedAt: string
  /** How the accept arrived. The agent arm additionally records the task that carried the instruction. */
  via: 'route' | 'agent'
  /** `agent_tasks.id` when via='agent' — the auditable link back to the human chat instruction. */
  agentTaskId?: string | null
}

export interface AgentVideoMeta {
  aspectRatio?: string | null
  visualStyle?: string | null
  stitchStartedAt?: string | null
  partialAccept?: PartialAcceptStamp | null
  /** R2-F2 — the human who instructed a failed-scene retry; the drain cron bills resumed batches to
   *  them instead of the run owner. Cleared when the item settles (leaves `rendering`). */
  retryActor?: string | null
  /** R2-F6 — how many times the reconcile has AUTO-redispatched an accepted partial's stitch.
   *  Capped (see MAX_STITCH_REDISPATCHES); cleared on completion and on explicit human retry. */
  stitchRedispatchCount?: number | null
}

/** R2-F6 — auto-redispatch budget for an accepted partial before it parks for a manual retry. */
export const MAX_STITCH_REDISPATCHES = 3

/**
 * Merge a patch into `runs.metadata.agent_video` WITHOUT clobbering sibling keys (`aspectRatio`/
 * `visualStyle`). Read-modify-write is safe ONLY under the per-content-output advisory lock
 * (`agent-video-render:{contentOutputId}`) — triggerStitch is called from reconcileAgentVideoScenes
 * (which holds it) and reclaimStalledStitches takes it per row itself; a run is 1:1 with its content
 * output. Best-effort — a metadata write failure must not fail the stitch itself (it only affects the
 * staleness watchdog) — but it IS logged: a silently-unstamped stitch is invisible to the watchdog.
 */
export async function patchAgentVideoMeta(serviceClient: SupabaseClient, runId: string, patch: Partial<AgentVideoMeta>): Promise<boolean> {
  const { data, error: readError } = await serviceClient.from('runs').select('metadata').eq('id', runId).maybeSingle()
  if (readError) {
    console.error(`[stitch] agent_video meta read failed for run ${runId}:`, readError.message)
    return false
  }
  const metadata = ((data as { metadata?: Record<string, unknown> } | null)?.metadata ?? {}) as Record<string, unknown>
  const agentVideo = (metadata.agent_video ?? {}) as AgentVideoMeta
  const nextMeta = { ...metadata, agent_video: { ...agentVideo, ...patch } }
  const { error: writeError } = await serviceClient.from('runs').update({ metadata: nextMeta }).eq('id', runId)
  if (writeError) {
    console.error(`[stitch] agent_video meta write failed for run ${runId}:`, writeError.message)
    return false
  }
  return true
}

/** Leave the item in the pre-U7 terminal state (scenes rendered; combine not done). */
async function markAwaitingStitch(serviceClient: SupabaseClient, workspaceId: string, contentOutputId: string): Promise<void> {
  await serviceClient
    .from('content_outputs')
    .update({ video_status: 'rendered', video_stage: 'awaiting stitch' })
    .eq('id', contentOutputId)
    .eq('client_workspace_id', workspaceId)
}

/**
 * How a {@link stampStitchJob} attempt ended:
 *   - `stamped`     — heartbeat cleared AND the job id landed; the dispatcher sends the id.
 *   - `unsupported` — the columns (or just `stitch_job_id`) do not exist yet (pre-/mixed-DDL); the
 *                     dispatcher proceeds ID-FREE, by design (the pre-DDL semantics).
 *   - `failed`      — a REAL error (not a missing column). R2-F5: dispatching anyway would silently
 *                     disable the zombie fence, so dispatchers must treat this as a dispatch failure.
 */
export type StampStitchJobOutcome = 'stamped' | 'unsupported' | 'failed'

/**
 * U12 + review F4 — reset of the per-dispatch stitch identity, run by every writer that stamps a
 * new `stitchStartedAt` (triggerStitch, the accept-partial CAS, watchdog reclaim, the reconcile
 * redispatch): clears any stale `stitch_heartbeat_at` AND stamps `stitch_job_id` (a fresh uuid per
 * dispatch; null on reclaim). The job id is what stops a ZOMBIE worker — one still processing a
 * superseded job for the same content output — from heartbeating/completing the NEW job: the worker
 * filters every PATCH by `stitch_job_id=eq.<its own id>`, so a stale worker's writes match zero rows.
 *
 * Mixed-DDL robustness (R2-F4): when only `stitch_job_id` is missing, fall back to the heartbeat
 * clear alone — the U12 heartbeat reset must never regress because the fence column lags it.
 */
export async function stampStitchJob(
  serviceClient: SupabaseClient,
  contentOutputId: string,
  jobId: string | null,
): Promise<StampStitchJobOutcome> {
  try {
    const full = await serviceClient
      .from('content_outputs')
      .update({ stitch_heartbeat_at: null, stitch_job_id: jobId })
      .eq('id', contentOutputId)
    if (!full.error) return 'stamped'
    if (!isMissingStitchColumn(full.error)) {
      console.error(`[stitch] job stamp failed for ${contentOutputId}:`, full.error.message)
      return 'failed'
    }

    // Missing column: retry the heartbeat clear alone (mixed-DDL where only the job column lags).
    const hbOnly = await serviceClient
      .from('content_outputs')
      .update({ stitch_heartbeat_at: null })
      .eq('id', contentOutputId)
    if (!hbOnly.error) return 'unsupported'
    if (isMissingStitchColumn(hbOnly.error)) return 'unsupported' // fully pre-DDL — a no-op by design
    console.error(`[stitch] heartbeat-only stamp failed for ${contentOutputId}:`, hbOnly.error.message)
    return 'failed'
  } catch (err) {
    console.error(`[stitch] job stamp threw for ${contentOutputId}:`, err instanceof Error ? err.message : err)
    return 'failed'
  }
}

/** PostgREST's "column does not exist" shapes (42703 / PGRST204) — the pre-DDL window. */
function isMissingStitchColumn(error: { code?: string; message?: string }): boolean {
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    Boolean(error.message?.includes('stitch_heartbeat_at')) ||
    Boolean(error.message?.includes('stitch_job_id'))
  )
}

/**
 * POST one stitch job to the worker. Shared by {@link triggerStitch} (reconcile path) and the U9
 * accept-partial chokepoint (which does its own CAS + provenance before dispatching). Never throws.
 */
export async function postStitchJob(params: {
  contentOutputId: string
  aspectRatio: string
  sections: StoryboardSection[]
  /** ENG-2383, ENG-2375: whose videos and files these may be. */
  serviceClient: SupabaseClient
  workspaceId: string
  runId: string
  /** The per-dispatch job identity (F4) — only sent when the stamp landed on the row. */
  stitchJobId?: string | null
}): Promise<TriggerStitchResult> {
  const rawUrl = process.env.VIDEO_STITCH_WORKER_URL
  const secret = process.env.VIDEO_STITCH_WORKER_SECRET
  if (!rawUrl || !secret) return { triggered: false, reason: 'stitch worker not configured' }

  // Only completed scenes, in order, with their (permanent) clip + narration URLs. A failed scene is
  // skipped — the combined video is the scenes that rendered.
  const completed = params.sections.filter((s) => s.render_status === 'completed' && s.clip_url)
  const scenes = completed.map((s) => ({ clipUrl: s.clip_url as string, narrationUrl: s.narration_url ?? null }))
  if (scenes.length === 0) return { triggered: false, reason: 'no completed scenes to stitch' }

  const unusable = await unusableScenes(params.serviceClient, {
    runId: params.runId,
    workspaceId: params.workspaceId,
    sections: params.sections,
  })
  if (unusable === null) return { triggered: false, reason: 'could not check whose videos these are — try again' }
  if (unusable.length > 0) {
    console.error('[stitch] refused: a scene cannot be used', { contentOutputId: params.contentOutputId, runId: params.runId, unusable })
    return { triggered: false, reason: unusableScenesMessage(unusable), permanent: true }
  }

  try {
    // ENG-2375: the storyboard is its run's maker's to edit, and every file it names is signed below.
    const own = await scenesAreOwn(params.serviceClient, {
      outputId: params.contentOutputId,
      runId: params.runId,
      workspaceId: params.workspaceId,
      generationSource: AGENT_VIDEO_SOURCE,
    }, completed)
    if (own === 'unknown') return { triggered: false, reason: 'the scenes could not be checked just now' }
    if (own === 'foreign') return { triggered: false, reason: 'a scene names a file that is not this video\'s own', permanent: true }
    // Clips and narration sit in the private ai_videos bucket: the worker needs signed links.
    const fetchableScenes = await Promise.all(scenes.map(async (scene) => ({
      clipUrl: await studioUrlForVendorFetch(scene.clipUrl),
      narrationUrl: (await studioUrlForVendorFetchOptional(scene.narrationUrl ?? undefined)) ?? null,
    })))
    const res = await fetch(`${rawUrl.replace(/\/+$/, '')}/stitch`, {
      method: 'POST',
      // The request carries our secret and signed links: it goes to the configured worker or nowhere.
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify({
        contentOutputId: params.contentOutputId,
        aspectRatio: params.aspectRatio,
        scenes: fetchableScenes,
        stitchJobId: params.stitchJobId ?? null,
      }),
    })
    if (!res.ok) return { triggered: false, reason: `stitch worker returned ${res.status}` }
    return { triggered: true }
  } catch (err) {
    return { triggered: false, reason: err instanceof Error ? err.message : 'stitch request failed' }
  }
}

/**
 * Trigger the combine. Returns `{ triggered: true }` after the worker accepts the job (item →
 * `stitching`; the worker will flip it to `completed`). Returns `{ triggered: false, reason }` — leaving
 * the item `rendered` — when the worker is unconfigured, there are no completed scenes, or the handoff
 * fails. Never throws.
 */
export async function triggerStitch(params: {
  serviceClient: SupabaseClient
  workspaceId: string
  contentOutputId: string
  /** The run this content output belongs to — the stitch-start timestamp is stamped on its metadata. */
  runId: string
  sections: StoryboardSection[]
  aspectRatio: string
}): Promise<TriggerStitchResult> {
  const { serviceClient, workspaceId, contentOutputId, runId, sections, aspectRatio } = params

  const rawUrl = process.env.VIDEO_STITCH_WORKER_URL
  const secret = process.env.VIDEO_STITCH_WORKER_SECRET
  if (!rawUrl || !secret) return { triggered: false, reason: 'stitch worker not configured' }

  const hasScenes = sections.some((s) => s.render_status === 'completed' && s.clip_url)
  if (!hasScenes) return { triggered: false, reason: 'no completed scenes to stitch' }

  // Mark `stitching` BEFORE the POST so a concurrent reconcile can't double-trigger (the cron only
  // reconciles `rendering` items, so `stitching` takes it out of scope). Stamp the stitch-start time on
  // the run metadata (#380) so the watchdog can detect a worker that restarted mid-job — content_outputs
  // has no updated_at, and runs.metadata.agent_video already carries aspectRatio/visualStyle (merged, not
  // clobbered). The heartbeat column is nulled at the same boundary (U12) so a re-stitch can never
  // inherit a stale heartbeat from a previous job — the fresh job starts in legacy (stitchStartedAt) mode
  // until its own worker beats.
  await patchAgentVideoMeta(serviceClient, runId, { stitchStartedAt: new Date().toISOString() })
  await serviceClient
    .from('content_outputs')
    .update({ video_status: 'stitching', video_stage: 'stitching', video_progress: 90 })
    .eq('id', contentOutputId)
    .eq('client_workspace_id', workspaceId)
  const jobId = crypto.randomUUID()
  const stamp = await stampStitchJob(serviceClient, contentOutputId, jobId)
  if (stamp === 'failed') {
    // R2-F5 — a real stamp error means dispatching would run UNFENCED (a zombie could complete this
    // job). Treat it as a dispatch failure: back to `rendered`, retried next tick.
    await markAwaitingStitch(serviceClient, workspaceId, contentOutputId)
    return { triggered: false, reason: 'stitch identity stamp failed — will retry' }
  }

  const posted = await postStitchJob({ serviceClient, workspaceId, runId, contentOutputId, aspectRatio, sections, stitchJobId: stamp === 'stamped' ? jobId : null })
  if (!posted.triggered) {
    await markAwaitingStitch(serviceClient, workspaceId, contentOutputId)
  }
  return posted
}

interface StitchingRun {
  id: string
  metadata: { agent_video?: AgentVideoMeta } | null
}
interface StitchingRow {
  id: string
  run_id: string
  client_workspace_id: string | null
  stitch_heartbeat_at?: string | null
  runs: StitchingRun | StitchingRun[] | null
}
function firstStitchingRun(r: StitchingRow): StitchingRun | null {
  return Array.isArray(r.runs) ? r.runs[0] ?? null : r.runs
}

export interface ReclaimStalledStitchesResult {
  reverted: number
}

/**
 * Fetch the `stitching` candidates, preferring the heartbeat column. In the pre-DDL window the column
 * does not exist and the SELECT would 42703 — retry without it, so the watchdog keeps running in
 * legacy (stitchStartedAt-only) mode until the operator hand-runs the migration.
 */
async function fetchStitchingRows(
  serviceClient: SupabaseClient,
  limit: number,
): Promise<{ rows: StitchingRow[]; heartbeatColumn: boolean }> {
  const base = (cols: string) =>
    serviceClient
      .from('content_outputs')
      .select(cols)
      .eq('video_status', 'stitching')
      .eq('content->>kind', AGENT_VIDEO_STORYBOARD_KIND)
      .eq('is_current', true)
      .limit(limit)

  const withHb = await base('id, run_id, client_workspace_id, stitch_heartbeat_at, runs!inner(id, metadata)')
  if (!withHb.error) return { rows: (withHb.data ?? []) as unknown as StitchingRow[], heartbeatColumn: true }
  if (!isMissingStitchColumn(withHb.error)) {
    console.error('[reclaimStalledStitches] query failed:', withHb.error.message)
    return { rows: [], heartbeatColumn: false }
  }
  const legacy = await base('id, run_id, client_workspace_id, runs!inner(id, metadata)')
  if (legacy.error) {
    console.error('[reclaimStalledStitches] query failed:', legacy.error.message)
    return { rows: [], heartbeatColumn: false }
  }
  return { rows: (legacy.data ?? []) as unknown as StitchingRow[], heartbeatColumn: false }
}

/**
 * #380 / U12 — TWO-MODE staleness watchdog for items stuck at `video_status='stitching'`.
 *
 *   - Heartbeat mode: once the worker has beaten for the current job (`stitch_heartbeat_at` non-null),
 *     the item is reclaimed only when the beat is older than {@link STITCH_HEARTBEAT_STALE_MS} — a
 *     slow-but-alive job (fresh beat, `stitchStartedAt` 15 min old) is NOT reverted, which kills the
 *     silent duplicate-stitch cycle the old 10-minute rule produced on long jobs.
 *   - Legacy mode: no heartbeat ever seen for this job (old worker build, pre-DDL window, or the job
 *     died before its first beat) → the original `stitchStartedAt` > {@link STITCH_STALE_MS} rule.
 *
 * Reclaim reverts to `rendering` (the reconcile leg re-triggers the stitch next tick), clears the stale
 * `stitchStartedAt` AND the stale heartbeat, so the re-stitch starts fresh in legacy mode. Only
 * agent-video storyboards are touched. Per-item isolation: one failure never aborts the sweep.
 */
export async function reclaimStalledStitches(serviceClient: SupabaseClient, limit = 20): Promise<ReclaimStalledStitchesResult> {
  const { rows, heartbeatColumn } = await fetchStitchingRows(serviceClient, limit)

  const startedCutoff = Date.now() - STITCH_STALE_MS
  const heartbeatCutoff = Date.now() - STITCH_HEARTBEAT_STALE_MS
  let reverted = 0
  for (const row of rows) {
    const run = firstStitchingRun(row)
    const heartbeatAt = row.stitch_heartbeat_at ?? null
    const heartbeatMs = heartbeatAt ? Date.parse(heartbeatAt) : NaN

    if (!Number.isNaN(heartbeatMs)) {
      // Heartbeat mode: a fresh beat = a live worker, regardless of how old stitchStartedAt is.
      if (heartbeatMs > heartbeatCutoff) continue
    } else {
      // Legacy mode: bound the job's age by stitchStartedAt. A missing/unparseable timestamp is left
      // alone (we can't bound its age); a fresh one is a still-running worker.
      const startedAt = run?.metadata?.agent_video?.stitchStartedAt
      const startedMs = startedAt ? Date.parse(startedAt) : NaN
      if (Number.isNaN(startedMs) || startedMs > startedCutoff) continue
    }

    try {
      // Take the SAME per-content-output lock the render/reconcile paths hold — this is what makes the
      // revert + meta-clear atomic against a concurrent reconcile re-triggering the stitch (an unlocked
      // clear could null a FRESH stamp the re-stitch just wrote, leaving a live stitch the watchdog can
      // never reclaim). Contended → skip; someone is actively working the item.
      const locked = await withAdvisoryLock(serviceClient, hashLockKey(`agent-video-render:${row.id}`), async () => {
        const { data: claimed } = await serviceClient
          .from('content_outputs')
          .update({ video_status: 'rendering', video_stage: 'stitch stalled — retrying' })
          .eq('id', row.id)
          .eq('video_status', 'stitching') // CAS: don't fight a worker that just completed it
          .select('id')
          .maybeSingle()
        if (!claimed) return false // worker finished (or another sweep won) — nothing reverted
        if (run) await patchAgentVideoMeta(serviceClient, run.id, { stitchStartedAt: null })
        // Clear the stale heartbeat AND the job id (only when the columns exist) — a reclaimed job
        // must never leave a beat or an identity behind for the NEXT job to be judged/claimed by.
        if (heartbeatColumn) await stampStitchJob(serviceClient, row.id, null)
        return true
      })
      if (locked.acquired && locked.result === true) reverted++
    } catch (err) {
      console.error(`[reclaimStalledStitches] revert failed for ${row.id}:`, err instanceof Error ? err.message : err)
    }
  }
  return { reverted }
}

// ─── U8 — stitch-failure recovery ───

export interface RecoverStitchFailuresResult {
  recovered: number
}

/** The `video_stage` the U8 recovery rule stamps — SmartAssembly keys its retry-stitch affordance on it. */
export const STITCH_FAILED_RETRYABLE_STAGE = 'stitch failed — retry available'

/**
 * U8 (R13) — `stitching → failed` is a dead-end only when nothing rendered. An item the WORKER failed
 * (`video_stage` carries its `stitch failed:` prefix) that still has ≥1 completed scene with a clip is
 * flipped back to `rendered` with {@link STITCH_FAILED_RETRYABLE_STAGE}, so the retry-stitch /
 * accept-partial affordances (U9) can re-enter. All-scenes-render-failed items carry no such stage and
 * keep `failed`. Idempotent across ticks: a recovered item is `rendered`, out of this query's scope.
 */
export async function recoverStitchFailures(serviceClient: SupabaseClient, limit = 20): Promise<RecoverStitchFailuresResult> {
  const { data, error } = await serviceClient
    .from('content_outputs')
    .select('id, run_id, client_workspace_id, video_stage, runs!inner(id, storyboard)')
    .eq('video_status', 'failed')
    .like('video_stage', 'stitch failed:%')
    .eq('content->>kind', AGENT_VIDEO_STORYBOARD_KIND)
    .eq('is_current', true)
    .limit(limit)
  if (error) {
    console.error('[recoverStitchFailures] query failed:', error.message)
    return { recovered: 0 }
  }

  let recovered = 0
  for (const row of (data ?? []) as unknown as Array<{
    id: string
    run_id: string
    client_workspace_id: string | null
    video_stage: string | null
    runs: { id: string; storyboard: { sections?: StoryboardSection[] } | null } | Array<{ id: string; storyboard: { sections?: StoryboardSection[] } | null }> | null
  }>) {
    const run = Array.isArray(row.runs) ? row.runs[0] ?? null : row.runs
    const sections = run?.storyboard?.sections
    // The recovery precondition: completed clips exist to stitch. Without them the item is a true
    // render failure and `failed` is the honest terminal state.
    const hasClips = Array.isArray(sections) && sections.some((s) => s.render_status === 'completed' && s.clip_url)
    if (!hasClips) continue

    try {
      const locked = await withAdvisoryLock(serviceClient, hashLockKey(`agent-video-render:${row.id}`), async () => {
        const { data: claimed } = await serviceClient
          .from('content_outputs')
          .update({ video_status: 'rendered', video_stage: STITCH_FAILED_RETRYABLE_STAGE })
          .eq('id', row.id)
          .eq('video_status', 'failed') // CAS — never fight a concurrent transition
          .like('video_stage', 'stitch failed:%')
          .select('id')
          .maybeSingle()
        return Boolean(claimed)
      })
      if (locked.acquired && locked.result === true) recovered++
    } catch (err) {
      console.error(`[recoverStitchFailures] recovery failed for ${row.id}:`, err instanceof Error ? err.message : err)
    }
  }
  return { recovered }
}
