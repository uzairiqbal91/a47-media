/**
 * Supabase I/O for the stitch worker — download scene assets, upload the final MP4, and report the
 * result straight into `content_outputs` via the REST API (the same pattern the existing VPS worker's
 * `progress-reporter.ts` uses — no callback endpoint needed; the app's feed polls the row).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { SUPABASE_URL, SUPABASE_SERVICE_KEY, OUTPUT_BUCKET } from './config.js'

/** No fetch may hang forever — a stuck download/upload/PATCH would wedge the single-job queue. */
const DOWNLOAD_TIMEOUT_MS = 120_000
const UPLOAD_TIMEOUT_MS = 180_000
const PATCH_TIMEOUT_MS = 30_000

/** The only host the worker may download scene assets from — our own Supabase storage. */
const SUPABASE_HOST = (() => {
  try {
    return new URL(SUPABASE_URL).hostname
  } catch {
    return ''
  }
})()

/**
 * Guard against SSRF: the caller supplies clip/narration URLs, so restrict downloads to https on our
 * own Supabase host. Without this the shared bearer secret would be an internal-network fetch primitive
 * (metadata endpoints, private services). Belt-and-suspenders alongside the app-side allowlist.
 */
function assertAllowedAssetUrl(url: string): void {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`invalid asset url: ${url}`)
  }
  if (parsed.protocol !== 'https:') throw new Error(`asset url must be https: ${url}`)
  if (!SUPABASE_HOST || parsed.hostname !== SUPABASE_HOST) {
    throw new Error(`asset url host not allowed (expected ${SUPABASE_HOST}): ${parsed.hostname}`)
  }
}

/** Download an allowlisted Supabase public URL to a local file (with a hard timeout). */
export async function downloadTo(url: string, dest: string): Promise<void> {
  assertAllowedAssetUrl(url)
  const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`download ${res.status} for ${url}`)
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()))
}

/** Upload the final MP4 to the public bucket (upsert) and return its permanent public URL. */
export async function uploadFinalVideo(localPath: string, contentOutputId: string): Promise<string> {
  const objectPath = `agent-stitched/${contentOutputId}.mp4`
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${OUTPUT_BUCKET}/${objectPath}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      'Content-Type': 'video/mp4',
      'x-upsert': 'true',
    },
    body: readFileSync(localPath),
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
  })
  if (!res.ok) {
    throw new Error(`upload failed ${res.status}: ${(await res.text()).slice(0, 300)}`)
  }
  return `${SUPABASE_URL}/storage/v1/object/public/${OUTPUT_BUCKET}/${objectPath}`
}

/**
 * PATCH the row, but ONLY while it is still `video_status=stitching` — the state precondition that
 * (a) prevents this worker (holding a service-role key) from overwriting an arbitrary content_output
 * chosen by caller-supplied id, and (b) stops a delayed/duplicate job from clobbering a newer status.
 * Throws on a non-2xx response so completion/failure reporting can't be silently lost (which would
 * strand the row at `stitching` forever).
 */
async function patchContentOutput(contentOutputId: string, data: Record<string, unknown>): Promise<void> {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/content_outputs?id=eq.${encodeURIComponent(contentOutputId)}&video_status=eq.stitching`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_SERVICE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(PATCH_TIMEOUT_MS),
    },
  )
  if (!res.ok) {
    throw new Error(`content_outputs PATCH ${res.status}: ${(await res.text()).slice(0, 300)}`)
  }
}

/**
 * PATCH with the heartbeat column included, falling back to the same payload WITHOUT it when the
 * column does not exist yet (the pre-DDL window: PostgREST rejects the unknown column with a 400
 * PGRST204 naming it). The completion/failure report must never be lost to a missing optional
 * column — a stranded `stitching` row is a far worse failure than a missing heartbeat clear.
 */
async function patchWithHeartbeatFallback(
  contentOutputId: string,
  data: Record<string, unknown>,
): Promise<void> {
  try {
    await patchContentOutput(contentOutputId, { ...data, stitch_heartbeat_at: null })
    return
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (!message.includes('stitch_heartbeat_at')) throw err
  }
  await patchContentOutput(contentOutputId, data)
}

/**
 * U12 — heartbeat: "this job is still alive". Best-effort BY DESIGN: a missing column (pre-DDL), a
 * transient network error, or a row no longer `stitching` must never affect the job itself — the
 * app-side watchdog simply falls back to its legacy stitchStartedAt rule when beats are absent.
 * The `video_status=eq.stitching` filter in patchContentOutput means a beat for a finished/reclaimed
 * job matches zero rows — a stale worker can never resurrect a heartbeat on a row it no longer owns.
 */
export async function reportHeartbeat(contentOutputId: string): Promise<void> {
  try {
    await patchContentOutput(contentOutputId, { stitch_heartbeat_at: new Date().toISOString() })
  } catch (err) {
    console.warn(
      `[stitch] ${contentOutputId}: heartbeat skipped — ${err instanceof Error ? err.message.slice(0, 200) : err}`,
    )
  }
}

/** Mark the feed item as the finished, playable combined video (and clear the job's heartbeat). */
export function reportCompletion(contentOutputId: string, videoUrl: string): Promise<void> {
  return patchWithHeartbeatFallback(contentOutputId, {
    video_status: 'completed',
    video_url: videoUrl,
    video_progress: 100,
    video_stage: 'stitched',
  })
}

/** Mark the combine as failed (feed shows failed; the app can retry). Clears the job's heartbeat. */
export function reportFailure(contentOutputId: string, message: string): Promise<void> {
  return patchWithHeartbeatFallback(contentOutputId, {
    video_status: 'failed',
    video_stage: `stitch failed: ${message.slice(0, 200)}`,
  })
}
