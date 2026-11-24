import { createHash } from 'node:crypto'
import sharp from 'sharp'

import {
  callOpenRouterVisionWithFinishReason,
  GEMINI_FLASH_LATEST_MODEL,
  parseAIResponse,
} from '@/lib/ai/openrouter'
import { readRenderPrep, writeRenderPrep } from '@/lib/ai/render-prep-cache'
import type { CostAttribution } from '@/lib/ai/usage-meter'

/**
 * Destroy every human likeness in a STYLE/LAYOUT reference before it reaches an image model.
 *
 * ENG-422, reproduced on prod run 86c897a4 (2026-08-30): a Daman Markets webinar promo carrying
 * Habib Akiki's face was passed as a `style` reference to `generateAiSlideImage`. The model drew a
 * studio portrait OF HIM, that portrait was then filed as the slide's `content` reference, and the
 * whole-slide prompt — which hard-requires preserving a CONTENT face exactly — faithfully rendered
 * him onto a Malaysian refugee-policy story whose own body copy names a different person.
 *
 * The prompt already forbids reusing a reference's people. That instruction was never the operative
 * rule at the seam where it mattered: by the final render the face was labelled CONTENT, and CONTENT
 * is protected. The only place the likeness can actually be stopped is BEFORE the model sees it.
 *
 * This is the same rule ENG-409 already states over `personFreeGroundingCandidates` in
 * `render-html-carousel.ts` — "handing a real face to an image model is asking it to reproduce a
 * likeness". That filter was applied to researched photographs and not to brand references, which
 * travel to the same `generateGraphicImage` call. This closes that half.
 *
 * Mosaic rather than blur or crop, deliberately:
 *   - crop destroys the composition the reference exists to teach;
 *   - a generative model can reconstruct a plausible face out of a blur;
 *   - a mosaic removes the identity signal while leaving the subject's placement and scale intact,
 *     so the reference still says "portrait here, this big" without saying whose.
 */

export interface ReferenceFaceBox {
  /** Normalized 0..1, relative to the reference's own width/height. */
  x: number
  y: number
  width: number
  height: number
}

export interface MaskedReference {
  bytes: Buffer
  mimeType: string
  facesDetected: number
  facesMasked: number
  /** Vision was asked and could not answer. See the fail-open note on {@link maskReferenceFaces}. */
  detectionFailed?: true
}

/** Blocks across the longest edge of a masked region. Low on purpose — this is not pixelation for
 *  taste, it is identity destruction, and 6 blocks cannot carry a recognizable face. */
const MOSAIC_BLOCKS = 6

/** Vision boxes are approximate. Grow each one before masking so a tight box does not leave a
 *  recognizable jaw, hairline or ear outside the mosaic. */
const BOX_PADDING = 0.12

/** Detection is a small structured read, not a generation. Kept well under the reference-fetch
 *  budget so a slow vision call cannot dominate an image generation. */
const DETECTION_TIMEOUT_MS = 20_000

const DETECTION_PROMPT = `You locate human faces in an image.

Return ONLY JSON: {"faces":[{"x":0.0,"y":0.0,"width":0.0,"height":0.0}]}

Rules:
- One entry per visible human face, including partial, blurred, small and background faces.
- Coordinates are fractions of the image width/height, origin top-left. x/y is the top-left corner.
- Cover the whole head — hair, jaw and ears — not just the eyes-to-chin area.
- Include faces in logos, illustrations, drawings and photographs of screens.
- Do NOT include: hands, bodies without a visible face, statues, or abstract shapes.
- If there are no human faces, return {"faces":[]}.`

/**
 * ENG-2297 — room for the model's reasoning AND its answer. At 1,024, 20–50% of production scans a day stopped at the
 * cap mid-reasoning (`finish_reason=length`, 1,018–1,024 tokens) and were thrown away, paid for; the finished ones
 * reason 275–420 tokens on average and at most ~1,000. The cap is a ceiling, not a spend: an easy picture costs the same.
 */
