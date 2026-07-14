/**
 * AI Video Generator — Google Gemini Omni Flash provider client.
 *
 * UNLIKE BytePlus/DashScope, Gemini's /v1beta/interactions call is SYNCHRONOUS: it
 * blocks until generation is done (measured ~34s for a 10s clip), returning the
 * video inline or a files/{id} URI to poll. There is no submit-then-poll-by-task-id
 * primitive, so this is ONE function, not submit + poll.
 *
 * SECURITY: Gemini's download URL carries our GEMINI_API_KEY as a ?key= param. We
 * download + reupload to Supabase HERE (server-side) and return only the permanent
 * Supabase URL — the key-bearing URL is never written to the DB or sent to the
 * browser (hence no CSP change is needed for this provider). Request shape mirrors
 * the proven probe in scripts/test-gemini-omni.mjs.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { downloadAndUploadVideo, type StorageProvider } from '@/lib/storage/upload-video'
import { isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'

const BASE = 'https://generativelanguage.googleapis.com/v1beta'
const GEMINI_MODEL = 'gemini-omni-flash-preview'
const INTERACTIONS_TIMEOUT_MS = 110_000 // the sync generate call; bounded under route maxDuration=300
const POLL_ATTEMPTS = 20 // × 3s = 60s cap on the file-processing poll (usually skipped — video returns inline)
const POLL_INTERVAL_MS = 3000
const GENERATE_MAX_RETRIES = 2

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}

type InputPart = { type: 'image'; data: string; mime_type: string } | { type: 'text'; text: string }

/** Fetch a user's Supabase image and inline it as a base64 part (server-side; never exposes the URL to Google's client). */
async function imagePartFromUrl(url: string): Promise<Extract<InputPart, { type: 'image' }>> {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw new Error(`Failed to fetch input image (HTTP ${res.status})`)
  const mime = res.headers.get('content-type') || 'image/jpeg'
  const buf = Buffer.from(await res.arrayBuffer())
  return { type: 'image', data: buf.toString('base64'), mime_type: mime }
}

async function pollFileActive(fileId: string, key: string): Promise<void> {
  for (let i = 0; i < POLL_ATTEMPTS; i++) {
    const res = await fetch(`${BASE}/files/${fileId}?key=${key}`, { signal: AbortSignal.timeout(15_000) })
    const data = (await res.json().catch(() => ({}))) as { state?: string }
    if (data.state === 'ACTIVE') return
    if (data.state === 'FAILED') throw new Error('Gemini file processing failed')
    await new Promise(r => setTimeout(r, POLL_INTERVAL_MS))
  }
  throw new Error('Gemini file did not become ACTIVE within the poll window')
}

export async function generateGeminiVideo(
  prompt: string,
  opts: {
    ratio: string
    publisherId: string
    rowId: string
    serviceClient: SupabaseClient
    firstFrameUrl?: string   // image_to_video — the video opens on this frame (<FIRST_FRAME>)
    referenceUrls?: string[] // reference_to_video — subjects the model carries into the clip
  },
): Promise<{ videoUrl: string; storagePath: string; storageProvider: StorageProvider }> {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new Error('GEMINI_API_KEY is not configured')

  // Build the `input`: a plain string for text-to-video, or an array of image + text
  // parts for image/reference-to-video. `<FIRST_FRAME>` tags the opening frame; refs
  // are inferred from the image parts (task is auto-detected — no video_config needed).
  const imageUrls = [...(opts.firstFrameUrl ? [opts.firstFrameUrl] : []), ...(opts.referenceUrls ?? [])]
  let input: string | InputPart[]
  if (imageUrls.length === 0) {
    input = prompt
  } else {
    const imageParts = await Promise.all(imageUrls.map(imagePartFromUrl))
    const text = opts.firstFrameUrl ? `<FIRST_FRAME> ${prompt}` : prompt
    input = [...imageParts, { type: 'text', text }]
  }

  // 1. synchronous generate (retry only transient 429/5xx, matching submitSeedance2Job)
  let data: Record<string, unknown> | null = null
  for (let attempt = 0; attempt <= GENERATE_MAX_RETRIES; attempt++) {
    if (attempt > 0) await new Promise(r => setTimeout(r, 1000 * attempt))
    const res = await fetch(`${BASE}/interactions?key=${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: GEMINI_MODEL,
        input,
        response_format: { type: 'video', aspect_ratio: opts.ratio, delivery: 'uri' },
      }),
      signal: AbortSignal.timeout(INTERACTIONS_TIMEOUT_MS),
    })
    if (res.ok) {
      data = (await res.json()) as Record<string, unknown>
      break
    }
    const body = await res.text().catch(() => '')
    if (attempt < GENERATE_MAX_RETRIES && isRetryableStatus(res.status)) continue
    throw new Error(`Gemini generate failed (HTTP ${res.status}): ${body.slice(0, 300)}`)
  }
  if (!data) throw new Error('Gemini generate returned no data')

  // 2. locate the video part in the model_output step
  const steps = (data.steps as Array<{ type?: string; content?: Array<{ type?: string; uri?: string }> }>) ?? []
  const output = steps.find(s => s.type === 'model_output')
  const videoPart = output?.content?.find(c => c.type === 'video')
  if (!videoPart?.uri) throw new Error('Gemini response had no video URI')

  // 3. resolve to an authenticated download URL (poll the file only if it isn't ready yet)
  let downloadUrl: string
  if (videoPart.uri.includes('/files/') && !videoPart.uri.includes(':download')) {
    const fileId = videoPart.uri.split('/files/')[1].split(':')[0].split('?')[0]
    await pollFileActive(fileId, key)
    downloadUrl = `${BASE}/files/${fileId}:download?alt=media&key=${key}`
  } else {
    downloadUrl = `${videoPart.uri}${videoPart.uri.includes('?') ? '&' : '?'}key=${key}`
  }

  // 4. defense-in-depth: re-check the SSRF allowlist before fetching (mirrors handleVideoCompletion)
  if (!isAllowedVideoUrl(downloadUrl)) {
    throw new Error('Gemini download URL failed the SSRF allowlist check')
  }

  // 5. download + reupload to Supabase — the key-bearing URL never leaves the server
  const result = await downloadAndUploadVideo({
    videoUrl: downloadUrl,
    publisherId: opts.publisherId,
    rowId: opts.rowId,
    serviceClient: opts.serviceClient,
  })
  if (!result.ok) throw new Error(`Gemini reupload failed: ${result.reason}`)

  return { videoUrl: result.videoUrl, storagePath: result.storagePath, storageProvider: result.storageProvider }
}
