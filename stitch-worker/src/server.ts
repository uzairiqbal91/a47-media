/**
 * Stitch worker HTTP service. One endpoint: POST /stitch accepts an approved multi-scene job (ordered
 * clip + narration URLs), and asynchronously downloads → combines (see stitch.ts) → uploads the final
 * 9:16 MP4 → reports `content_outputs.video_status='completed'` with the permanent URL. The app's feed
 * polls that row (no callback needed). Jobs run ONE AT A TIME (a memory-safe queue — ffmpeg is heavy).
 *
 * Auth: `Authorization: Bearer <STITCH_WORKER_SECRET>` (a shared secret with the Next app).
 */
import express from 'express'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { timingSafeEqual } from 'node:crypto'
import { assertConfig, STITCH_SECRET, PORT } from './config.js'
import { stitchScenes, type StitchScene } from './stitch.js'
import { downloadTo, uploadFinalVideo, reportCompletion, reportFailure, reportHeartbeat, reStampStitchJob } from './storage.js'

assertConfig()

interface SceneRequest {
  clipUrl: string
  narrationUrl?: string | null
}
interface StitchRequest {
  contentOutputId: string
  aspectRatio?: string
  scenes: SceneRequest[]
  /** F4 — the per-dispatch job identity; threaded through every PATCH as an extra filter. */
  stitchJobId?: string | null
}

const app = express()
app.use(express.json({ limit: '1mb' }))

app.get('/health', (_req, res) => res.json({ ok: true, service: 'stitch-worker' }))

// ── Sequential job queue (ffmpeg is memory-heavy — never run two at once on a small instance) ──
let running = false
const queue: Array<() => Promise<void>> = []
// In-flight dedupe: the app's staleness watchdog re-POSTs a job it believes stranded, but under a
// backlogged queue the original may simply not have run yet — accepting the duplicate would burn a
// full second download+ffmpeg+upload cycle for the same output. Keyed by contentOutputId → the
// running job's `stitchJobId` (or null pre-DDL), cleared when the job finishes (either way); the
// completion PATCH is CAS'd on `video_status=stitching`, so re-running after a genuine crash is safe.
//
// F1 (round 2): the value is the RUNNING job's id so a dedupe can re-stamp the row back to it — a
// watchdog re-dispatch stamps a fresh id the running job does not carry, which would otherwise strand
// the finished video (its completion filters on the superseded id → zero rows).
const inFlight = new Map<string, string | null>()
async function pump() {
  if (running) return
  running = true
  try {
    while (queue.length) {
      const job = queue.shift()!
      await job().catch((e) => console.error('[stitch] job error:', e))
    }
  } finally {
    running = false
  }
}

