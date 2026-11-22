/**
 * THE entry point for every AUTO-generated graphic (2026-07-26, operator-directed).
 *
 * ── The ladder ──
 * GPT Image 2.5 Flare → Nano Banana Pro → Seedream (`AUTO_GRAPHIC_LADDER`). The GPT model is the
 * primary because it renders LETTERING far better than Seedream, which is what the style-reference work needs; the other two exist so an
 * OpenRouter or provider outage does not stop the newsroom.
 *
 * The pipeline is the whole scope. `/dashboard/ai-images` is UNCHANGED: it is a manual power tool
 * where a human deliberately picks a model, and Seedream 5.0 Pro's ten-reference support has no
 * equivalent here (GPT Image takes four, at 4.5MB each).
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
 * One written exception, for EDITS only (ENG-2027, Andre 11 Nov 2026): a slide or picture edit
 * Seedream refuses on content grounds goes on to `image-edit-fallback.ts`. This ladder is unchanged.
 *
 * ── Provider split, and the convention it amends ──
 * This repo's rule is "all AI via OpenRouter". Image generation now carries TWO written exceptions,
 * approved 2026-08-26 and recorded in CLAUDE.md — do not widen this list
 * without amending those too:
 *   - GPT Image (2.5 Flare, the shared default; 2.5 Sunburst) → OpenRouter (the rule).
 *   - Nano Banana Pro → Google's Gemini API DIRECTLY, on the existing GEMINI_API_KEY, so a provider
 *     error arrives as Google wrote it instead of reshaped by a gateway (`gemini-image.ts`).
 *   - Seedream → a direct BytePlus/Ark call with its own key, which predates the rule. It stays the
 *     last availability fallback.
 */

import sharp from 'sharp'
import { safeFetch } from '@/lib/net/safe-fetch'
import { fetchStoredPicture } from '@/lib/storage/stored-picture-fetch'
import {
  callOpenRouterImageGen,
  GPT_IMAGE_25_FLARE_OPENROUTER_MODEL,
  GPT_IMAGE_25_SUNBURST_OPENROUTER_MODEL,
  type OpenRouterGptImageModel,
} from './openrouter'
import { callGeminiImageGen } from './gemini-image'
import { generateSingleImage } from './seedream'
import { SEEDREAM_PRO_MAX_REFERENCE_IMAGES, SEEDREAM_PRO_MODEL } from './ai-image-models'
import { maskReferenceFaces } from './mask-reference-faces'
import { withDeadline } from './with-deadline'
import type { CostAttribution } from './usage-meter'
// The refusal matcher lives with the failure classes (ENG-825) so the Seedream client's meter and
// this ladder call a failure the same thing; the matcher itself is unchanged.
import { isModerationRefusal } from './image-failure-class'
import { describeStyleReference } from './describe-style-reference'
import { createReferenceLoadCache, referenceLoadCacheable, referenceLoadKey, type ReferenceLoad, type ReferenceLoadCache } from './reference-load-cache'
import { withLadderReport, type GraphicLadderReport, type GraphicLadderTimings, type ReferencesReduced } from './graphic-ladder-report'
import type { CarouselAiImageModel } from '@/lib/content/carousel-ai-models'
import {
  AUTO_GRAPHIC_LADDER,
  GRAPHIC_MODEL_SELECTED_CEILING_MS,
  MAX_REFERENCE_BYTES,
  MAX_REFERENCES,
  FALLBACK_RUNG_RESERVE_MS,
  MIN_LADDER_RUNG_MS,
  namedFallbackReserveMs,
  type GraphicModel,
} from './graphic-ladder-limits'

/** Which model actually produced the bytes. Recorded on the output, never assumed. */
export type { GraphicModel } from './graphic-ladder-limits'
// ENG-2244 — the render's reference cache and the ladder's report live in their own light modules.
export { createReferenceLoadCache, REFERENCE_LOAD_CACHE_MAX_BYTES, REFERENCE_LOAD_CACHE_MAX_ENTRIES, referenceLoadCacheable, type ReferenceLoad, type ReferenceLoadCache } from './reference-load-cache'
export { graphicLadderReportOf, type GraphicLadderReport, type GraphicLadderTimings, type ReferencesReduced } from './graphic-ladder-report'

const GPT_GRAPHIC_MODELS: Array<{ model: Extract<GraphicModel, `gpt-image-${string}`>; providerModel: OpenRouterGptImageModel }> = [
  { model: 'gpt-image-2.5-flare', providerModel: GPT_IMAGE_25_FLARE_OPENROUTER_MODEL },
  { model: 'gpt-image-2.5-sunburst', providerModel: GPT_IMAGE_25_SUNBURST_OPENROUTER_MODEL },
]

export interface GraphicImageResult {
  bytes: Buffer
  contentType: string
  /** The model that SUCCEEDED. */
  model: GraphicModel
  /** Models that failed before it, with their reasons — so a fallback is explainable after the fact. */
  fellBackFrom: Array<{ model: GraphicModel; error: string }>
  /** Sanitized reference carriage — no signed URLs or base64 leave this boundary. */
  referenceTrace: Array<{
    index: number
    label?: string
    host?: string
    status: 'loaded' | 'dropped'
    /**
     * `reference_deadline` (ENG-2060): still being prepared when the slide had to start painting, so it
     * was painted without this one (see `references` in {@link generateGraphicImage}).
     * `reference_reduced` (ENG-2244): left out of the smaller set the slide was painted with when the
     * full set missed its share of the budget (`reducedReferences`).
     */
    reason?: 'fetch_failed' | 'unsupported_type' | 'reference_limit' | 'reference_deadline' | 'reference_reduced'
    /** ENG-422 face masking. Present only on the roles that are masked — see {@link startInliningReferences}. */
    facesDetected?: number
    facesMasked?: number
    /** Vision could not answer, so this reference was passed through UNCHECKED. Never inferred from
     *  a zero count: "we did not look" and "there was nobody there" must stay distinguishable. */
    faceScanFailed?: true
    /**
     * ENG-863 — this `content` reference was re-encoded to the caller's size before the model saw
     * it: the bytes fetched, the bytes sent, and the pixels sent. Absent when it travelled as fetched.
     */
    contentFit?: { fromBytes: number; toBytes: number; width: number; height: number }
    /** ENG-527 — this reference's style was described in words and carried in the prompt. */
    styleDescribed?: boolean
    /** ENG-1822 — the caller asked for this reference's words blurred: how many word boxes were. */
    textMasked?: number
    /** ENG-1822 — the text mask failed; the reference travelled with its words, as before. */
    textMaskFailed?: true
    /** ENG-1903 — how many pictures and marks of this reference were cleaned before it travelled. */
    referenceCleaned?: number
    /** The describer was asked and could not answer; the image travelled undescribed, as before. */
    styleDescriptionFailed?: true
    /** A shared (prewarmed) preparation this call joined was dropped; this entry is its own attempt. */
    retriedAfterSharedDrop?: true
  }>
  /**
   * ENG-806 — where the ladder's time went: each rung it reached, in order, with its wall time
   * (a rung's time includes waiting for the shared references), and how long fetching, describing
   * and face-masking the references took on its own. Timing only — nothing decides on it.
   */
  timings?: GraphicLadderTimings
  /** ENG-2244 — present only when the picture was painted from the smaller reference set. */
  referencesReduced?: ReferencesReduced
}

