/**
 * THE entry point for every AUTO-generated graphic (2026-07-26, operator-directed).
 *
 * ── The ladder ──
 * GPT Image 2 → Nano Banana Pro → Seedream. GPT Image 2 is the primary because it renders LETTERING
 * far better than Seedream, which is what the style-reference work needs; the other two exist so an
 * OpenRouter or provider outage does not stop the newsroom.
 *
 * The pipeline is the whole scope. `/dashboard/ai-images` is UNCHANGED: it is a manual power tool
 * where a human deliberately picks a model, and Seedream 5.0 Pro's ten-reference support has no
 * equivalent here (GPT Image 2 takes four, at 4.5MB each).
 *
 * ── Why one entry point and not three call-site swaps ──
 * A fallback that lives at each call site is a fallback that drifts. More importantly, the model that
 * ACTUALLY produced an image has to be recorded — a silent fall to a different provider is how an
 * unexplainable image reaches a client. Every result carries {@link GraphicImageResult.model}, and it
 * is the model that succeeded, never the one we tried first.
 *
 * ── A moderation refusal is NOT an outage ──
 * If a provider declines on content-safety grounds, the ladder STOPS. Retrying the same prompt
 * against a different vendor until one agrees is provider-shopping: it turns a policy decision into
 * a latency problem and produces exactly the image the first provider refused. Only transport and
 * availability failures fall through.
 *
 * ── Convention ──
 * The first two rungs go through OpenRouter, per this repo's "all AI via OpenRouter" rule. Seedream
 * does NOT — it is a direct BytePlus/Ark call with its own key, which predates that rule. Demoting it
 * to last resort shrinks direct-provider surface rather than growing it.
 */

import sharp from 'sharp'
import { safeFetch } from '@/lib/net/safe-fetch'
import { callOpenRouterImageGen, GPT_IMAGE_2_OPENROUTER_MODEL, NANO_BANANA_PRO_MODEL } from './openrouter'
import { generateSingleImage } from './seedream'

/** Which model actually produced the bytes. Recorded on the output, never assumed. */
export type GraphicModel = 'gpt-image-2' | 'nano-banana-pro' | 'seedream'

export interface GraphicImageResult {
  bytes: Buffer
  contentType: string
  /** The model that SUCCEEDED. */
  model: GraphicModel
  /** Models that failed before it, with their reasons — so a fallback is explainable after the fact. */
  fellBackFrom: Array<{ model: GraphicModel; error: string }>
}

export interface GenerateGraphicImageOptions {
  prompt: string
  /**
   * Aspect ratio for the OpenRouter rungs ('1:1', '9:16', '16:9', '4:3'…). Seedream takes an exact
   * pixel string instead, which is why {@link seedreamSize} is separate rather than derived — the two
   * providers genuinely disagree about what a size is, and guessing a conversion loses the caller's
   * intent.
   */
  aspectRatio?: string
  /** Exact size string for the Seedream rung — '2K', or `${w}x${h}`. */
  seedreamSize?: string
  /** Public URLs of style/brand references. Fetched and inlined for the OpenRouter rungs. */
  referenceImageUrls?: string[]
  /** GPT Image 2 quality knob. Defaults to 'medium' — see {@link DEFAULT_QUALITY}. */
  quality?: 'low' | 'medium' | 'high'
  /**
   * Total wall-clock the WHOLE ladder may spend, shared across its rungs.
   *
   * Not decoration. Measured 2026-07-26: GPT Image 2's own default budget is 270s with two retries,
   * which is larger than the 210s the infographic path allows for a render and larger than what is
   * left of a 300s chat turn after research. Both graphics tests returned an image and were then
   * killed mid-upload, stranding their runs in `generating`. Each rung now gets what remains rather
   * than its own full budget, so the ladder cannot outlive its caller.
   */
  budgetMs?: number
}

/**
 * Quality for pipeline graphics. `high` is GPT Image 2's slow mode and it is what timed out twice on
 * 2026-07-26; `medium` is the difference between fitting inside a chat turn and not. The studio,
 * where a human is watching a single image, keeps its own explicit choice.
 */
const DEFAULT_QUALITY = 'medium' as const

/** Total ladder budget when the caller does not set one. Sized to fit inside a 300s route with
 *  research already spent, not to give each provider its most generous timeout. */