const DETECTION_MAX_TOKENS = 4096
/**
 * ENG-2297 — a busy picture can think past `DETECTION_TIMEOUT_MS` (2,500–4,000 tokens), and at temperature 0 every retry
 * thought the same way and timed out too (production: 26 of 114 calls, 9 pictures). So the careful scan is asked once;
 * one that does not finish is asked again with less thinking (so are the ENG-2244 short attempts). Measured on 104 style references and 40 slides: 4 did not
 * finish in 20 s, all did with `low` (slowest 8.8 s), and only tiny faces in a crowd differed.
 */
const BRIEF_REASONING = { effort: 'low', exclude: true } as const
/** After the one careful scan; the same three attempts in all as before. */
const RETRY_ATTEMPTS = 2
/**
 * ENG-848 (A4) — the version STORED face boxes are filed under: the model and a hash of the prompt
 * and token budget it was asked with. Changing either is a clean miss.
 */
const DETECTION_CACHE_VERSION = `${GEMINI_FLASH_LATEST_MODEL}#${createHash('sha256')
  .update(`${DETECTION_PROMPT}\n${DETECTION_MAX_TOKENS}`)
  .digest('hex')
  .slice(0, 16)}`
/** Stored boxes older than this are detected again (the `latest` model alias moves). */
const DETECTION_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60_000

/**
 * Detections are memoized by content hash, and in-flight lookups are shared.
 *
 * A carousel renders its slides concurrently and every slide carries the SAME style reference, so
 * without this a five-slide render pays for five identical vision calls that all start before any
 * of them finishes. Process-local and unbounded by design: it lives for one render, not one deploy.
 */
const detectionCache = new Map<string, Promise<ReferenceFaceBox[]>>()
/** ENG-2244 — finished detections, so a caller with its own short attempt takes one at once. */
const detectedBoxes = new Map<string, ReferenceFaceBox[]>()
/** ENG-2244 — own short attempts in flight, shared by concurrent retries of the same bytes. */
const ownAttempts = new Map<string, Promise<ReferenceFaceBox[]>>()

/** Test seam. Production never clears this — the process is the lifetime. */
export function __resetReferenceFaceCache(): void {
  detectionCache.clear()
  detectedBoxes.clear()
  ownAttempts.clear()
}

function isUsableBox(box: unknown): box is ReferenceFaceBox {
  if (!box || typeof box !== 'object') return false
  const { x, y, width, height } = box as Record<string, unknown>
  return [x, y, width, height].every((v) => typeof v === 'number' && Number.isFinite(v))
    && (width as number) > 0 && (height as number) > 0
    && (x as number) < 1 && (y as number) < 1
    && (x as number) + (width as number) > 0 && (y as number) + (height as number) > 0
}