export interface GenerateGraphicImageOptions {
  /**
   * The prompt — or, ENG-616, a function of the rung's model. A caller whose prompt states the
   * canvas (the carousel: GPT paints 2:3 with rows trimmed, Nano and Seedream paint 4:5 exactly)
   * builds it per rung so a fallback on another vendor is told ITS margins, not the primary's.
   */
  prompt: string | ((model: GraphicModel) => string)
  /** `auto` uses the shared ladder. An explicit model is exclusive unless fallbackModels is supplied. */
  model?: CarouselAiImageModel
  /**
   * Ordered availability fallbacks for an explicit primary. Omitted keeps explicit selection exclusive.
   * Moderation refusals still stop immediately; only ordinary provider failures advance this list.
   */
  fallbackModels?: GraphicModel[]
  /**
   * Aspect ratio for the GPT/Gemini rungs ('1:1', '9:16', '16:9', '4:3'…). Seedream takes an exact
   * pixel string instead, which is why {@link seedreamSize} is separate rather than derived — the two
   * providers genuinely disagree about what a size is, and guessing a conversion loses the caller's
   * intent.
   */
  aspectRatio?: string
  /**
   * Exact size string for the Seedream rung — '2K', or `${w}x${h}`. ENG-853: Seedream 5.0 Lite
   * refuses a pixel size under 3,686,400 px, so ask for at least that and scale the result down.
   */
  seedreamSize?: string
  /** Public URLs of style/brand references. Fetched once and inlined for GPT and Gemini. */
  referenceImageUrls?: string[]
  /** Optional role labels aligned with referenceImageUrls (layout/style/content/logo). */
  referenceLabels?: string[]
  /**
   * ENG-527 — describe each STYLE/LAYOUT reference in words and carry that description in the prompt.
   *
   * Opt-in, because it costs one vision call per distinct reference and only the reference-led
   * carousel path has the problem it solves. Left off, behaviour is exactly as before.
   */
  describeStyleReferences?: boolean
  /**
   * Appended AFTER the style descriptions ({@link describeStyleReferences}), so it has the last word
   * over them. A described STYLE reference ends "take only the palette, typography, composition and
   * treatment above", and on a slide that must not look like its reference's photograph (staging,
   * 29 Sep: a painted "artwork" slide came out as a photoreal train interior after its description
   * named a photographic treatment) the caller needs to say so after it. Absent: the prompt is as before.
   */
  closingNote?: string
  /**
   * ENG-863 — hand every `content` reference (the story picture) to the model as a JPEG no longer
   * than this on its long edge. Opt-in: the painted carousel's slides measured the same look and no
   * slow tail this way. Absent, a content reference travels as fetched (capped only past
   * {@link MAX_REFERENCE_BYTES}), as before. Other roles are never touched by it.
   */
  contentReferenceMaxEdgePx?: number
  /**
   * ENG-1822 — the references at these positions (of `referenceImageUrls`) go to the model with their
   * words blurred by `mask`, after they are described and face-masked: the painter copies a STYLE
   * reference's own lines when they are in its pixels. A mask that fails leaves the reference as it was.
   */
  maskReferenceText?: {
    indexes: number[]
    /** `index` — the reference's position in `referenceImageUrls` (ENG-1903: one hook, several cleanings). */
    mask: (bytes: Buffer, mimeType: string, index: number) => Promise<{ bytes: Buffer; mimeType: string; masked: number; cleaned?: number }>
    /** Said last in the prompt, and only when some reference really had words blurred. */
    note?: string
    /**
     * ENG-1903 — said after the STYLE descriptions and BEFORE the closing note (the slide's own last
     * word), and only when some reference really was cleaned (`cleaned` > 0).
     */
    cleanedNote?: string
  }
  /**
   * ENG-808 — the render's references, already being prepared (`createReferencePrewarm`). A
   * reference found there is taken rather than fetched, described and face-scanned again; one not
   * found (or whose early preparation failed) is prepared here exactly as before.
   */
  referencePrewarm?: ReferencePrewarm
  /**
   * ENG-2244 — the render's loaded references (`createReferenceLoadCache`): a reference this render
   * already fetched, decoded and resized for the same target is taken from here instead of again.
   * Defaults to the prewarm's own cache; absent both, each call loads its own, as before.
   */
  referenceCache?: ReferenceLoadCache
  /**
   * ENG-2244 — the smaller set (positions in `referenceImageUrls`) to retry with when the full set is
   * not ready by the time only one real attempt is left on the LAST rung, and the ENG-2060 cut cannot
   * paint either. The retry prepares only these, without style descriptions (each is still fetched,
   * face-masked and run through `maskReferenceText`); the rest are left out (`reference_reduced`) and
   * the prompt is told which. Absent: no retry, as before.
   */
  reducedReferences?: { indexes: number[] }
  /**
   * ENG-2244 staging test only (`slowReferencesForcedForTests`): the FULL reference set starts this
   * long late, so the reduced retry and the timing records can be seen on a real render. Never set
   * on production.
   */
  fullReferencesDelayMs?: number
  /**
   * ENG-825 — the JOB this picture is for, written as `tag` on every `ai_call_usage` row its rungs
   * record (the GPT and Seedream rungs meter themselves). Recording only.
   */
  usageTag?: string
  /** ENG-1141 — the run / workspace / user this picture is for, on every rung's cost row. */
  attribution?: CostAttribution
  /**
   * ENG-1638 — where the reference work (face scan, style description) reports its cost. Defaults
   * to `attribution`. A caller that needs one figure per paint keeps the two apart.
   */
  referenceAttribution?: CostAttribution
  /** GPT Image 2 quality knob. Defaults to 'medium' — see {@link DEFAULT_QUALITY}. */
  quality?: 'low' | 'medium' | 'high'
  /** GPT Image 2 resolution tier. Defaults to 2K; latency-sensitive callers may request 1K. */
  resolution?: '512' | '1K' | '2K' | '4K'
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
  /**
   * ENG-860 — the caller no longer wants this picture (the carousel's other paint of the same slide
   * won). The GPT and Nano requests in flight are aborted, no later rung starts, and the abort is
   * thrown as it is — never read as an availability failure, so it can never walk the ladder to
   * another model. Seedream's client takes no signal; its rung is only raced, as before.
   */
  signal?: AbortSignal
  /**
   * ENG-860 — told when a rung's provider request is about to go out (its prompt and references
   * are ready), with the rung's model. Timing only: the carousel starts its slow-slide clock here.
   */
  onProviderCall?: (model: GraphicModel) => void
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

/** Keep an AUTO-ladder attempt bounded so one slow provider cannot consume the whole ladder. Applies
 *  to the GPT and Nano rungs alike — Nano is no longer an OpenRouter call, but it is still a rung
 *  that must leave Seedream something to run in. A separate decision from what a named fallback
 *  is reserved (`FALLBACK_RUNG_RESERVE_MS`, `graphic-ladder-limits.ts`): the two are the same
 *  number today, and raising one must not silently retune the other. */
const MAX_FALLBACK_RUNG_MS = 45_000

// Hard cap on how many references we will fetch (lives with the ladder's limits, so a render can read
// it without importing this module's image stack — ENG-1877).
export { MAX_REFERENCES }

/** Bound on a single reference fetch — these are our own storage URLs, but nothing is unbounded. */
const REFERENCE_FETCH_TIMEOUT_MS = 15_000
/**
 * A call that joined a shared preparation which was dropped waits this long before its own attempt:
 * a failure seen right after an upload can be a short window, and an attempt made at once can land
 * in it too (on 29 Sep the one slide that loaded the anchor was the one that fetched it later).
 */
const SHARED_DROP_RETRY_DELAY_MS = 1_500
/**
 * ENG-2244 — the reduced retry's own time, reserved BEFORE the last rung's one real attempt: the retry
 * starts this long before the cut point, so its preparation (its bytes are usually loaded already; its
 * face scan is one short attempt of its own) does not come out of the paint's window.
 */
export const REDUCED_RETRY_PREP_MS = 15_000
/** ENG-2244 — the retry's own face-scan attempt: short, one try, inside {@link REDUCED_RETRY_PREP_MS}. */
export const REDUCED_RETRY_SCAN_MS = 12_000
/** The mosaic and re-encode after a quick scan answered. */
const QUICK_SCAN_MASK_MARGIN_MS = 2_000

/**
 * Bring one reference under the provider byte ceiling, preserving its format where it can.
 *
 * Called on BOTH sides of face masking: before, so vision and the mosaic work on a sane image, and
 * after, because masking re-encodes and can push a reference back over the line.
 * `Buffer.from` re-wraps sharp's `Buffer<ArrayBufferLike>` as `Buffer<ArrayBuffer>`; the two are
 * structurally identical at runtime and only the declared backing store differs.
 */
async function capReferenceBytes(
  buf: Buffer,
  mimeType: string,
): Promise<{ buf: Buffer; mimeType: string }> {
  if (buf.length <= MAX_REFERENCE_BYTES) return { buf, mimeType }
  const resized = sharp(buf).resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
  // Keep PNG only where transparency needs it; JPEG is what actually gets a photograph under the cap.
  const hasAlpha = Boolean((await sharp(buf).metadata()).hasAlpha)
  return hasAlpha
    ? { buf: Buffer.from(await resized.png().toBuffer()), mimeType: 'image/png' }
    : { buf: Buffer.from(await resized.jpeg({ quality: 85, mozjpeg: true }).toBuffer()), mimeType: 'image/jpeg' }
}

type ReferenceTraceEntry = GraphicImageResult['referenceTrace'][number]

/**
 * ENG-863 — a story picture, as the model is handed it: at most `maxEdgePx` on its long edge, as a
 * JPEG. Measured 27 Sept (A/B, 12 painted slides, GPT Image 2): the same slides with the same look,
 * and none of the paints past 60 s that the full-size PNG gave a quarter of the time.
 *
 * A JPEG already inside the edge is sent as it is (re-encoding it only loses detail). A picture with
 * real transparency keeps PNG, resized, so it is not flattened onto black. `rotate()` bakes in a
 * camera photo's EXIF orientation, which re-encoding would otherwise strip. Never throws: a picture
 * sharp cannot read travels as fetched, exactly as before this existed.
 */
async function fitContentReference(
  buf: Buffer,
  mimeType: string,
  maxEdgePx: number,
): Promise<{ buf: Buffer; mimeType: string; fit?: NonNullable<ReferenceTraceEntry['contentFit']> }> {
  try {
    const meta = await sharp(buf).metadata()
    const width = meta.width ?? 0
    const height = meta.height ?? 0
    const orientationNeutral = !meta.orientation || meta.orientation === 1
    if (meta.format === 'jpeg' && Math.max(width, height) <= maxEdgePx && orientationNeutral) return { buf, mimeType }
    const transparent = Boolean(meta.hasAlpha) && !(await sharp(buf).stats()).isOpaque
    const resized = sharp(buf).rotate().resize(maxEdgePx, maxEdgePx, { fit: 'inside', withoutEnlargement: true })
    const { data, info } = transparent
      ? await resized.png().toBuffer({ resolveWithObject: true })
      : await resized.jpeg({ quality: 85, mozjpeg: true }).toBuffer({ resolveWithObject: true })
    return {
      buf: Buffer.from(data),
      mimeType: transparent ? 'image/png' : 'image/jpeg',
      fit: { fromBytes: buf.length, toBytes: data.length, width: info.width, height: info.height },
    }
  } catch {
    return { buf, mimeType }
  }
}

/** Fetch ONE reference and bring it to its target: a fitted story picture, under the byte cap. Throws on a fetch error. */
async function loadReference(
  url: string,
  label: string | undefined,
  host: string | undefined,
  contentMaxEdgePx?: number,
): Promise<ReferenceLoad> {
  // ENG-588 — a reference that is one of our own `A47` / `hero-images` pictures (a deck anchor, a
  // slide being cleaned, a story's hero) is read with the service client; anything else as before.
  const res = await fetchStoredPicture(url, { signal: AbortSignal.timeout(REFERENCE_FETCH_TIMEOUT_MS) }, safeFetch)
  if (!res.ok) {
    console.warn('[generate-graphic-image] reference fetch refused', { host, label, status: res.status })
    return { dropped: 'fetch_failed' }
  }
  // Annotated: sharp hands back `Buffer<ArrayBufferLike>` and the inferred type here would be
  // the narrower `Buffer<ArrayBuffer>`. Identical at runtime; only the declared store differs.
  let buf: Buffer = Buffer.from(await res.arrayBuffer())
  let mimeType = (res.headers.get('content-type') || 'image/png').split(';')[0].trim()
  if (!mimeType.startsWith('image/')) return { dropped: 'unsupported_type' }
  // ENG-863 — a story picture the caller wants smaller is fitted first; the byte cap below still
  // applies to whatever that produced (a transparent PNG can stay large).
  let contentFit: ReferenceTraceEntry['contentFit']
  if (label === 'content' && contentMaxEdgePx) {
    const fitted = await fitContentReference(buf, mimeType, contentMaxEdgePx)
    ;({ buf, mimeType } = fitted)
    contentFit = fitted.fit
  }
  // Re-encode rather than refuse. A reference is a style cue, not evidence — losing resolution
  // costs nothing that matters, and dropping it silently costs the operator their look.
  ;({ buf, mimeType } = await capReferenceBytes(buf, mimeType))
  return { loaded: { buf, mimeType, ...(contentFit ? { contentFit } : {}) } }
}

/**
 * Fetch, size, describe and face-mask ONE reference. Never throws: a reference that cannot be
 * prepared comes back as a dropped trace entry, and the ladder carries on without it.
 */
async function prepareReference(
  url: string,
  index: number,
  label: string | undefined,
  host: string | undefined,
  describeStyle: boolean,
  contentMaxEdgePx?: number,
  attribution?: CostAttribution,
  /** ENG-2244 — the render's loaded references: the fetch and resize are taken from here when present. */
  cache?: ReferenceLoadCache,
  /**
   * ENG-2244 — the reduced retry: the face scan makes a short attempt of its own (never only waits on
   * a shared scan stuck in its retries), and a style reference whose scan did not answer within this
   * is left out (`reference_deadline`), never painted unscanned.
   */
  quickScanMs?: number,
): Promise<{
  image?: { base64: string; mimeType: string }
  trace: ReferenceTraceEntry
  styleSummary?: string
}> {
  try {
    const load = () => loadReference(url, label, host, contentMaxEdgePx)
    const outcome = cache && referenceLoadCacheable(url)
      ? await cache.load(referenceLoadKey(url, label, contentMaxEdgePx), load)
      : await load()
    if (!('loaded' in outcome)) return { trace: { index, label, host, status: 'dropped', reason: outcome.dropped } }
    let { buf, mimeType } = outcome.loaded
    const contentFit = outcome.loaded.contentFit

    // ENG-422: destroy every human likeness in a STYLE/LAYOUT reference before the model sees it.
    //
    // `content` and `logo` are deliberately NOT masked. Content is the story's own subject and the
    // whole-slide prompt exists to preserve it; masking there would break the thing the caller is
    // asking for. An UNLABELLED reference is also left alone — AI Image Studio passes images an
    // operator chose by hand, and silently mosaicing those would be a defect, not a safeguard.
    //
    // Runs after the size normalization above so vision and the mosaic both work on the smaller
    // image. Masking is per-reference; a failure here degrades one reference, never the ladder.
    let faces: { facesDetected: number; facesMasked: number; faceScanFailed?: true } | undefined
    let styleDescription: { styleDescribed: boolean; styleDescriptionFailed?: true } | undefined
    let styleSummary: string | undefined
    if (label === 'style' || label === 'layout') {
      // ENG-527: describe the reference BEFORE masking, and only when the caller asked.
      //
      // Before, because the describer must see the reference as it is: the face is a SUBJECT to
      // exclude, and a describer shown the mosaic instead would report the mosaic as an image
      // treatment — teaching the model to draw the very artefact the operator complained about.
      //
      // The description and the mask solve two halves of one problem. The mask stops a likeness
      // reaching the model; the description stops the model treating the rest of the reference's
      // subject matter — landmarks, objects, scenery — as material for the slide.
      //
      // ENG-808 — the description and the face scan both read these same unmasked bytes and
      // neither needs the other's answer, so they run side by side rather than one after the
      // other (7–13 s and 3–9 s back to back at the head of a painted slide on prod). Same two
      // calls, same inputs, same outputs; only the waiting overlaps.
      const [described, scanned] = await Promise.all([
        describeStyle ? describeStyleReference(buf, mimeType, attribution) : Promise.resolve(undefined),
        quickScanMs
          ? withDeadline(maskReferenceFaces(buf, mimeType, attribution, { ownAttempt: { timeoutMs: quickScanMs } }), quickScanMs + QUICK_SCAN_MASK_MARGIN_MS, 'face scan').catch(() => null)
          : maskReferenceFaces(buf, mimeType, attribution),
      ])
      // ENG-2244 — a reduced retry's scan that did not answer: this reference is not painted unscanned.
      if (!scanned || (quickScanMs && scanned.detectionFailed)) {
        return { trace: { index, label, host, status: 'dropped', reason: 'reference_deadline', faceScanFailed: true } }
      }
      const masked = scanned
      if (described) {
        if (described.summary) styleSummary = described.summary
        styleDescription = {
          styleDescribed: Boolean(described.summary),
          ...(described.descriptionFailed ? { styleDescriptionFailed: true as const } : {}),
        }
      }
      // Re-wrap for the same reason the resize above does: sharp returns `Buffer<ArrayBufferLike>`
      // and `buf` is declared `Buffer<ArrayBuffer>`. Identical at runtime, different declared store.
      buf = Buffer.from(masked.bytes)
      mimeType = masked.mimeType
      faces = {
        facesDetected: masked.facesDetected,
        facesMasked: masked.facesMasked,
        ...(masked.detectionFailed ? { faceScanFailed: true as const } : {}),
      }
    }

    // Cap AGAIN after masking, not only before. Masking re-encodes, and a mosaiced 549 KB JPEG
    // measured 4.3 MB as PNG — past the provider ceiling that the pre-mask check just cleared.
    // One check either side is the only ordering where neither an oversized source nor an
    // inflated mask can reach a provider.
    if (faces && faces.facesMasked > 0) {
      ;({ buf, mimeType } = await capReferenceBytes(buf, mimeType))
    }

    return {
      image: { base64: buf.toString('base64'), mimeType },
      trace: { index, label, host, status: 'loaded', ...faces, ...styleDescription, ...(contentFit ? { contentFit } : {}) },
      ...(styleSummary ? { styleSummary } : {}),
    }
  } catch (error) {
    // Every step above lands here (the fetch, its timeout, resizing, describing, masking): the log
    // says which, since the trace only records that the reference was dropped.
    console.warn('[generate-graphic-image] reference dropped', { host, label, error: error instanceof Error ? error.message : String(error) })
    return { trace: { index, label, host, status: 'dropped', reason: 'fetch_failed' } }
  }
}

/** ENG-891 — exported so a caller can hand the ladder a reference it prepared itself (the photo window's pre-keyed STYLE). */
export type PreparedReference = Awaited<ReturnType<typeof prepareReference>>

/** The only thing a label changes about preparation: a style/layout reference is face-masked, and
 *  described when asked. Every other label (content, logo, none) is prepared the same way. */
const isStyleLike = (label: string | undefined) => label === 'style' || label === 'layout'
/** ENG-2060 — how often the last rung looks again at whether the ready references are enough. */
const REFERENCE_CUT_POLL_MS = 1_000

function prewarmKey(url: string, label: string | undefined, describeStyle: boolean): string {
  const role = isStyleLike(label) ? (describeStyle ? 'style+described' : 'style') : 'plain'
  return `${role} ${url}`
}

/** A preparation that fully worked. Anything less is not handed to a consumer that arrives later. */
function preparedCleanly(prepared: PreparedReference): boolean {
  return prepared.trace.status === 'loaded'
    && !prepared.trace.faceScanFailed
    && !prepared.trace.styleDescriptionFailed
}

/** ENG-2244 — a preparation that loaded with its face scan answered (a description may have failed). */
function preparedWithScan(prepared: PreparedReference): boolean {
  return prepared.trace.status === 'loaded' && !prepared.trace.faceScanFailed
}

/**
 * ENG-2244 — the reduced retry's preparation of one reference: a warm-up that already worked is taken
 * as it is; otherwise this call's own quick preparation starts beside it. The own attempt is taken
 * only when it fully worked, or once the warm-up has settled without working; a warm-up that works
 * first still wins. A reference only the prewarm can serve (a pre-keyed photo window) is never
 * fetched: the warm-up's answer is used as it is.
 */
async function quickPrepared(
  warmed: Promise<PreparedReference> | undefined,
  own: () => Promise<PreparedReference>,
  servedOnlyByPrewarm: boolean,
): Promise<PreparedReference> {
  if (warmed && servedOnlyByPrewarm) return warmed
  const worked = warmed?.then((prepared) => (preparedWithScan(prepared) ? prepared : undefined), () => undefined)
  if (worked) {
    const already = await Promise.race([worked, new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 0))])
    if (already) return already
  }
  const mine = own()
  if (!worked) return mine
  return new Promise((resolve) => {
    let warmSettled = false
    let mineAnswer: PreparedReference | undefined
    void worked.then((prepared) => {
      warmSettled = true
      if (prepared) resolve(prepared)
      else if (mineAnswer) resolve(mineAnswer)
    })
    void mine.then((prepared) => {
      mineAnswer = prepared
      if (preparedWithScan(prepared) || warmSettled) resolve(prepared)
    })
  })
}