/** Constant-time bearer check — a plain `!==` leaks the secret one byte at a time via timing. */
function authOk(header: string | undefined): boolean {
  if (!header) return false
  const expected = `Bearer ${STITCH_SECRET}`
  const a = Buffer.from(header)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

app.post('/stitch', async (req, res) => {
  if (!authOk(req.headers.authorization)) {
    return res.status(401).json({ error: 'unauthorized' })
  }

  const body = req.body as StitchRequest
  const contentOutputId = typeof body?.contentOutputId === 'string' ? body.contentOutputId : ''
  const scenes = Array.isArray(body?.scenes) ? body.scenes : []
  const aspectRatio = typeof body?.aspectRatio === 'string' ? body.aspectRatio : '9:16'
  // Same UUID discipline as contentOutputId — it flows into a PostgREST filter.
  const stitchJobId = typeof body?.stitchJobId === 'string' && UUID_RE.test(body.stitchJobId) ? body.stitchJobId : null
  // contentOutputId flows into a temp-dir name, a storage object path, and a PostgREST filter — require
  // a real UUID so it can't inject filter syntax or path segments even if the shared secret leaks.
  if (!UUID_RE.test(contentOutputId) || scenes.length === 0 || !scenes.every((s) => typeof s?.clipUrl === 'string')) {
    return res.status(400).json({ error: 'a UUID contentOutputId and scenes[].clipUrl are required' })
  }

  // Duplicate of a job already queued/running (watchdog re-POST under backlog) → acknowledge, don't
  // re-queue. F1: re-stamp the row back to the RUNNING job's id so its completion PATCH still lands
  // (the incoming duplicate carries a newer id from the watchdog re-dispatch; the running job we
  // hold does not). Only when the running job HAS an id and it differs — an id-free (pre-DDL)
  // running job filters nothing, so its completion matches regardless.
  if (inFlight.has(contentOutputId)) {
    const runningJobId = inFlight.get(contentOutputId) ?? null
    console.log(`[stitch] ${contentOutputId}: duplicate request deduped (already queued/running)`)
    if (runningJobId && runningJobId !== stitchJobId) {
      void reStampStitchJob(contentOutputId, runningJobId)
    }
    return res.status(202).json({ accepted: true, deduped: true, contentOutputId, runningJobId })
  }
  inFlight.set(contentOutputId, stitchJobId)

  // Accept immediately; the feed polls content_outputs for completion.
  res.status(202).json({ accepted: true, contentOutputId, scenes: scenes.length, queued: queue.length + (running ? 1 : 0) })

  queue.push(() => processJob(contentOutputId, aspectRatio, scenes, stitchJobId).finally(() => inFlight.delete(contentOutputId)))
  void pump()
})

/** U12 — beat every 60s while a job is actively processing (queued jobs do not beat — deferred). */
const HEARTBEAT_INTERVAL_MS = 60_000

async function processJob(contentOutputId: string, aspectRatio: string, scenes: SceneRequest[], stitchJobId: string | null): Promise<void> {
  const work = mkdtempSync(join(tmpdir(), `stitch-${contentOutputId}-`))
  console.log(`[stitch] ${contentOutputId}: ${scenes.length} scenes → ${work}${stitchJobId ? ` (job ${stitchJobId})` : ''}`)
  // Heartbeat while the job runs, so the app's watchdog can tell "slow but alive" from "restarted".
  // Best-effort: reportHeartbeat swallows every error (missing column pre-DDL, transient network).
  // First beat immediately — a long first download should already count as alive.
  void reportHeartbeat(contentOutputId, stitchJobId)
  const heartbeat = setInterval(() => void reportHeartbeat(contentOutputId, stitchJobId), HEARTBEAT_INTERVAL_MS)
  try {
    const local: StitchScene[] = []
    for (let i = 0; i < scenes.length; i++) {
      const clip = join(work, `clip_${i}.mp4`)
      await downloadTo(scenes[i].clipUrl, clip)
      let narrationPath: string | null = null
      if (scenes[i].narrationUrl) {
        narrationPath = join(work, `narr_${i}.wav`)
        await downloadTo(scenes[i].narrationUrl!, narrationPath)
      }
      local.push({ clipPath: clip, narrationPath })
    }

    const outputPath = join(work, 'final.mp4')
    const { durationSec } = await stitchScenes({ scenes: local, aspectRatio, workDir: work, outputPath })
    const videoUrl = await uploadFinalVideo(outputPath, contentOutputId)
    await reportCompletion(contentOutputId, videoUrl, stitchJobId)
    console.log(`[stitch] ${contentOutputId}: done ${durationSec.toFixed(1)}s → ${videoUrl}`)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[stitch] ${contentOutputId}: FAILED — ${message}`)
    await reportFailure(contentOutputId, message, stitchJobId).catch((e) =>
      console.error(`[stitch] ${contentOutputId}: could not report failure:`, e instanceof Error ? e.message : e),
    )
  } finally {
    clearInterval(heartbeat)
    rmSync(work, { recursive: true, force: true })
  }
}

app.listen(PORT, () => console.log(`[stitch-worker] listening on :${PORT}`))