export async function detectReferenceFaces(
  bytes: Buffer,
  mimeType: string,
  /** ENG-1141 — the run and workspace the scan is spent on. */
  attribution?: CostAttribution,
  /**
   * ENG-2244 — the reduced reference retry: a shared scan of these bytes may be stuck in its
   * retries, so this caller also makes ONE short attempt of its own and takes whichever answers
   * first. A finished answer is still taken at once.
   */
  options: { ownAttempt?: { timeoutMs: number } } = {},
): Promise<ReferenceFaceBox[]> {
  const key = createHash('sha256').update(bytes).digest('hex')
  const known = detectedBoxes.get(key)
  if (known) return known
  const cached = detectionCache.get(key)
  if (cached && !options.ownAttempt) return cached

  const scan = (timeout: number, attempts?: number) => (async () => {
    // ENG-848 (A4) — the same bytes were scanned on an earlier render: take those boxes. Only a
    // FINISHED, readable detection is ever stored (below), so a stored "no faces" is a real answer,
    // never a failed scan; the mosaic is still drawn from these bytes by `maskReferenceFaces`.
    const stored = await readRenderPrep('face_boxes', key, DETECTION_CACHE_VERSION, {
      maxAgeMs: DETECTION_CACHE_MAX_AGE_MS,
    })
    const storedFaces = (stored as { faces?: unknown } | undefined)?.faces
    if (Array.isArray(storedFaces)) return storedFaces.filter(isUsableBox)
    const ask = async (extra: { timeout: number; maxRetries: number; reasoning?: typeof BRIEF_REASONING }) => {
      const completion = await callOpenRouterVisionWithFinishReason(
        DETECTION_PROMPT,
        [{ base64: bytes.toString('base64'), mimeType }],
        'List every human face in this image.',
        {
          model: GEMINI_FLASH_LATEST_MODEL,
          temperature: 0,
          maxTokens: DETECTION_MAX_TOKENS,
          tag: 'graphic.reference-faces',
          attribution,
          ...extra,
        },
      )
      // The model spends this budget on reasoning first, so a length stop is a cut-off reply. jsonrepair would close
      // that fragment into {"faces":[]} and a real face would look like no face: it is refused, never read.
      // ENG-2297 — the budget is sized so the reasoning finishes (it was 1,024, and half the scans stopped at it).
      if (completion.finishReason !== 'stop') {
        throw new Error(`face detection unfinished (finish_reason=${completion.finishReason ?? 'missing'})`)
      }
      const parsed = parseAIResponse(completion.content) as { faces?: unknown } | null
      if (!parsed || !Array.isArray(parsed.faces)) {
        throw new Error('face detection reply was unreadable')
      }
      return parsed.faces.filter(isUsableBox)
    }
    const boxes = attempts
      ? await ask({ timeout, maxRetries: attempts, reasoning: BRIEF_REASONING })
      : await ask({ timeout, maxRetries: 1 }).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : ''
        if (/unreadable/.test(message)) throw error
        // Out of time or out of room: think less. Anything else (a 429, a network error): the same question again.
        const overlong = /timed out|finish_reason=length/i.test(message)
        return ask({ timeout, maxRetries: RETRY_ATTEMPTS, ...(overlong ? { reasoning: BRIEF_REASONING } : {}) })
      })
    writeRenderPrep('face_boxes', key, DETECTION_CACHE_VERSION, { faces: boxes })
    detectedBoxes.set(key, boxes)
    return boxes
  })()

  if (options.ownAttempt) {
    // Concurrent retries of the same bytes share one own attempt.
    let own = ownAttempts.get(key)
    if (!own) {
      own = scan(options.ownAttempt.timeoutMs, 1)
      ownAttempts.set(key, own)
      const settledOwn = own
      settledOwn.then(() => ownAttempts.delete(key), () => ownAttempts.delete(key))
    }
    return cached ? firstAnswer([cached, own]) : own
  }
  const pending = scan(DETECTION_TIMEOUT_MS)
  // Cache the PROMISE so concurrent slides share one call, but do not cache a failure — a transient
  // vision outage must not disable masking for the rest of the process.
  detectionCache.set(key, pending)
  pending.catch(() => detectionCache.delete(key))
  return pending
}

/** The first of `pending` to resolve; rejects only when every one has (with the last error). */
function firstAnswer<T>(pending: Array<Promise<T>>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let failed = 0
    for (const promise of pending) {
      promise.then(resolve, (error: unknown) => {
        failed += 1
        if (failed === pending.length) reject(error)
      })
    }
  })
}

/**
 * Re-encode the masked result, and do NOT default to PNG.
 *
 * Measured on the ENG-422 reference: a 549 KB source JPEG came back as a 4,319 KB PNG — 7.9x, and
 * 5.7 MB once base64'd, over the ~4.5 MB a provider will accept. A mosaiced photograph has nothing
 * lossless left worth preserving, so the only reason to emit PNG is transparency.
 */
async function encodeMasked(
  pipeline: sharp.Sharp,
  hasAlpha: boolean,
): Promise<{ bytes: Buffer; mimeType: string }> {
  return hasAlpha
    ? { bytes: await pipeline.png().toBuffer(), mimeType: 'image/png' }
    : { bytes: await pipeline.jpeg({ quality: 88, mozjpeg: true }).toBuffer(), mimeType: 'image/jpeg' }
}