/**
 * ENG-808 — references prepared AHEAD of the image call that needs them, for one render.
 *
 * Measured on prod (26 Sep, 12 decks): the carousel's brand/style references were prepared (fetch,
 * face scan, describe) only after its photo search had finished (~29 s), on the render's critical
 * path. Nothing in that preparation depends on the photos, so a render starts it here as soon as it
 * knows its references, and the image calls later take the work that is already running.
 *
 * What it must NOT change, and how:
 *  - Outputs. A taken preparation is `prepareReference` with the same URL, the same masking role
 *    and the same describe flag the consumer would have used; only the trace's index and label are
 *    the consumer's own. The describe and face-scan caches underneath are the same ones as before.
 *  - Failure semantics. Preparation never throws. A preparation that already FAILED (dropped, or its
 *    face scan or description failed) when a consumer arrives is not taken: the consumer prepares
 *    it itself, exactly as it did before this existed — so an early failure is invisible. One still
 *    running is joined, and a joined one that ends DROPPED is prepared once more by each consumer
 *    that joined it: every consumer that joined shares the one failure, and before this existed each
 *    had an attempt of its own. (Staging, 29 Sep: the deck anchor's one prewarm fetch, made right
 *    after its upload, failed, and four of five slides that joined it painted without the anchor.)
 *  - Budgets. A consumer waits on a taken preparation inside its ladder's own deadline, as it waited
 *    on its own; the prewarm itself spends no render budget and is never awaited by the render.
 */
