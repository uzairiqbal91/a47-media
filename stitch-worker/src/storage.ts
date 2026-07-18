/**
 * Supabase I/O for the stitch worker — download scene assets, upload the final MP4, and report the
 * result straight into `content_outputs` via the REST API (the same pattern the existing VPS worker's
 * `progress-reporter.ts` uses — no callback endpoint needed; the app's feed polls the row).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { SUPABASE_URL, SUPABASE_SERVICE_KEY, OUTPUT_BUCKET } from './config.js'

/** Download a public URL to a local file. */
export async function downloadTo(url: string, dest: string): Promise<void> {
  const res = await fetch(url)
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
  })
  if (!res.ok) {
    throw new Error(`upload failed ${res.status}: ${(await res.text()).slice(0, 300)}`)
  }
  return `${SUPABASE_URL}/storage/v1/object/public/${OUTPUT_BUCKET}/${objectPath}`
}

async function patchContentOutput(contentOutputId: string, data: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/content_outputs?id=eq.${contentOutputId}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(data),
  })
  if (!res.ok) {
    console.warn(`[storage] content_outputs PATCH ${res.status}:`, (await res.text()).slice(0, 300))
  }
}

/** Mark the feed item as the finished, playable combined video. */
export function reportCompletion(contentOutputId: string, videoUrl: string): Promise<void> {
  return patchContentOutput(contentOutputId, {
    video_status: 'completed',
    video_url: videoUrl,
    video_progress: 100,
    video_stage: 'stitched',
  })
}

/** Mark the combine as failed (feed shows failed; the app can retry). */
export function reportFailure(contentOutputId: string, message: string): Promise<void> {
  return patchContentOutput(contentOutputId, {
    video_status: 'failed',
    video_stage: `stitch failed: ${message.slice(0, 200)}`,
  })
}