export async function mosaicFaces(
  bytes: Buffer,
  boxes: ReferenceFaceBox[],
  mimeType = 'image/png',
): Promise<{ bytes: Buffer; mimeType: string }> {
  if (boxes.length === 0) return { bytes, mimeType }
  const meta = await sharp(bytes).metadata()
  const imageWidth = meta.width ?? 0
  const imageHeight = meta.height ?? 0
  if (imageWidth < 2 || imageHeight < 2) return { bytes, mimeType }

  const composites: sharp.OverlayOptions[] = []
  for (const box of boxes) {
    const padX = box.width * BOX_PADDING
    const padY = box.height * BOX_PADDING
    const left = Math.max(0, Math.round((box.x - padX) * imageWidth))
    const top = Math.max(0, Math.round((box.y - padY) * imageHeight))
    const width = Math.min(imageWidth - left, Math.round((box.width + padX * 2) * imageWidth))
    const height = Math.min(imageHeight - top, Math.round((box.height + padY * 2) * imageHeight))
    if (width < 2 || height < 2) continue

    // Average down to a handful of cells, then blow those cells back up with no interpolation.
    //
    // TWO pipelines, not two chained `.resize()` calls: sharp REPLACES a pipeline's resize options
    // when resize is called again, so chaining silently drops the downscale and returns the region
    // at its original detail. That failure is invisible — the reference still gets composited and
    // the trace still reports `faces_masked`, while an untouched face goes to the model.
    const cells = await sharp(bytes)
      .extract({ left, top, width, height })
      .resize(MOSAIC_BLOCKS, MOSAIC_BLOCKS, { fit: 'fill' })
      .png()
      .toBuffer()
    // `nearest` on the way back up, or sharp interpolates the cells into a blur.
    const region = await sharp(cells)
      .resize(width, height, { fit: 'fill', kernel: 'nearest' })
      .png()
      .toBuffer()
    composites.push({ input: region, left, top })
  }
  if (composites.length === 0) return { bytes, mimeType }
  return encodeMasked(sharp(bytes).composite(composites), Boolean(meta.hasAlpha))
}

/**
 * Detect and mosaic every face in one reference.
 *
 * FAILS OPEN, and says so. When vision cannot answer, the reference is passed through unmasked with
 * `detectionFailed` set rather than being dropped. Dropping would take every image generation down
 * with an OpenRouter hiccup, and the pass-through is no worse than the behaviour this replaces —
 * which never masked anything. The flag exists so "we did not check" is never mistaken for "there
 * was no face"; it is recorded on the reference trace, not inferred from a zero count.
 */
export async function maskReferenceFaces(
  bytes: Buffer,
  mimeType: string,
  /** ENG-1141 — the run and workspace the face scan is spent on. */
  attribution?: CostAttribution,
  /** ENG-2244 — see `detectReferenceFaces`. */
  options: { ownAttempt?: { timeoutMs: number } } = {},
): Promise<MaskedReference> {
  let boxes: ReferenceFaceBox[]
  try {
    boxes = await detectReferenceFaces(bytes, mimeType, attribution, options)
  } catch {
    return { bytes, mimeType, facesDetected: 0, facesMasked: 0, detectionFailed: true }
  }
  if (boxes.length === 0) return { bytes, mimeType, facesDetected: 0, facesMasked: 0 }

  try {
    const masked = await mosaicFaces(bytes, boxes, mimeType)
    const changed = masked.bytes !== bytes
    return {
      bytes: masked.bytes,
      mimeType: masked.mimeType,
      facesDetected: boxes.length,
      facesMasked: changed ? boxes.length : 0,
    }
  } catch {
    return { bytes, mimeType, facesDetected: boxes.length, facesMasked: 0, detectionFailed: true }
  }
}