const DEFAULT_BUDGET_MS = 150_000

/** Floor below which a rung is not worth starting — better to fall through than to start and be cut. */
const MIN_RUNG_MS = 20_000

/** Per-reference byte ceiling. GPT Image 2 rejects references above ~4.5MB; downscale rather than drop. */
const MAX_REFERENCE_BYTES = 4_000_000

/** Hard cap on how many references we will fetch. Four is GPT Image 2's practical limit. */
const MAX_REFERENCES = 4

/** Bound on a single reference fetch — these are our own storage URLs, but nothing is unbounded. */
const REFERENCE_FETCH_TIMEOUT_MS = 15_000

/**
 * Signals that a provider REFUSED on content grounds rather than failing to answer. Matched loosely
 * on purpose: a false positive stops the ladder (safe — the operator gets a clear refusal), while a
 * false negative would shop the prompt to the next vendor (not safe).
 */
function isModerationRefusal(message: string): boolean {
  return /moderation|content[_ -]?polic|safety|violat|blocked by|refus|not allowed|inappropriate|sensitive/i.test(
    message,
  )
}

/**
 * Fetch reference images and inline them as base64, downscaling anything over the per-reference cap.
 *
 * Never throws: a reference that cannot be fetched is DROPPED with a warning rather than failing the
 * render. A missing style reference produces a less on-brand image; a thrown error produces none.
 */
async function inlineReferences(
  urls: string[],
): Promise<Array<{ base64: string; mimeType: string }>> {
  const out: Array<{ base64: string; mimeType: string }> = []
  for (const url of urls.slice(0, MAX_REFERENCES)) {
    try {
      const res = await safeFetch(url, { signal: AbortSignal.timeout(REFERENCE_FETCH_TIMEOUT_MS) })
      if (!res.ok) continue
      let buf = Buffer.from(await res.arrayBuffer())
      let mimeType = (res.headers.get('content-type') || 'image/png').split(';')[0].trim()
      if (buf.length > MAX_REFERENCE_BYTES) {
        // Re-encode rather than refuse. A reference is a style cue, not evidence — losing resolution
        // costs nothing that matters, and dropping it silently costs the operator their look.
        // `Buffer.from` re-wraps sharp's `Buffer<ArrayBufferLike>` as `Buffer<ArrayBuffer>`; the two
        // are structurally identical at runtime and only the declared backing store differs.
        buf = Buffer.from(
          await sharp(buf).resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }).png().toBuffer(),
        )
        mimeType = 'image/png'
      }
      out.push({ base64: buf.toString('base64'), mimeType })
    } catch {
      /* unreachable reference — drop it, keep the render */
    }
  }
  return out
}

/** One rung. Returns bytes or throws; the ladder decides what a throw means. */
type Rung = { model: GraphicModel; run: () => Promise<{ bytes: Buffer; contentType: string }> }

/**
 * Bound a rung by the ladder's remaining budget.
 *
 * Mirrors `withDeadline` in `src/lib/content/infographic-image.ts`. The losing promise is abandoned
 * rather than cancelled — for a provider call with no signal parameter that is the only lever the
 * caller has, and it is the one that matters: the deadline the CALLER is judged against.
 */
function withDeadline<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      const t = setTimeout(() => reject(new Error(`${label} exceeded the image budget`)), ms)
      if (typeof t.unref === 'function') t.unref()
    }),
  ])
}