export interface ReferencePrewarm {
  /** Start preparing these references now (deduplicated; returns immediately, never rejects). */
  warm(urls: string[], label: 'style' | 'layout', options: { describeStyle: boolean }): void
  /** The preparation to reuse for this reference, or undefined when the consumer must prepare it. */
  take(url: string, label: string | undefined, describeStyle: boolean): Promise<PreparedReference> | undefined
  /** Timing only: how many were warmed, when the first started and when the last one settled. */
  snapshot(): { references: number; startedAt: number | null; finishedAt: number | null }
  /**
   * ENG-2244 — this URL is served by the prewarm alone and never fetched (a pre-keyed photo window's
   * synthetic link): the reduced retry takes the prewarm's answer as it is.
   */
  servesOnly?(url: string): boolean
  /**
   * ENG-2244 — the render's loaded references, shared by the warm-up and every image call that is
   * handed this prewarm: a preparation the warm-up could not finish cleanly is prepared again from
   * the bytes already loaded, never fetched and resized again.
   */
  cache?: ReferenceLoadCache
}

export function createReferencePrewarm(options: { cache?: ReferenceLoadCache } = {}): ReferencePrewarm {
  const cache = options.cache ?? createReferenceLoadCache()
  const entries = new Map<string, { pending: Promise<PreparedReference>; settled?: PreparedReference }>()
  let warmed = 0
  let outstanding = 0
  let startedAt: number | null = null
  let finishedAt: number | null = null
  const host = (url: string) => {
    try { return new URL(url).hostname } catch { return undefined }
  }
  return {
    warm(urls, label, { describeStyle }) {
      for (const url of urls) {
        if (!url) continue
        const key = prewarmKey(url, label, describeStyle)
        if (entries.has(key)) continue
        startedAt ??= Date.now()
        finishedAt = null
        warmed += 1
        outstanding += 1
        const entry: { pending: Promise<PreparedReference>; settled?: PreparedReference } = {
          pending: prepareReference(url, 0, label, host(url), describeStyle, undefined, undefined, cache),
        }
        entries.set(key, entry)
        // `prepareReference` never rejects; `finally` keeps the count honest if that ever changed.
        entry.pending
          .then((prepared) => { entry.settled = prepared })
          .catch(() => {})
          .finally(() => {
            outstanding -= 1
            if (outstanding === 0) finishedAt = Date.now()
          })
      }
    },
    take(url, label, describeStyle) {
      const key = prewarmKey(url, label, describeStyle)
      const entry = entries.get(key)
      if (!entry) return undefined
      if (entry.settled && !preparedCleanly(entry.settled)) {
        entries.delete(key)
        return undefined
      }
      return entry.pending
    },
    snapshot: () => ({ references: warmed, startedAt, finishedAt }),
    cache,
  }
}

type InlinedReferences = {
  images: Array<{ base64: string; mimeType: string }>
  trace: GraphicImageResult['referenceTrace']
  /** ENG-527 — assembled style prose, one entry per described reference. Empty unless asked for. */
  styleDescriptions: string[]
}

/**
 * Fetch reference images and inline them as base64, downscaling anything over the per-reference cap.
 *
 * Never throws: a reference that cannot be fetched is DROPPED with a warning rather than failing the
 * render. A missing style reference produces a less on-brand image; a thrown error produces none.
 *
 * ENG-808 — the references are prepared at the same time, not one after another: a content
 * picture's brand references were face-scanned back to back (3–22 s on prod, 26 Sep), on the
 * render's critical path. At most `MAX_REFERENCES` (4) are ever prepared, which bounds this
 * fan-out. The images, the trace and the style descriptions keep the references' own order — the
 * prompt names them by position — whatever order the preparations finish in.
 */
