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
import { assertConfig, STITCH_SECRET, PORT } from './config.js'
import { stitchScenes, type StitchScene } from './stitch.js'
import { downloadTo, uploadFinalVideo, reportCompletion, reportFailure } from './storage.js'

assertConfig()

interface SceneRequest {
  clipUrl: string
  narrationUrl?: string | null
}
interface StitchRequest {
  contentOutputId: string
  aspectRatio?: string
  scenes: SceneRequest[]
}

const app = express()
app.use(express.json({ limit: '1mb' }))

app.get('/health', (_req, res) => res.json({ ok: true, service: 'stitch-worker' }))

// ── Sequential job queue (ffmpeg is memory-heavy — never run two at once on a small instance) ──
let running = false
const queue: Array<() => Promise<void>> = []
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

app.post('/stitch', async (req, res) => {
  const auth = req.headers.authorization
  if (auth !== `Bearer ${STITCH_SECRET}`) {
    return res.status(401).json({ error: 'unauthorized' })
  }

  const body = req.body as StitchRequest
  const contentOutputId = typeof body?.contentOutputId === 'string' ? body.contentOutputId : ''
  const scenes = Array.isArray(body?.scenes) ? body.scenes : []
  const aspectRatio = typeof body?.aspectRatio === 'string' ? body.aspectRatio : '9:16'
  if (!contentOutputId || scenes.length === 0 || !scenes.every((s) => typeof s?.clipUrl === 'string')) {
    return res.status(400).json({ error: 'contentOutputId and scenes[].clipUrl are required' })
  }

  // Accept immediately; the feed polls content_outputs for completion.
  res.status(202).json({ accepted: true, contentOutputId, scenes: scenes.length, queued: queue.length + (running ? 1 : 0) })

  queue.push(() => processJob(contentOutputId, aspectRatio, scenes))
  void pump()
})

async function processJob(contentOutputId: string, aspectRatio: string, scenes: SceneRequest[]): Promise<void> {
  const work = mkdtempSync(join(tmpdir(), `stitch-${contentOutputId}-`))
  console.log(`[stitch] ${contentOutputId}: ${scenes.length} scenes → ${work}`)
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
    await reportCompletion(contentOutputId, videoUrl)
    console.log(`[stitch] ${contentOutputId}: done ${durationSec.toFixed(1)}s → ${videoUrl}`)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[stitch] ${contentOutputId}: FAILED — ${message}`)
    await reportFailure(contentOutputId, message).catch(() => {})
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

app.listen(PORT, () => console.log(`[stitch-worker] listening on :${PORT}`))