export async function generateGraphicImage(
  opts: GenerateGraphicImageOptions,
): Promise<GraphicImageResult> {
  const aspectRatio = opts.aspectRatio ?? '1:1'
  const seedreamSize = opts.seedreamSize ?? '2K'
  const refUrls = opts.referenceImageUrls ?? []
  const startedAt = Date.now()
  const budgetMs = opts.budgetMs ?? DEFAULT_BUDGET_MS
  /** What is left of the ladder's total budget, right now. */
  const remainingMs = () => budgetMs - (Date.now() - startedAt)

  // Fetched ONCE and shared by both OpenRouter rungs — a fallback must not re-pay for the same bytes,
  // and it must see the same references the primary saw.
  let inlined: Array<{ base64: string; mimeType: string }> | undefined
  const references = async () => {
    if (inlined === undefined) inlined = refUrls.length ? await inlineReferences(refUrls) : []
    return inlined.length ? inlined : undefined
  }

  const ladder: Rung[] = [
    {
      model: 'gpt-image-2',
      run: async () => {
        const { base64Data, mimeType } = await callOpenRouterImageGen(opts.prompt, {
          model: GPT_IMAGE_2_OPENROUTER_MODEL,
          aspectRatio,
          quality: opts.quality ?? DEFAULT_QUALITY,
          referenceImageBase64s: await references(),
          // The PRIMARY rung may spend most of the budget, but never all of it — leaving nothing for
          // the fallbacks would make the ladder decorative.
          timeoutMs: Math.floor(remainingMs() * 0.7),
          maxRetries: 1,
        })
        return { bytes: Buffer.from(base64Data, 'base64'), contentType: mimeType }
      },
    },
    {
      model: 'nano-banana-pro',
      run: async () => {
        const { base64Data, mimeType } = await callOpenRouterImageGen(opts.prompt, {
          model: NANO_BANANA_PRO_MODEL,
          aspectRatio,
          referenceImageBase64s: await references(),
          timeoutMs: Math.floor(remainingMs() * 0.7),
          maxRetries: 1,
        })
        return { bytes: Buffer.from(base64Data, 'base64'), contentType: mimeType }
      },
    },
    {
      model: 'seedream',
      run: async () => {
        // Seedream takes reference URLs directly and answers with a temp URL, so this rung keeps the
        // download the other two do not need.
        //
        // `generateSingleImage` exposes NO timeout parameter and retries internally (90s x up to 4
        // attempts plus backoff), so the two rungs above bound themselves with `timeoutMs` and this
        // one could not — it ran to its own ~370s worst case, past callers with a 120s `maxDuration`
        // and past the ladder's own documented budget. Racing the whole rung is what the ladder can
        // actually enforce: the abandoned request still finishes upstream, but the CALLER stops
        // waiting on it and gets a typed failure while it still has time to answer.
        return withDeadline(
          (async () => {
            const { tempUrl } = await generateSingleImage(
              opts.prompt,
              seedreamSize,
              false,
              undefined,
              refUrls.length ? refUrls : undefined,
            )
            // The download is part of the same budget — a 30s constant could outlive what is left.
            const res = await safeFetch(tempUrl, {
              signal: AbortSignal.timeout(Math.max(5_000, Math.min(30_000, remainingMs()))),
            })
            if (!res.ok) throw new Error(`seedream image download failed: ${res.status}`)
            return { bytes: Buffer.from(await res.arrayBuffer()), contentType: 'image/png' }
          })(),
          Math.max(1_000, remainingMs()),
          'seedream',
        )
      },
    },
  ]

  const fellBackFrom: Array<{ model: GraphicModel; error: string }> = []

  for (const rung of ladder) {
    // Do not START a rung that cannot finish. A rung begun with seconds left burns them and then
    // fails anyway — which is precisely how the measured runs ended up with an image in hand and no
    // time left to store it.
    if (remainingMs() < MIN_RUNG_MS) {
      fellBackFrom.push({ model: rung.model, error: 'skipped: out of time budget' })
      continue
    }
    try {
      const { bytes, contentType } = await rung.run()
      if (fellBackFrom.length > 0) {
        console.warn('[graphic-image] fell back', { produced: rung.model, after: fellBackFrom })
      }
      return { bytes, contentType, model: rung.model, fellBackFrom }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (isModerationRefusal(message)) {
        // A verdict, not an outage. Stop — see the module note on provider-shopping.
        throw new GraphicModerationError(rung.model, message)
      }
      fellBackFrom.push({ model: rung.model, error: message })
    }
  }

  // Every rung failed for availability reasons. ONE error naming all three, so the operator is not
  // shown a stack of three unrelated provider messages.
  throw new Error(
    `Image generation failed on every provider: ${fellBackFrom
      .map((f) => `${f.model} (${f.error})`)
      .join('; ')}`,
  )
}

/** A provider declined on content grounds. Distinguishable so callers can say so specifically. */
export class GraphicModerationError extends Error {
  constructor(
    public readonly model: GraphicModel,
    message: string,
  ) {
    super(message)
    this.name = 'GraphicModerationError'
  }
}