function startInliningReferences(
  urls: string[],
  labels: string[],
  describeStyle = false,
  prewarm?: ReferencePrewarm,
  contentMaxEdgePx?: number,
  /** ENG-1141 — the run and workspace the reference reads are spent on. */
  attribution?: CostAttribution,
  maskText?: GenerateGraphicImageOptions['maskReferenceText'],
  /** ENG-2244 — the render's loaded references. */
  cache?: ReferenceLoadCache,
  /**
   * ENG-2244 — prepare only these positions (the reduced retry); every other is left out as
   * `reference_reduced`. The positions, the prompt's numbering and the mask hook's indexes are kept.
   */
  only?: ReadonlySet<number>,
  /** ENG-2244 — the reduced retry's own short face scans (`prepareReference`'s `quickScanMs`). */
  quickScanMs?: number,
): {
  done: Promise<InlinedReferences>
  /**
   * ENG-2060 — the references ready right now, in the same shape: one still being prepared is
   * dropped (`reference_deadline`). The preparation goes on; `done` still settles with all of them.
   */
  readySoFar: () => InlinedReferences
} {
  const host = (url: string) => {
    try { return new URL(url).hostname } catch { return undefined }
  }
  const overLimit: GraphicImageResult['referenceTrace'] = urls.slice(MAX_REFERENCES).map((url, offset) => {
    const index = MAX_REFERENCES + offset
    return { index, label: labels[index], host: host(url), status: 'dropped' as const, reason: 'reference_limit' as const }
  })
  const kept = urls.slice(0, MAX_REFERENCES)
  const settled: Array<PreparedReference | undefined> = kept.map(() => undefined)
  const prepare = async (url: string, index: number): Promise<PreparedReference> => {
    // ENG-808 — the render may already be preparing this reference; its trace is re-stamped with
    // THIS call's position and label (a style-warmed reference can be this call's layout anchor).
    // ENG-863 — a story picture to be fitted is never taken warm: the warm-up prepares style
    // references only, and a warmed copy would not have been fitted.
    const fitsContent = labels[index] === 'content' && Boolean(contentMaxEdgePx)
    const warmed = fitsContent ? undefined : prewarm?.take(url, labels[index], describeStyle)
    const restamp = (prepared: PreparedReference): PreparedReference => ({ ...prepared, trace: { ...prepared.trace, index, label: labels[index] } })
    if (quickScanMs) {
      // ENG-2244 — the reduced retry never only waits on a warm-up that may be stuck on the same scan:
      // its own quick preparation runs beside it, and the first that fully worked is taken.
      return restamp(await quickPrepared(warmed, () => prepareReference(url, index, labels[index], host(url), describeStyle, contentMaxEdgePx, attribution, cache, quickScanMs), prewarm?.servesOnly?.(url) === true))
    }
    if (!warmed) return prepareReference(url, index, labels[index], host(url), describeStyle, contentMaxEdgePx, attribution, cache)
    const joined = await warmed
    if (joined.trace.status !== 'dropped') return restamp(joined)
    // A shared preparation that was dropped was never THIS call's own attempt: it makes one, a
    // moment later (still inside the rung's reference deadline) — ENG-2244: past the render's cache,
    // so the shared failure cannot be handed back to it.
    await new Promise((resolve) => setTimeout(resolve, SHARED_DROP_RETRY_DELAY_MS))
    const own = await prepareReference(url, index, labels[index], host(url), describeStyle, contentMaxEdgePx, attribution)
    return { ...own, trace: { ...own.trace, index, label: labels[index], retriedAfterSharedDrop: true as const } }
  }
  // ENG-1822 — words blurred last: the description and the face scan read the reference as it is.
  const masked = async (reference: PreparedReference, index: number): Promise<PreparedReference> => {
    if (!maskText?.indexes.length || !reference.image || !maskText.indexes.includes(index)) return reference
    try {
      const out = await maskText.mask(Buffer.from(reference.image.base64, 'base64'), reference.image.mimeType, index)
      const capped = await capReferenceBytes(Buffer.from(out.bytes), out.mimeType)
      return { ...reference, image: { base64: capped.buf.toString('base64'), mimeType: capped.mimeType }, trace: { ...reference.trace, textMasked: out.masked, ...(out.cleaned ? { referenceCleaned: out.cleaned } : {}) } }
    } catch {
      return { ...reference, trace: { ...reference.trace, textMaskFailed: true as const } }
    }
  }
  const assemble = (references: Array<PreparedReference | undefined>): InlinedReferences => {
    const images: Array<{ base64: string; mimeType: string }> = []
    const styleDescriptions: string[] = []
    const trace = [...overLimit]
    references.forEach((reference, index) => {
      if (!reference) {
        trace.push({ index, label: labels[index], host: host(kept[index]), status: 'dropped', reason: 'reference_deadline' })
        return
      }
      if (reference.image) images.push(reference.image)
      if (reference.styleSummary) styleDescriptions.push(reference.styleSummary)
      trace.push(reference.trace)
    })
    return { images, trace: trace.sort((a, b) => a.index - b.index), styleDescriptions }
  }
  // ENG-808 — the references are prepared at the same time, not one after another. The images, the
  // trace and the style descriptions keep the references' own order whatever order they finish in.
  const done = Promise.all(kept.map(async (url, index) => {
    if (only && !only.has(index)) {
      const left: PreparedReference = { trace: { index, label: labels[index], host: host(url), status: 'dropped', reason: 'reference_reduced' } }
      settled[index] = left
      return left
    }
    const reference = await masked(await prepare(url, index), index)
    settled[index] = reference
    return reference
  })).then(assemble)
  return { done, readySoFar: () => assemble(settled) }
}

/**
 * ENG-2060 — the prompt numbers its references in the order they were handed over; when a slow one is
 * left out (`reference_deadline`, or ENG-2244's `reference_reduced`), every image after it moves up one. This says which of the prompt's
 * references the attached images are, in order. Null when none was left out. PURE.
 */
export function attachedReferencesNote(trace: GraphicImageResult['referenceTrace']): string | null {
  const inOrder = [...trace].sort((a, b) => a.index - b.index)
  const missing = inOrder.filter((entry) => entry.reason === 'reference_deadline' || entry.reason === 'reference_reduced')
  if (missing.length === 0) return null
  const attached = inOrder.filter((entry) => entry.status === 'loaded')
  const name = (entry: (typeof trace)[number]) => `Reference ${entry.index + 1}${entry.label ? ` (${entry.label})` : ''}`
  return [
    `ATTACHED REFERENCES: ${missing.map(name).join(', ')} could not be attached; ignore what this prompt says about ${missing.length === 1 ? 'it' : 'them'}.`,
    `The images attached are, in order: ${attached.map((entry, position) => `image ${position + 1} is ${name(entry)}`).join('; ')}.`,
  ].join(' ')
}

/** One rung. Returns bytes or throws; the ladder decides what a throw means. */
type Rung = { model: GraphicModel; run: () => Promise<{ bytes: Buffer; contentType: string }> }

// A rung is bounded by `withDeadline` (`./with-deadline.ts`, shared with the infographic path).
// The losing promise is abandoned rather than cancelled — for a provider call with no signal
// parameter that is the only lever the caller has, and it is the one that matters: the deadline
// the CALLER is judged against.

