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
import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import { downloadAndUploadVideo, type StorageProvider } from '@/lib/storage/upload-video'
import { isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'
import { isOutcomeUnknownFetchError, SubmitOutcomeUnknownError } from '@/lib/ai/submit-indeterminate'

const BASE = 'https://generativelanguage.googleapis.com/v1beta'
const HOST = 'https://generativelanguage.googleapis.com' // Files API lives at the ROOT, not under /v1beta
const GEMINI_MODEL = 'gemini-omni-1.2-flash'
const INTERACTIONS_TIMEOUT_MS = 110_000 // the sync generate call; bounded under route maxDuration=300
const POLL_ATTEMPTS = 20 // × 3s = 60s cap on the file-processing poll (usually skipped — video returns inline)
const POLL_INTERVAL_MS = 3000
const GENERATE_MAX_RETRIES = 2

// The whole synchronous request must return BEFORE the route's maxDuration (300s) so a
// Vercel hard-kill can never skip the caller's catch and strand the upfront credit charge.
// The edit path's per-leg AbortSignal timeouts (fetch 60s + upload 120s + poll 60s +
// interactions 110s + download) can sum well past 300s, so every leg is clamped to the
// smaller of its own ceiling and the remaining overall budget — the function then aborts
// cleanly into the failed+refund path instead of being killed mid-flight.
const OVERALL_BUDGET_MS = 280_000

/** Fires at the sooner of `legMs` from now or the overall deadline — so no single leg can
 *  push total wall-time past OVERALL_BUDGET_MS. Never returns a non-positive timeout. */
function budgetedSignal(deadline: number, legMs: number): AbortSignal {
  return AbortSignal.timeout(Math.max(1_000, Math.min(legMs, deadline - Date.now())))
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}

type InputPart =
  | { type: 'image'; data: string; mime_type: string }
  | { type: 'video'; uri: string }
  | { type: 'text'; text: string }

/** Fetch a user's Supabase image and inline it as a base64 part (server-side; never exposes the URL to Google's client). */
async function imagePartFromUrl(url: string, deadline: number): Promise<Extract<InputPart, { type: 'image' }>> {
  const res = await fetch(await studioUrlForVendorFetch(url), { signal: budgetedSignal(deadline, 30_000) })
  if (!res.ok) throw new Error(`Failed to fetch input image (HTTP ${res.status})`)
  const mime = res.headers.get('content-type') || 'image/jpeg'
  const buf = Buffer.from(await res.arrayBuffer())
  return { type: 'image', data: buf.toString('base64'), mime_type: mime }
}

/** Video output tokens per second of 720p (probe-verified 2026-07-14: 57,920 tok = 10s). */
export const VIDEO_TOKENS_PER_SECOND = 5792

/** Max produced/billable clip length for Gemini Omni Flash (probe-verified ~10s). Single
 *  source of truth for the cap that route.ts charges upfront and reconcile refunds down to. */
export const GEMINI_MAX_DURATION_SECONDS = 10

/**
 * Reconcile the upfront credit cap down to the ACTUAL produced clip length. We charge the
 * 10-credit cap upfront (never trusting the client's `duration`); after generation we refund
 * the difference between the cap and what the model really produced (`outputSeconds`, from
 * server-observed usage tokens). Pure + safe-by-default: a missing/non-finite `outputSeconds`
 * keeps the full cap (never underbills), and the refund can never exceed the cap (never mints
 * credits). `costFor(sec)` supplies the credit cost for a whole-second length — injected so
 * this stays free of the model registry and is unit-testable in isolation.
 */
export function reconcileGeminiCredit(
  perVideoCost: number,
  outputSeconds: number | undefined,
  costFor: (seconds: number) => number,
): { creditCost: number; refund: number } {
  if (typeof outputSeconds !== 'number' || !Number.isFinite(outputSeconds)) {
    return { creditCost: perVideoCost, refund: 0 }
  }
  const billedSec = Math.min(Math.max(Math.round(outputSeconds), 1), GEMINI_MAX_DURATION_SECONDS)
  const actualCost = costFor(billedSec)
  const refund = Math.max(0, perVideoCost - actualCost)
  return { creditCost: refund > 0 ? actualCost : perVideoCost, refund }
}

/**
 * Derive the ACTUAL produced clip length (whole seconds) from the response usage.
 * Server-observed and unspoofable — this is what we bill on, for both generate and edit
 * (a crafted request can't change the model's real output). Returns undefined if the
 * usage block is missing so the caller falls back to the charged cap (never underbills).
 * Exported for unit testing — it is the billing-critical quantity.
 */
export function outputVideoSeconds(data: Record<string, unknown>): number | undefined {
  const usage = data.usage as { output_tokens_by_modality?: Array<{ modality?: string; tokens?: number }> } | undefined
  const tokens = usage?.output_tokens_by_modality?.find(m => m.modality === 'video')?.tokens
  if (typeof tokens !== 'number' || tokens <= 0) return undefined
  return Math.max(1, Math.round(tokens / VIDEO_TOKENS_PER_SECOND))
}

/**
 * Upload a user's Supabase video to Google's Files API (edit task) and return the
 * ACTIVE file URI. Resumable protocol (verified live 2026-07-14): start → upload+
 * finalize → poll until state ACTIVE. Videos are too big to inline as base64.
 * Server-side only — the user's video never reaches Google from the browser.
 */
async function uploadVideoToGeminiFiles(url: string, key: string, deadline: number): Promise<string> {
  const src = await fetch(await studioUrlForVendorFetch(url), { signal: budgetedSignal(deadline, 60_000) })
  if (!src.ok) throw new Error(`Failed to fetch edit video (HTTP ${src.status})`)
  const mime = src.headers.get('content-type') || 'video/mp4'
  const bytes = Buffer.from(await src.arrayBuffer())

  // 1. start the resumable upload → the upload URL comes back in a response header
  const start = await fetch(`${HOST}/upload/v1beta/files?key=${key}`, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(bytes.length),
      'X-Goog-Upload-Header-Content-Type': mime,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: 'edit-input' } }),
    signal: budgetedSignal(deadline, 30_000),
  })
  const uploadUrl = start.headers.get('x-goog-upload-url')
  if (!uploadUrl) {
    const body = await start.text().catch(() => '')
    throw new Error(`Gemini Files API start failed (HTTP ${start.status}): ${body.slice(0, 200)}`)
  }

  // 2. upload the bytes + finalize
  const up = await fetch(uploadUrl, {
    method: 'POST',
    headers: { 'X-Goog-Upload-Command': 'upload, finalize', 'X-Goog-Upload-Offset': '0', 'Content-Length': String(bytes.length) },
    body: bytes,
    signal: budgetedSignal(deadline, 120_000),
  })
  const file = ((await up.json().catch(() => ({}))) as { file?: { name?: string; uri?: string; state?: string } }).file
  if (!file?.name || !file?.uri) throw new Error('Gemini Files API upload returned no file')

  // 3. poll until ACTIVE — one shared check-first poll (file.name is like "files/abc";
  //    `${BASE}/files/{id}` === `${HOST}/v1beta/files/{id}`, so pollFileActive covers both).
  if (file.state !== 'ACTIVE') await pollFileActive(file.name.replace(/^files\//, ''), key, deadline)
  return file.uri
}

async function pollFileActive(fileId: string, key: string, deadline: number): Promise<void> {
  for (let i = 0; i < POLL_ATTEMPTS; i++) {
    const res = await fetch(`${BASE}/files/${fileId}?key=${key}`, { signal: budgetedSignal(deadline, 15_000) })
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
    editVideoUrl?: string    // edit — the user's uploaded clip to transform (Files API)
  },
): Promise<{ videoUrl: string; storagePath: string; storageProvider: StorageProvider; outputSeconds?: number; durationSec?: number | null }> {
  assertLiveVendorCallsAllowed('gemini')
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new Error('GEMINI_API_KEY is not configured')

  // The whole call must finish inside OVERALL_BUDGET_MS so it returns (success OR throw)
  // before the route's maxDuration kills the function — every leg below clamps to what's
  // left of this deadline. A blown budget throws, which the caller catches → failed+refund.
  const deadline = Date.now() + OVERALL_BUDGET_MS

  // Build the request per task. EDIT (video-to-video): the uploaded clip goes to the
  // Files API, referenced as a video part; task='edit'; NO aspect_ratio (verified — the
  // API rejects it for edit; output ratio comes from the source). Otherwise text/image.
  let input: string | InputPart[]
  const responseFormat: Record<string, unknown> = { type: 'video', delivery: 'uri' }
  let generationConfig: Record<string, unknown> | undefined
  if (opts.editVideoUrl) {
    const fileUri = await uploadVideoToGeminiFiles(opts.editVideoUrl, key, deadline)
    input = [{ type: 'video', uri: fileUri }, { type: 'text', text: prompt }]
    generationConfig = { video_config: { task: 'edit' } }
  } else {
    // text-to-video (plain string) or image/reference-to-video (image + text parts).
    // <FIRST_FRAME> tags the opening frame; refs are inferred from the image parts.
    const imageUrls = [...(opts.firstFrameUrl ? [opts.firstFrameUrl] : []), ...(opts.referenceUrls ?? [])]
    if (imageUrls.length === 0) {
      input = prompt
    } else {
      const imageParts = await Promise.all(imageUrls.map(u => imagePartFromUrl(u, deadline)))
      const text = opts.firstFrameUrl ? `<FIRST_FRAME> ${prompt}` : prompt
      input = [...imageParts, { type: 'text', text }]
    }
    responseFormat.aspect_ratio = opts.ratio // only valid for generate, not edit
    // ENG-2361 — Omni 1.2 makes up to 15 s when the words ask for it, and we charge a 10 s clip. A set length wins over the words.
    responseFormat.duration = `${GEMINI_MAX_DURATION_SECONDS}s`
  }

  // 1. synchronous generate (retry only transient 429/5xx, matching submitSeedance2Job)
  let data: Record<string, unknown> | null = null
  for (let attempt = 0; attempt <= GENERATE_MAX_RETRIES; attempt++) {
    if (attempt > 0) await new Promise(r => setTimeout(r, 1000 * attempt))
    let res: Response
    try {
      res = await fetch(`${BASE}/interactions?key=${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: GEMINI_MODEL,
          input,
          response_format: responseFormat,
          ...(generationConfig ? { generation_config: generationConfig } : {}),
        }),
        signal: budgetedSignal(deadline, INTERACTIONS_TIMEOUT_MS),
      })
    } catch (err) {
      // The generate request went out and no answer came back: Google may have made and billed
      // the video. Only this call is unknown; every leg before it never reached generation (ENG-1335).
      if (isOutcomeUnknownFetchError(err)) throw new SubmitOutcomeUnknownError('google', err)
      throw err
    }
    if (res.ok) {
      data = (await res.json()) as Record<string, unknown>
      break
    }
    const body = await res.text().catch(() => '')
    const failure = new Error(`Gemini generate failed (HTTP ${res.status}): ${body.slice(0, 300)}`)
    // A gateway timeout is Google's front end giving up on a backend that may still be rendering.
    // Retrying would send the video again. The caller holds the charge and does not resend.
    if (res.status === 504) throw new SubmitOutcomeUnknownError('google', failure)
    if (attempt < GENERATE_MAX_RETRIES && isRetryableStatus(res.status)) continue
    throw failure
  }
  if (!data) throw new Error('Gemini generate returned no data')

  // 2. locate the video part in the model_output step
  const steps = (data.steps as Array<{ type?: string; content?: Array<{ type?: string; uri?: string; text?: string }> }>) ?? []
  const output = steps.find(s => s.type === 'model_output')
  const videoPart = output?.content?.find(c => c.type === 'video')
  if (!videoPart?.uri) {
    // A safety block, an unsupported prompt, or a rejected upload (e.g. a recognizable
    // person) comes back 200 with a TEXT explanation instead of a video part — surface it.
    const refusal = steps.flatMap(s => s.content ?? []).find(c => c.type === 'text')?.text
    throw new Error(refusal
      ? `Gemini declined: ${refusal.slice(0, 200)}`
      : 'Gemini returned no video — the prompt or upload may be blocked by safety filters.')
  }

  // 3. resolve to an authenticated download URL (poll the file only if it isn't ready yet)
  let downloadUrl: string
  if (videoPart.uri.includes('/files/') && !videoPart.uri.includes(':download')) {
    const fileId = videoPart.uri.split('/files/')[1].split(':')[0].split('?')[0]
    await pollFileActive(fileId, key, deadline)
    downloadUrl = `${BASE}/files/${fileId}:download?alt=media&key=${key}`
  } else {
    downloadUrl = `${videoPart.uri}${videoPart.uri.includes('?') ? '&' : '?'}key=${key}`
  }

  // 4. defense-in-depth: re-check the SSRF allowlist before fetching (mirrors handleVideoCompletion)
  if (!isAllowedVideoUrl(downloadUrl)) {
    throw new Error('Gemini download URL failed the SSRF allowlist check')
  }

  // Don't start a fresh (large) download if we're already out of budget — fail cleanly
  // into the caller's refund path rather than risk a platform kill mid-reupload.
  if (Date.now() >= deadline) throw new Error('Gemini generation exceeded its time budget')

  // 5. download + reupload to Supabase — the key-bearing URL never leaves the server
  const result = await downloadAndUploadVideo({
    videoUrl: downloadUrl,
    publisherId: opts.publisherId,
    rowId: opts.rowId,
    serviceClient: opts.serviceClient,
  })
  if (!result.ok) throw new Error(`Gemini reupload failed: ${result.reason}`)

  // The billed length is the model's ACTUAL video output (from usage tokens) — used by
  // the route to refund the upfront cap down to what was really produced (generate + edit).
  return { videoUrl: result.videoUrl, storagePath: result.storagePath, storageProvider: result.storageProvider, outputSeconds: outputVideoSeconds(data), durationSec: result.durationSec }
}