export async function generateGraphicImage(
  opts: GenerateGraphicImageOptions,
): Promise<GraphicImageResult> {
  const aspectRatio = opts.aspectRatio ?? '1:1'
  const seedreamSize = opts.seedreamSize ?? '2K'
  const requestedModel = opts.model ?? 'auto'
  const configuredModels: GraphicModel[] = requestedModel === 'auto'
    ? [...AUTO_GRAPHIC_LADDER]
    : Array.from(new Set<GraphicModel>([requestedModel, ...(opts.fallbackModels ?? [])]))
  const referenceLimit = configuredModels.includes('seedream-pro')
    ? SEEDREAM_PRO_MAX_REFERENCE_IMAGES
    : MAX_REFERENCES
  const refUrls = (opts.referenceImageUrls ?? []).slice(0, referenceLimit)
  const referenceLabels = opts.referenceLabels ?? []
  // A rung's base prompt is built right before that rung, OUTSIDE its try: a caller's prompt
  // builder that throws surfaces as the caller's own error — never recorded against a provider,
  // never read as a refusal — as a string prompt always did. Built lazily so rungs that never run
  // (the common case) never serialise a manifest for nothing.
  const basePrompts = new Map<GraphicModel, string>()
  const buildBasePrompt = (model: GraphicModel) => {
    if (!basePrompts.has(model)) basePrompts.set(model, typeof opts.prompt === 'function' ? opts.prompt(model) : opts.prompt)
  }
  const startedAt = Date.now()
  const budgetMs = opts.budgetMs ?? DEFAULT_BUDGET_MS
  /** What is left of the ladder's total budget, right now. */
  const remainingMs = () => budgetMs - (Date.now() - startedAt)
  /**
   * What each later rung is reserved out of this one's window. On the shared `auto` ladder, the
   * start floor. When the caller NAMED its fallbacks: whatever room its budget leaves ABOVE the
   * primary's ceiling, per later rung, clamped between the floor and one real attempt — so a
   * budget of `ceiling + 45 s` keeps the primary whole and gives the fallback a real window, and
   * a budget below the ceiling (the layered carousel's 150 s) keeps the primary's window as it
   * was and reaches the fallback only on a fast failure. No caller has to know the arithmetic.
   */
  const reservePerLaterRungMs = requestedModel !== 'auto'
    ? namedFallbackReserveMs({ budgetMs, primary: requestedModel, fallbacks: configuredModels.length - 1 })
    : MIN_LADDER_RUNG_MS
  /** A rung's window: its ceiling, or what is left after the reservations — whichever is smaller. */
  const rungBudget = (
    fallbacksAfterThisRung: number,
    maxRungMs = MAX_FALLBACK_RUNG_MS,
  ) => Math.max(
    1_000,
    Math.min(
      maxRungMs,
      remainingMs() - reservePerLaterRungMs * fallbacksAfterThisRung,
    ),
  )
  const fallbacksAfter = (model: GraphicModel) => Math.max(
    0,
    configuredModels.length - configuredModels.indexOf(model) - 1,
  )
  /**
   * ENG-616 — a rung's ceiling. The selected primary gets its own; a middle rung of a ladder is
   * bounded (`MAX_FALLBACK_RUNG_MS`) so one slow provider cannot eat what the rungs after it
   * need; the LAST rung has nothing after it to protect — on the `auto` ladder it takes whatever
   * remains, as it always did (the infographic path relies on Seedream's internal retry fitting
   * there); a named terminal fallback takes its model's own ceiling — a primary that failed in
   * three seconds leaves ~220 s, and the fallback should be able to use it.
   */
  const ceilingFor = (model: GraphicModel) => {
    if (fallbacksAfter(model) === 0) return requestedModel === 'auto' ? Number.MAX_SAFE_INTEGER : GRAPHIC_MODEL_SELECTED_CEILING_MS[model]
    return requestedModel === model ? GRAPHIC_MODEL_SELECTED_CEILING_MS[model] : MAX_FALLBACK_RUNG_MS
  }

  // Fetched ONCE and shared by every rung — a fallback must not re-pay for the same bytes, and it
  // must see the same references the primary saw. The PROMISE is memoised, not the value: two
  // concurrent callers (a rung resolving its prompt and its references together) share one fetch,
  // one describe pass and one face-mask pass instead of paying for each twice.
  let inlined: Array<{ base64: string; mimeType: string }> | undefined
  let inlining: Promise<void> | undefined
  let started: ReturnType<typeof startInliningReferences> | undefined
  let referencesStartedAt = 0
  /** ENG-2060 — the ladder painted with the references that were ready; the rest finish unused. */
  let referencesCut = false
  let referenceTrace: GraphicImageResult['referenceTrace'] = []
  let styleDescriptions: string[] = []
  let referencesMs: number | null = null
  const settle = (result: InlinedReferences) => {
    inlined = result.images
    referenceTrace = result.trace
    styleDescriptions = result.styleDescriptions
    referencesMs = Date.now() - referencesStartedAt
  }
  /** Whether the inlining finished within `ms`; rejects with its own error if it failed. */
  const settledWithin = (pending: Promise<void>, ms: number) => new Promise<boolean>((resolve, reject) => {
    const timer = setTimeout(() => resolve(false), ms)
    pending.then(() => { clearTimeout(timer); resolve(true) }, (error: unknown) => { clearTimeout(timer); reject(error) })
  })
  /**
   * ENG-2060 (production, 12 Nov) — paint with the references that are ready: every reference that is
   * not a style reference (the story picture, the brand mark), every LAYOUT reference (the slide's own
   * look), and at least one style reference (or none was asked for). One-rung carousel slides waited
   * the whole budget on a slow face scan or style description ("references exceeded the image budget")
   * and went to the html template. False, and nothing taken, when what is ready is not enough.
   */
  const takeReadyReferences = (): boolean => {
    const ready = started?.readySoFar()
    if (!ready) return false
    const loaded = (index: number) => ready.trace.some((entry) => entry.index === index && entry.status === 'loaded')
    const wanted = refUrls.map((_, index) => index).filter((index) => index < MAX_REFERENCES)
    const required = wanted.filter((index) => !isStyleLike(referenceLabels[index]) || referenceLabels[index] === 'layout')
    const styles = wanted.filter((index) => referenceLabels[index] === 'style')
    if (!required.every(loaded) || (styles.length > 0 && required.every((index) => referenceLabels[index] !== 'layout') && !styles.some(loaded))) return false
    referencesCut = true
    settle(ready)
    return true
  }
  /** ENG-2244 staging switch — the delayed full set's timer, and whether the ladder has answered. */
  let delayTimer: ReturnType<typeof setTimeout> | undefined
  let ladderSettled = false
  // ENG-2244 — the reduced retry: the caller's smaller set, prepared again without style descriptions.
  const referenceCache = opts.referenceCache ?? opts.referencePrewarm?.cache
  const referenceAttribution = opts.referenceAttribution ?? opts.attribution
  const reducedIndexes = Array.from(new Set(opts.reducedReferences?.indexes ?? []))
    .filter((index) => Number.isInteger(index) && index >= 0 && index < Math.min(refUrls.length, MAX_REFERENCES))
  let reduced: { done: Promise<void>; result?: InlinedReferences | null } | undefined
  let referencesReduced: ReferencesReduced | undefined
  const startReducedRetry = () => {
    if (reduced || reducedIndexes.length === 0) return
    const retry = startInliningReferences(refUrls, referenceLabels, false, opts.referencePrewarm, opts.contentReferenceMaxEdgePx, referenceAttribution, opts.maskReferenceText, referenceCache, new Set(reducedIndexes), REDUCED_RETRY_SCAN_MS)
    const entry: { done: Promise<void>; result?: InlinedReferences | null } = { done: Promise.resolve() }
    // A retry that failed is recorded as such (null), so the wait below never races its settled promise again.
    entry.done = retry.done.then((result) => { entry.result = result }, () => { entry.result = null })
    reduced = entry
  }
  /**
   * ENG-2244 — paint from the reduced set once it is prepared, when at least one of its style
   * references loaded (or it has none). The references a slide never paints without (its LAYOUT, the
   * story picture, the brand mark) are the caller's to keep in the set; each is settled here.
   */
  const takeReducedReferences = (): boolean => {
    const result = reduced?.result
    if (!result) return false
    const loaded = (index: number) => result.trace.some((entry) => entry.index === index && entry.status === 'loaded')
    // The ENG-2060 rule, on the reduced set: every story picture, brand mark and LAYOUT in it loaded,
    // and at least one STYLE (unless a LAYOUT carries the look). Short of that, the template is right.
    const required = reducedIndexes.filter((index) => !isStyleLike(referenceLabels[index]) || referenceLabels[index] === 'layout')
    const styles = reducedIndexes.filter((index) => referenceLabels[index] === 'style')
    if (!required.every(loaded) || (styles.length > 0 && required.every((index) => referenceLabels[index] !== 'layout') && !styles.some(loaded))) return false
    referencesCut = true
    // `to`: the references the slide really was painted with.
    referencesReduced = { from: Math.min(refUrls.length, MAX_REFERENCES), to: reducedIndexes.filter(loaded).length }
    settle(result)
    return true
  }
  const ladderReport = (): GraphicLadderReport => ({
    timings: { referencesMs, rungs: rungTimings },
    referencesUnfinishedAfterMs: referencesMs === null && referencesStartedAt > 0 ? Date.now() - referencesStartedAt : null,
    ...(referencesReduced ? { referencesReduced } : {}),
  })
  /**
   * The inlined references, waited for within THIS rung's window (`forModel`): reference work —
   * fetching, resizing, describing, face-masking, each with the vision providers' own retries —
   * runs on the ladder's clock, and unbounded it could spend the whole ladder before any rung
   * was judged. A rung that runs out of its window here fails like any other availability
   * failure and the next rung waits for the SAME inlining, within its own window; the work is
   * never started twice. A rejection of the inlining itself is not cached, so a later rung may
   * retry it. ENG-2060 — on the LAST rung (no later rung to wait on its behalf), once only one real
   * attempt is left in the window, the rung paints as soon as the references that are ready are
   * enough (`takeReadyReferences`, checked again every second) instead of waiting to the end of it.
   */
  const references = async (forModel: GraphicModel) => {
    // Settled: no deadline to arm, no timer to leave behind.
    if (inlined === undefined) {
      if (inlining === undefined) {
        referencesStartedAt = Date.now()
        const begin = () => (refUrls.length
          ? startInliningReferences(refUrls, referenceLabels, opts.describeStyleReferences === true, opts.referencePrewarm, opts.contentReferenceMaxEdgePx, referenceAttribution, opts.maskReferenceText, referenceCache)
          : undefined)
        // ENG-2244 staging test switch: the full set starts late (never set on production).
        const delayMs = refUrls.length && opts.fullReferencesDelayMs && opts.fullReferencesDelayMs > 0 ? opts.fullReferencesDelayMs : 0
        const current = delayMs ? undefined : begin()
        started = current
        inlining = (async () => {
          let preparing = current
          if (delayMs) {
            await new Promise<void>((resolve) => {
              delayTimer = setTimeout(resolve, delayMs)
              if (typeof delayTimer.unref === 'function') delayTimer.unref()
            })
            delayTimer = undefined
            // The ladder already answered: nothing (and no paid vision call) starts after it.
            if (ladderSettled) return
            preparing = begin()
            started = preparing
          }
          const result = preparing ? await preparing.done : { images: [], trace: [], styleDescriptions: [] }
          // A ladder that already painted with what was ready keeps that record.
          if (!referencesCut) settle(result)
        })().catch((error: unknown) => {
          inlining = undefined
          throw error
        })
        // Observed here once, so a rejection that lands after every rung's race has lost is not an
        // unhandled rejection; each rung still sees it through its own `await`.
        inlining.catch(() => {})
      }
      // Bounded by what the LADDER leaves this rung — the remainder less the later rungs'
      // reserves — not by the rung's provider ceiling: a slow-but-healthy reference stage must
      // not evict a rung the ladder still has room for once the references arrive.
      const windowMs = Math.max(1_000, remainingMs() - reservePerLaterRungMs * fallbacksAfter(forModel))
      const windowEndsAt = Date.now() + windowMs
      /**
       * ENG-2244 — the reduced retry starts while its own preparation AND the rung that may paint from
       * it still fit: `REDUCED_RETRY_PREP_MS` before this rung's cut point (the last rung), or before
       * this rung's window ends (a rung with a later one, which is where it is painted from). Ready by
       * then, it costs the paint nothing; the full set is still preferred until the cut.
       */
      const retryAt = windowEndsAt - (fallbacksAfter(forModel) > 0 ? 0 : FALLBACK_RUNG_RESERVE_MS) - REDUCED_RETRY_PREP_MS
      const fullSet = inlining
      const fullSetBy = async (at: number) => (at - Date.now() > 0 ? settledWithin(fullSet, at - Date.now()) : inlined !== undefined)
      const earlyRetry = async (): Promise<boolean> => {
        if (reducedIndexes.length === 0 || reduced) return false
        // Only where the ladder can still paint from it: on the last rung, or on the rung just before
        // it while its start time is still ahead (a short first-rung window never starts it at once).
        const later = fallbacksAfter(forModel)
        if (later > 1 || (later === 1 && retryAt <= Date.now())) return false
        const settledFirst = await fullSetBy(retryAt)
        if (!settledFirst && inlined === undefined) startReducedRetry()
        return settledFirst
      }
      if (fallbacksAfter(forModel) > 0) {
        await withDeadline((async () => {
          if (!(await earlyRetry())) await fullSet
        })(), windowMs, `${forModel} references`)
      } else {
        const cutAt = windowEndsAt - FALLBACK_RUNG_RESERVE_MS
        const settledBeforeCut = (await earlyRetry()) || (await fullSetBy(cutAt))
        if (!settledBeforeCut) {
          // ENG-2244 — the full set missed its share: unless what is ready already paints (ENG-2060),
          // the smaller set paints (started above when there was room; now at the latest), whichever
          // is usable first.
          if (inlined === undefined && !takeReadyReferences()) startReducedRetry()
          while (inlined === undefined && !takeReadyReferences() && !takeReducedReferences()) {
            // A reduced set already prepared (or failed) is not waited on again: it would never wait.
            const waitingOn = reduced && reduced.result === undefined ? Promise.race([inlining, reduced.done]) : inlining
            await withDeadline(settledWithin(waitingOn, REFERENCE_CUT_POLL_MS), Math.max(1, windowEndsAt - Date.now()), `${forModel} references`)
          }
        }
      }
    }
    // Read through a call: the assignment above happens inside a closure, which the type
    // checker's narrowing of `inlined` cannot see.
    const images = readInlined()
    return images?.length ? images : undefined
  }
  const readInlined = () => inlined

  /**
   * The prompt the rungs actually send.
   *
   * ENG-527 appends the style description AFTER the caller's prompt, so the caller keeps the last
   * word on structure and the description reads as a further constraint rather than a preamble.
   * Awaits `references()` because the description is produced while the bytes are inlined — every
   * rung must therefore resolve its prompt through here, not read the raw option directly, or a
   * fallback would send a different prompt than the primary did.
   */
  const promptFor = async (model: GraphicModel): Promise<string> => {
    await references(model)
    const base = basePrompts.get(model)
    if (base === undefined) throw new Error(`prompt for ${model} was not built before its rung`)
    const described = styleDescriptions.length
      ? `${base}\n\n${styleDescriptions.join('\n\n')}`
      : base
    const cleanedNote = opts.maskReferenceText?.cleanedNote?.trim()
    const told = cleanedNote && referenceTrace.some((entry) => (entry.referenceCleaned ?? 0) > 0) ? `${described}\n\n${cleanedNote}` : described
    const closing = opts.closingNote?.trim()
    const closed = closing ? `${told}\n\n${closing}` : told
    // ENG-1822 — the blurred-words note only when words were blurred (OCR may find none to blur).
    const maskNote = opts.maskReferenceText?.note?.trim()
    const masked = maskNote && referenceTrace.some((entry) => (entry.textMasked ?? 0) > 0) ? `${closed}\n\n${maskNote}` : closed
    const cutNote = referencesCut ? attachedReferencesNote(referenceTrace) : null
    return cutNote ? `${masked}\n\n${cutNote}` : masked
  }

  /**
   * The same masked bytes the GPT and Gemini rungs get, shaped for Seedream.
   *
   * BytePlus takes `image: [...]` as URLs, so this rung used to hand over `refUrls` untouched and
   * let BytePlus fetch them — which meant it never ran `startInliningReferences`, and therefore never ran
   * face masking (ENG-422). A `data:` URI IS a URL, and BytePlus accepts one: probed 2026-08-31,
   * Seedream Lite accepted a real 697 KB masked reference in 25.7s. Bare base64 is rejected — the
   * `data:` prefix is load-bearing.
   *
   * Costs this rung the download it was written to avoid. Free when it runs as a FALLBACK, since
   * `references()` already fetched once for the rung above and caches across the ladder; a
   * Seedream-FIRST caller (the carousel's Stage-1 content asset) pays one fetch per reference.
   * That is the price of masking not depending on which provider happened to answer.
   */
  const seedreamReferences = async (forModel: GraphicModel): Promise<string[] | undefined> => {
    const images = await references(forModel)
    return images?.length
      ? images.map((image) => `data:${image.mimeType};base64,${image.base64}`)
      : undefined
  }

  /**
   * ENG-860 — a rung's request is about to go out: stop here if the caller has abandoned the
   * picture (nothing is sent), otherwise tell the caller its clock can start.
   */
  const providerCallStarting = (model: GraphicModel) => {
    opts.signal?.throwIfAborted()
    opts.onProviderCall?.(model)
  }

  const allRungs: Rung[] = [
    ...GPT_GRAPHIC_MODELS.map(({ model, providerModel }): Rung => ({
      model,
      run: async () => {
        const prompt = await promptFor(model)
        const referenceImageBase64s = await references(model)
        providerCallStarting(model)
        const { base64Data, mimeType } = await callOpenRouterImageGen(prompt, {
          model: providerModel,
          aspectRatio,
          quality: opts.quality ?? DEFAULT_QUALITY,
          resolution: opts.resolution,
          referenceImageBase64s,
          // Reserve a viable minimum for BOTH later rungs. The previous 70%-of-remaining formula
          // allowed two OpenRouter timeouts to starve Seedream completely.
          timeoutMs: rungBudget(fallbacksAfter(model), ceilingFor(model)),
          maxRetries: 1,
          tag: opts.usageTag,
          attribution: opts.attribution,
          signal: opts.signal,
        })
        return { bytes: Buffer.from(base64Data, 'base64'), contentType: mimeType }
      },
    })),
    {
      model: 'nano-banana-pro',
      run: async () => {
        const prompt = await promptFor('nano-banana-pro')
        const referenceImageBase64s = await references('nano-banana-pro')
        providerCallStarting('nano-banana-pro')
        const { base64Data, mimeType } = await callGeminiImageGen(prompt, {
          aspectRatio,
          referenceImageBase64s,
          // Seedream still receives at least one viable rung budget after this attempt.
          timeoutMs: rungBudget(fallbacksAfter('nano-banana-pro'), ceilingFor('nano-banana-pro')),
          maxRetries: 1,
          signal: opts.signal,
          attribution: opts.attribution,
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
        // Prompt and references resolve BEFORE the deadline is fixed, so this rung's window — and
        // the reserve the rung after it relies on — is measured from the provider call, as the GPT
        // and Nano rungs measure theirs (ENG-616).
        // Prompt first (it waits for the references), then the data URIs off the settled inlining.
        const prompt = await promptFor('seedream')
        const dataUris = await seedreamReferences('seedream')
        providerCallStarting('seedream')
        return withDeadline(
          (async () => {
            const { tempUrl } = await generateSingleImage(
              prompt,
              seedreamSize,
              false,
              undefined,
              dataUris,
              undefined,
              { tag: opts.usageTag, attribution: opts.attribution },
            )
            // The download is part of the same budget — a 30s constant could outlive what is left.
            const res = await safeFetch(tempUrl, {
              signal: AbortSignal.timeout(Math.max(5_000, Math.min(30_000, remainingMs()))),
            })
            if (!res.ok) throw new Error(`seedream image download failed: ${res.status}`)
            return { bytes: Buffer.from(await res.arrayBuffer()), contentType: 'image/png' }
          })(),
          // A SHARE of the ladder, not the whole remainder (ENG-616): the rung after this one
          // must still find its reserve.
          rungBudget(fallbacksAfter('seedream'), ceilingFor('seedream')),
          'seedream',
        )
      },
    },
    {
      model: 'seedream-pro',
      run: async () => {
        const prompt = await promptFor('seedream-pro')
        const dataUris = await seedreamReferences('seedream-pro')
        providerCallStarting('seedream-pro')
        return withDeadline(
          (async () => {
            const { tempUrl } = await generateSingleImage(
              prompt,
              seedreamSize,
              false,
              undefined,
              dataUris,
              SEEDREAM_PRO_MODEL,
              { tag: opts.usageTag, attribution: opts.attribution },
            )
            const res = await safeFetch(tempUrl, {
              signal: AbortSignal.timeout(Math.max(5_000, Math.min(30_000, remainingMs()))),
            })
            if (!res.ok) throw new Error(`seedream pro image download failed: ${res.status}`)
            return { bytes: Buffer.from(await res.arrayBuffer()), contentType: 'image/png' }
          })(),
          rungBudget(fallbacksAfter('seedream-pro'), ceilingFor('seedream-pro')),
          'seedream-pro',
        )
      },
    },
  ]
  const rungByModel = new Map(allRungs.map((rung) => [rung.model, rung]))
  const ladder = configuredModels.map((model) => rungByModel.get(model)!)

  const fellBackFrom: Array<{ model: GraphicModel; error: string }> = []
  // ENG-825 — each failed rung's raw error, kept as the `cause` of what the ladder throws so a
  // record can classify the object (a `TimeoutError`, a `SyntaxError`) rather than its sentence.
  // Recording only: nothing below reads it to decide anything.
  const rungErrors = new Map<GraphicModel, unknown>()
  const rungTimings: NonNullable<GraphicImageResult['timings']>['rungs'] = []

  try {
    return await runLadder()
  } finally {
    // ENG-2244 — the staging switch's delayed full set never starts after the ladder answered.
    ladderSettled = true
    if (delayTimer !== undefined) clearTimeout(delayTimer)
  }

  async function runLadder(): Promise<GraphicImageResult> {

  for (const rung of ladder) {
    // ENG-860 — abandoned by the caller: no further rung, whatever the budget.
    opts.signal?.throwIfAborted()
    // Do not START a rung that cannot finish. A rung begun with seconds left burns them and then
    // fails anyway — which is precisely how the measured runs ended up with an image in hand and no
    // time left to store it.
    if (remainingMs() < MIN_LADDER_RUNG_MS) {
      fellBackFrom.push({ model: rung.model, error: 'skipped: out of time budget' })
      rungTimings.push({ model: rung.model, ms: 0, outcome: 'skipped' })
      continue
    }
    buildBasePrompt(rung.model)
    const rungStartedAt = Date.now()
    try {
      const { bytes, contentType } = await rung.run()
      rungTimings.push({ model: rung.model, ms: Date.now() - rungStartedAt, outcome: 'painted' })
      if (fellBackFrom.length > 0) {
        console.warn('[graphic-image] fell back', { produced: rung.model, after: fellBackFrom })
      }
      // Seedream receives the original URLs directly. Its successful trace must describe what that
      // provider actually saw, not the earlier OpenRouter inlining result (which may have dropped a
      // URL that Seedream still accepted).
      // Every rung now inlines the same masked references, so there is one trace rather than a
      // per-provider reconstruction. The Seedream branch that used to build its own is gone with
      // the URL passthrough it described.
      return {
        bytes,
        contentType,
        model: rung.model,
        fellBackFrom,
        referenceTrace,
        timings: { referencesMs, rungs: rungTimings },
        ...(referencesReduced ? { referencesReduced } : {}),
      }
    } catch (err) {
      rungTimings.push({ model: rung.model, ms: Date.now() - rungStartedAt, outcome: 'failed' })
      // ENG-860 — the caller abandoned the picture: an abort is not an outage, so the ladder does
      // not walk on to another model. Thrown as it is.
      if (opts.signal?.aborted) throw err
      const message = err instanceof Error ? err.message : String(err)
      if (isModerationRefusal(message)) {
        // A verdict, not an outage. Stop — see the module note on provider-shopping.
        throw withLadderReport(new GraphicModerationError(rung.model, message, fellBackFrom), ladderReport())
      }
      fellBackFrom.push({ model: rung.model, error: message })
      rungErrors.set(rung.model, err)
    }
  }

  if (requestedModel !== 'auto' && configuredModels.length === 1) {
    const failure = fellBackFrom[0]
    const cause = rungErrors.get(requestedModel)
    throw withLadderReport(new Error(
      `Selected image model ${requestedModel} failed${failure ? `: ${failure.error}` : ''}`,
      cause === undefined ? undefined : { cause },
    ), ladderReport())
  }

  // Every configured rung failed for availability reasons. ONE error names every attempt so the
  // operator is not shown a stack of unrelated provider messages — and carries them structurally,
  // so a record does not have to parse the sentence to say which rungs were reached (ENG-616).
  const lastRung = fellBackFrom[fellBackFrom.length - 1]
  throw withLadderReport(new GraphicLadderExhaustedError(fellBackFrom, lastRung ? rungErrors.get(lastRung.model) : undefined), ladderReport())
  }
}

/** Every configured rung failed on availability. `fellBackFrom` is each rung, in order, with its reason. */
export class GraphicLadderExhaustedError extends Error {
  constructor(
    public readonly fellBackFrom: GraphicImageResult['fellBackFrom'],
    /** ENG-825 — the LAST rung's raw error, when it ran (a skipped rung has none). */
    lastCause?: unknown,
  ) {
    super(
      `Image generation failed on every configured provider: ${fellBackFrom
        .map((f) => `${f.model} (${f.error})`)
        .join('; ')}`,
      lastCause === undefined ? undefined : { cause: lastCause },
    )
    this.name = 'GraphicLadderExhaustedError'
  }
}

/** A provider declined on content grounds. Distinguishable so callers can say so specifically. */
export class GraphicModerationError extends Error {
  constructor(
    public readonly model: GraphicModel,
    message: string,
    /** ENG-616 — the rungs that failed on availability BEFORE this one refused, so a record can
     *  still say why the refusing model was asked at all. */
    public readonly fellBackFrom: GraphicImageResult['fellBackFrom'] = [],
  ) {
    super(message)
    this.name = 'GraphicModerationError'
  }
}
