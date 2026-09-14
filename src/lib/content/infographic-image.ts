/**
 * Shared native infographic renderer (#346) — ONE implementation for all three call sites
 * (wizard `generate-infographic.ts`, automation `pipeline.ts`, the content refine route),
 * replacing three drifting copies of the Gemini path.
 *
 * ARCHITECTURE — Arm B, decided by the live probe (`scripts/probe-seedream-infographic.ts`,
 * 2026-07-19): Seedream draws a TEXT-FREE branded visual field conditioned on the client's
 * reference images; every word is typeset sharp-side by `overlayInfographicText`. Arm A
 * (model-drawn text) failed the pre-registered legibility bar on 2 of 3 densities —
 * misspelled headlines ("Capulal") and stat body text degrading into pseudo-text with a
 * wrong digit ("2.1%" → "21%").
 *
 * NOTE: this Arm-B description is HISTORY, not current behaviour. On 2026-07-26 the decision was
 * reversed operator-side — the model now draws the whole graphic, lettering included, and the
 * overlay runs `creditOnly` (see the comment above `INFOGRAPHIC_COMPLETE_PROMPT` below). The
 * legibility bar recorded here is therefore a bar the current code does NOT satisfy.
 *
 * Probe-settled Seedream 5.0 contract (supersedes the 2026-03 solution doc for this model):
 *   - exact pixel `size` strings ("2160x3840") are accepted and honored EXACTLY, for all
 *     five wizard ratios — verified live;
 *   - the `ratio` field is silently IGNORED by `seedream-5-0-260128` (every ratio probe
 *     returned the 2048x2048 default), as is `aspect_ratio` — BytePlus ignores unknown
 *     fields with HTTP 200;
 *   - `image: [urls]` reference conditioning IS consumed (visual A/B proven — the with-refs
 *     render adopted the reference's cream/serif look over the prompt's dark palette).
 *
 * Branding follows `loadBrandIdentity(..., { withImageBranding: true })` (KTD5): uploads
 * only when any exist, scraped fallback (YouTube-ranked last), empty-safe. When the client
 * has a brand kit, its palette directive REPLACES the storyboard's AI-invented palette (R7).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import {
  hasOperatorInfographicPalette,
  INFOGRAPHIC_COMPLETE_PROMPT,
  type ReservedTextZone,
} from '@/lib/ai/infographic-prompts'
import { SEEDREAM_MODEL } from '@/lib/ai/ai-image-models'
import { generateGraphicImage, GraphicModerationError } from '@/lib/ai/generate-graphic-image'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import type { OwnStorageReference } from '@/lib/workspace/workspace-references'
import { GRAPHIC_CAPTION_MAX_CHARS } from '@/lib/content/caption-limits'
import { pickAccent } from '@/lib/content/overlay-slide-text'
import { wrapAndClampLines, ellipsizeToWidth } from '@/lib/content/text-metrics'
import { renderAbsoluteTextLayer, type AbsoluteTextItem } from '@/lib/content/overlay-text-layer'
import { ASPECT_RATIO_DIMENSIONS } from '@/lib/wizard/format-config'
import { classifyImageRenderError, isSeedreamModerationError, reportSlideRenderFailure } from '@/lib/content/image-render-telemetry'
import type { GraphicStructure, InfographicImageMetadata } from '@/types/database'

// Re-exported for existing importers (the infographic-image test) that referenced it here before
// #347 moved the classifier + moderation check into the shared telemetry module.
export { isSeedreamModerationError } from '@/lib/content/image-render-telemetry'

export type InfographicRefTier = 'uploaded' | 'scraped' | 'none'

/** The encodings we will store. JPEG is the fallback for a PNG too large for the bucket — see
 *  {@link encodeWithinBudget} for why it is JPEG and not WebP. */
export type InfographicMimeType = 'image/png' | 'image/jpeg'

export interface InfographicRenderSuccess {
  ok: true
  imageUrl: string
  storagePath: string
  model: string
  refTier: InfographicRefTier
  promptUsed: string
  /** What was ACTUALLY stored — `image/jpeg` when the PNG had to be compressed to fit. */
  mimeType: InfographicMimeType
}

/**
 * The finished image cannot be made to fit the storage bucket.
 *
 * A VERDICT, not an outage — the same prompt and model produce a similarly-sized image every time,
 * so a retry burns another paid render to be refused identically. Callers treat it as terminal, the
 * way they treat a moderation refusal.
 *
 * This should now be unreachable in practice: {@link encodeWithinBudget} steps the encoding down
 * until it fits, and only gives up when even the most aggressive setting cannot. It stays as the
 * honest failure for a bucket limit lowered under our feet.
 */
export class InfographicTooLargeError extends Error {}

/** Seedream refused the request on content-moderation grounds — an actionable client error
 *  (the operator can rephrase), NOT a retryable server fault. Callers refund and 4xx. */
export interface InfographicModerationFailure {
  ok: false
  kind: 'moderation'
  message: string
}

export type InfographicRenderResult = InfographicRenderSuccess | InfographicModerationFailure

export interface GenerateInfographicImageParams {
  graphicStructure: GraphicStructure
  newsTitle: string
  newsSummary: string
  /** One of VALID_ASPECT_RATIOS; callers validate, unknown values fall back to 9:16. */
  ratio: string
  clientWorkspaceId: string | null
  /** Service-role client — brand identity + reference signing. */
  serviceClient: SupabaseClient
  /** The client STORAGE uploads go through. The wizard passes its user-RLS client (preserving
   *  the pre-migration behavior + storage policy); the pipeline passes service-role. */
  uploadClient: SupabaseClient
  /**
   * Storage path inside the `infographics` bucket WITHOUT an extension, e.g. `${runId}/v2`.
   *
   * The extension is chosen by the encoder, not the caller: which one is correct is not knowable
   * until the image has been encoded and measured (a busy graphic falls back from PNG to JPEG), and
   * a caller-supplied `.png` on a JPEG body is a file whose name lies about its contents.
   */
  storagePath: string
  /** #369 free-form style guidance (agent runs) / accumulated refine instructions. */
  styleGuidance?: string
  /** Plan 2026-07-22-004 (R8): guard-validated ad-hoc references from the run's metadata —
   *  they take the priority reference slots while ≥1 brand image is kept. Absent on the
   *  wizard/refine paths (no chat attachment there), which renders exactly as before. */
  adHocReferences?: OwnStorageReference[]
}

/** Hard deadlines. `generateSingleImage`'s own worst case (4 attempts × 90s + backoff
 *  ≈ 370s) exceeds every caller's `maxDuration` — without a bound, Vercel could kill the
 *  function AFTER `deduct_credits` committed (the documented deduct-first crash window) and
 *  no refund path would run. The render leg gets 210s and the post-render leg (CDN download
 *  + sharp typesetting + storage upload — the upload has no native timeout) gets 60s, so the
 *  whole render finishes (or THROWS, and callers refund) inside ≤270s of the 300s budget. */
const SEEDREAM_DEADLINE_MS = 210_000
const POSTPROCESS_DEADLINE_MS = 60_000

/**
 * The byte ceiling an encoded graphic must fit under, and the ladder that gets it there.
 *
 * ── The failure this exists for ──
 * Measured on production 2026-07-26, minutes after ENG-179 shipped: a MrBeast-style thumbnail
 * rendered fine three times and was REJECTED on upload all three — `The object exceeded the maximum
 * allowed size`. The `infographics` bucket caps objects at 10 MB, and a 2160x3840 PNG of a busy,
 * high-contrast image blows straight through it. The same census showed the ceiling was never
 * comfortable: of 34 stored graphics the largest was 9.6 MB, i.e. it cleared the limit by 175 KB.
 * Graphics were not "under the limit", they were scraping it, and the busy ones failed outright.
 *
 * ── Why a budget below the real limit ──
 * 8 MB against a 10 MB bucket. The number that matters is the one the STORE enforces, and we want to
 * fall back to a smaller encoding before it refuses us, not discover the ceiling by hitting it.
 *
 * ── Why JPEG and not WebP ──
 * The bucket permits both, and WebP compresses better. But `infographic_image.image_url` is handed
 * to the social publishers, and JPEG is the one raster format every platform API accepts without
 * qualification. A smaller file that a client's Instagram post cannot use is not an improvement.
 * There is no transparency to preserve — the graphic is full-bleed.
 */
export const INFOGRAPHIC_MAX_UPLOAD_BYTES = 8 * 1024 * 1024

/**
 * JPEG quality steps, tried in order once PNG has proven too big.
 *
 * 92 first because the model draws its own lettering now, and text edges are where JPEG artifacts
 * show; at 92 they are not visible at any sane viewing size, and a 2160x3840 frame lands around
 * 1-2 MB. The lower rungs exist so the ladder terminates on pathological input rather than throwing
 * while a usable option was still untried.
 */
const JPEG_QUALITY_LADDER = [92, 85, 78] as const

export interface EncodedInfographic {
  buffer: Buffer
  mimeType: InfographicMimeType
  /** File extension, WITHOUT the dot — the storage path is built from this. */
  extension: 'png' | 'jpg'
}

/**
 * Encode the composed graphic so it fits {@link INFOGRAPHIC_MAX_UPLOAD_BYTES}.
 *
 * PNG first, at maximum compression: it is lossless, it is what every existing graphic already is,
 * and roughly nine in ten fit comfortably — so the common path is unchanged apart from being
 * smaller. Only when PNG genuinely will not fit does this fall back to JPEG, stepping quality down
 * until it does.
 *
 * Pure apart from `sharp`, and exported so the ladder is testable without a storage round trip.
 */
export async function encodeWithinBudget(
  composed: Buffer,
  budgetBytes: number = INFOGRAPHIC_MAX_UPLOAD_BYTES,
): Promise<EncodedInfographic> {
  // `effort: 10` / `compressionLevel: 9` is zlib working as hard as it can. It costs a second or two
  // of CPU on a canvas this size and typically takes 10-20% off — not enough on its own for the
  // busy images that fail, which is why the JPEG rung exists, but free bytes for everything else.
  const png = await sharp(composed).png({ compressionLevel: 9, effort: 10 }).toBuffer()
  if (png.byteLength <= budgetBytes) return { buffer: png, mimeType: 'image/png', extension: 'png' }

  let smallest: Buffer | null = null
  for (const quality of JPEG_QUALITY_LADDER) {
    const jpeg = await sharp(composed).jpeg({ quality, mozjpeg: true }).toBuffer()
    if (jpeg.byteLength <= budgetBytes) return { buffer: jpeg, mimeType: 'image/jpeg', extension: 'jpg' }
    smallest = jpeg
  }

  // Every rung overshot. Report the smallest we achieved, so the operator-facing failure can say how
  // far over it was rather than "too big" with no scale.
  const overBy = ((smallest?.byteLength ?? png.byteLength) - budgetBytes) / (1024 * 1024)
  throw new InfographicTooLargeError(
    `the rendered graphic is ${overBy.toFixed(1)} MB larger than the ${Math.round(budgetBytes / (1024 * 1024))} MB storage limit even at the lowest quality setting`,
  )
}

/**
 * Does this storage error mean "the object was too big"?
 *
 * A BACKSTOP, not the defence — {@link encodeWithinBudget} is what keeps us under the limit, and
 * this only classifies a rejection that arrives anyway (a bucket limit lowered beneath our budget).
 * Matching vendor prose is brittle by nature, which is exactly why it is not load-bearing: get it
 * wrong and a size failure is merely retried twice more, the behaviour we had before.
 */
export function isStorageSizeRejection(message: string): boolean {
  const m = message.toLowerCase()
  return (
    m.includes('maximum allowed size') ||
    m.includes('payload too large') ||
    m.includes('entity too large') ||
    m.includes('exceeded the maximum')
  )
}

function withDeadline<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      const t = setTimeout(() => reject(new Error(`${label} exceeded the route deadline`)), ms)
      // Never keep the process alive for a lost race (the winner settles first).
      if (typeof t.unref === 'function') t.unref()
    }),
  ])
}

/** The `infographic_image` jsonb — one builder so the three write sites cannot drift.
 *  `style_guidance` persists the ACCUMULATED refine instructions so a later refine can
 *  re-apply them (each refine renders fresh from the storyboard; without this, accepted
 *  earlier instructions would silently revert). */
export function buildInfographicImageMetadata(
  rendered: InfographicRenderSuccess,
  extra: { newsId: string; artifactId: string | null; styleGuidance?: string | null },
): InfographicImageMetadata {
  return {
    image_url: rendered.imageUrl,
    storage_path: rendered.storagePath,
    prompt_used: rendered.promptUsed,
    model: rendered.model,
    ref_tier: rendered.refTier,
    style_guidance: extra.styleGuidance ?? null,
    mime_type: rendered.mimeType,
    generated_at: new Date().toISOString(),
    news_id: extra.newsId,
    artifact_id: extra.artifactId,
    text_response: null,
    status: 'completed',
  }
}

/* ═══════════════════ ENG-179: the row lands before the image ═══════════════════ */

/** Instagram's caption ceiling, and the clamp the carousel copy pass already applies.
 *  Defined in `caption-limits.ts` so the compliance gate can share it without importing `sharp`
 *  (ENG-185); re-exported here because this is where every existing caller looks for it. */
export { GRAPHIC_CAPTION_MAX_CHARS }

/**
 * The `infographic_image` jsonb for a graphic whose picture has NOT been rendered yet (U1).
 *
 * Everything the worker needs to render later, plus the caption, which exists from the first
 * instant — the operator can read and post the words while the picture is still queued.
 */
export function buildQueuedInfographicMetadata(extra: {
  newsId: string
  artifactId: string | null
  styleGuidance?: string | null
  caption: string | null
}): InfographicImageMetadata {
  return {
    news_id: extra.newsId,
    artifact_id: extra.artifactId,
    style_guidance: extra.styleGuidance ?? null,
    caption: extra.caption,
    status: 'pending',
    attempts: 0,
  }
}

/**
 * Merge a completed render into the queued jsonb, PRESERVING the caption and the queue bookkeeping.
 *
 * Spelling this out rather than overwriting the column with `buildInfographicImageMetadata` alone is
 * the whole point: the caption was written minutes earlier by a different process, and a wholesale
 * replace at attach time would silently delete it — R9's "a caption is written but never shown"
 * failure, one step worse.
 */
export function attachRenderedInfographic(
  existing: InfographicImageMetadata | null | undefined,
  rendered: InfographicRenderSuccess,
  extra: { newsId: string; artifactId: string | null; styleGuidance?: string | null },
): InfographicImageMetadata {
  return {
    ...(existing ?? {}),
    ...buildInfographicImageMetadata(rendered, extra),
    caption: existing?.caption ?? null,
    attempts: existing?.attempts ?? 0,
    error: null,
  }
}

/**
 * The graphic's social caption (R9), from the copy that already exists.
 *
 * Preferred source is the storyboard's own `caption` — the graphic's copy pass produces it in the
 * SAME structured response as `graphic_structure` (KTD5), so it costs no extra model call and no
 * extra second on a turn this plan exists to shorten. When the model omits the field we compose one
 * from the sections it DID return: that is the same copy the picture will letter, re-used, never
 * new claims invented for the caption (which would be un-sourced text on a verified piece).
 *
 * Returns null only when there is no copy at all to work from.
 */
export function resolveGraphicCaption(
  storyboard: unknown,
  fallback?: { title?: string | null },
): string | null {
  const sb = (storyboard ?? {}) as Record<string, unknown>
  const gs = (sb.graphic_structure ?? {}) as Record<string, unknown>

  const modelCaption = firstNonEmptyString([gs.caption, sb.caption])
  if (modelCaption) return clampCaption(modelCaption)

  const sections = Array.isArray((gs as { slides_or_sections?: unknown }).slides_or_sections)
    ? ((gs as { slides_or_sections: unknown[] }).slides_or_sections as Record<string, unknown>[])
    : []
  const lead = sections[0] ?? {}
  const hook = firstNonEmptyString([lead.headline, lead.section_name, fallback?.title])
  const body = firstNonEmptyString([lead.body_text, sections[1]?.body_text, sections[1]?.headline])

  const composed = [hook, body].filter(Boolean).join('\n\n')
  return composed ? clampCaption(composed) : null
}

function firstNonEmptyString(candidates: unknown[]): string | null {
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim()
  }
  return null
}

function clampCaption(text: string): string {
  return text.slice(0, GRAPHIC_CAPTION_MAX_CHARS)
}

/**
 * Render one infographic: brand load → field prompt → Seedream (refs) → text overlay → upload.
 *
 * Error contract (R8): moderation rejections return a typed `{ ok: false, kind: 'moderation' }`
 * result; EVERY other failure (generation, timeout, download, overlay, upload) THROWS so
 * callers can refund — the wizard's billing contract is refund-on-every-post-deduct-failure.
 */
export async function generateInfographicImage(
  params: GenerateInfographicImageParams,
): Promise<InfographicRenderResult> {
  const {
    graphicStructure, newsTitle, newsSummary, clientWorkspaceId,
    serviceClient, uploadClient, storagePath, styleGuidance, adHocReferences,
  } = params

  const ratio = ASPECT_RATIO_DIMENSIONS[params.ratio] ? params.ratio : '9:16'
  const dims = ASPECT_RATIO_DIMENSIONS[ratio]

  const brand = await loadBrandIdentity(clientWorkspaceId, serviceClient, {
    withImageBranding: true,
    adHocReferences,
  })

  // 2026-07-26, operator-directed: the model now draws the WHOLE graphic, lettering included,
  // rather than background art with opaque text cards stamped over it. U4's reserved-zone geometry
  // is gone with it — it existed to keep the art calm UNDER the cards, and there are no cards now.
  const prompt = INFOGRAPHIC_COMPLETE_PROMPT(
    graphicStructure, newsTitle, newsSummary, ratio,
    brand.paletteDirective || undefined,
    styleGuidance,
    brand.colorOverrides,
  )

  // #347 — a non-moderation failure THROWS (the caller refunds, per the wizard's
  // refund-on-every-post-deduct-failure contract). This adds staff-visible telemetry so the failure
  // class + rate isn't console-only. Best-effort — the throw path is unchanged. Moderation is a typed
  // return, not a throw, so it is deliberately NOT reported here (it's a client-actionable refusal).
  const emitFailureTelemetry = (message: string) =>
    reportSlideRenderFailure(serviceClient, {
      dedupeKey: storagePath,
      label: `infographic ${storagePath}`,
      attempts: 1,
      errorClass: classifyImageRenderError(message),
      message,
      context: { storagePath, clientWorkspaceId },
    })

  // ENG-176 C1: GPT Image 2 -> Nano Banana Pro -> Seedream, behind one entry point that reports
  // which model actually answered. Seedream's exact-pixel-size contract is preserved on its own rung.
  let raw: Buffer
  let imageModel: string
  try {
    const result = await withDeadline(
      generateGraphicImage({
        prompt,
        // Pass the EXACT ratio, not a coarsened one. This used to collapse every ratio to
        // 1:1/16:9/9:16, which only the Seedream rung (it gets exact pixels below) escaped. So a
        // 3:4 request answered by GPT Image 2 — the PRIMARY rung — came back 9:16 and was then
        // cover-resized to 2160x2880, cropping vertically. Since 2026-07-26 the model draws the
        // lettering, so that crop cuts the headline out of the artwork. GPT Image 2 supports
        // 3:4/4:3/2:3/3:2 natively (`GPT_IMAGE_SUPPORTED_ASPECT_RATIOS`) and normalises anything it
        // does not to 'auto', so there is nothing for this ternary to protect against.
        aspectRatio: ratio,
        seedreamSize: `${dims.width}x${dims.height}`,
        referenceImageUrls: brand.referenceImageUrls.length ? brand.referenceImageUrls : undefined,
        // These are the workspace's brand look, nothing more — the SAME assets the carousel routes
        // as `style`. Labelling them says so, and face masking keys on it (ENG-422). Unlabelled,
        // a brand graphic carrying a real person reached the model untouched.
        referenceLabels: brand.referenceImageUrls.length
          ? brand.referenceImageUrls.map(() => 'style')
          : undefined,
        // The ladder's budget IS this deadline. Two independent numbers is how the 2026-07-26 hang
        // happened: `withDeadline` said 210s while GPT Image 2 quietly allowed itself 270s twice
        // over, so the race was lost before it started and the function died holding the image.
        budgetMs: SEEDREAM_DEADLINE_MS,
      }),
      SEEDREAM_DEADLINE_MS,
      'graphic render',
    )
    raw = result.bytes
    imageModel = result.model
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    // A provider REFUSED on content grounds. The ladder already stopped rather than shopping the
    // prompt to the next vendor, so this is a verdict to report, not an outage to retry.
    if (err instanceof GraphicModerationError || isSeedreamModerationError(message)) {
      return {
        ok: false,
        kind: 'moderation',
        message:
          'The image provider declined this infographic on content-safety grounds. ' +
          'Rephrase the storyboard (avoid named real people and graphic detail) and try again.',
      }
    }
    await emitFailureTelemetry(message)
    throw err
  }

  // Download → overlay → upload run under ONE combined deadline so the TOTAL render budget
  // COMPOSES to a hard ceiling: render(210) + post(60) = 270 ≤ maxDuration(300). Two separate
  // 60s deadlines summed to 330 > 300, which let Vercel kill the function mid-upload AFTER
  // deduct_credits without any withDeadline firing (the deduct-first stranded-charge window).
  // Assigned by the upload leg below — the extension is not knowable until the image is encoded.
  let storedPath = `${storagePath}.png`
  let storedMime: InfographicMimeType = 'image/png'

  const postProcessAndUpload = async (): Promise<void> => {
    // CREDIT ONLY. The copy is already inside the generated image; all that is stamped here is the
    // masthead credit, which is deliberately still ours — a misspelled client name is a different
    // order of mistake from a misspelled headline, and it costs one small composite to be sure of.
    const overridePalette = Object.values(brand.colorOverrides ?? {}).filter(
      (value): value is string => Boolean(value),
    )
    const composed = await overlayInfographicText(raw, {
      graphicStructure,
      width: dims.width,
      height: dims.height,
      palette: overridePalette.length
        ? overridePalette
        : brand.palette.length
          ? brand.palette
          : hasOperatorInfographicPalette(brand.paletteDirective, brand.colorOverrides)
            ? []
            : (graphicStructure.design_specs?.color_palette ?? []),
      credit: brand.name,
      creditOnly: true,
    })
    // Encode to fit the bucket BEFORE offering it to the bucket. This is the fix for the measured
    // 2026-07-26 production failure: three good renders thrown away by an upload the store was
    // always going to refuse.
    const encoded = await encodeWithinBudget(composed)
    storedPath = `${storagePath}.${encoded.extension}`
    storedMime = encoded.mimeType

    // upsert: a failed DB write AFTER a successful upload orphans the object; the retry (same
    // version) must overwrite that orphan, not 409 on it forever. A retry that lands on a DIFFERENT
    // extension leaves the first one behind — a few stray bytes, and far cheaper than teaching this
    // function to enumerate and delete siblings it may not own.
    const { error: uploadError } = await uploadClient.storage
      .from('infographics')
      .upload(storedPath, encoded.buffer, { contentType: encoded.mimeType, upsert: true })
    if (uploadError) {
      // Should be unreachable now that the encoder respects a budget below the bucket's own limit.
      // If it happens anyway the limit moved, and retrying re-renders into the same refusal.
      if (isStorageSizeRejection(uploadError.message)) {
        throw new InfographicTooLargeError(`the storage bucket refused the image: ${uploadError.message}`)
      }
      throw new Error(`infographic upload failed: ${uploadError.message}`)
    }
  }
  try {
    await withDeadline(postProcessAndUpload(), POSTPROCESS_DEADLINE_MS, 'infographic post-processing')
  } catch (err) {
    await emitFailureTelemetry(err instanceof Error ? err.message : String(err))
    throw err
  }

  const { data: urlData } = uploadClient.storage.from('infographics').getPublicUrl(storedPath)

  return {
    ok: true,
    imageUrl: urlData.publicUrl,
    // The path that was actually WRITTEN, extension included — the caller persists this, and a
    // stored path that disagrees with the stored object is an image nothing can find again.
    storagePath: storedPath,
    // The model that ACTUALLY produced the image, never the one tried first (ENG-176 C1).
    model: imageModel,
    refTier: brand.referenceTier,
    promptUsed: prompt,
    mimeType: storedMime,
  }
}

/* ═══════════════════ sharp-side typesetting (the Arm-B overlay) ═══════════════════ */

/** Credit-line tracking (px) — ONE constant so the U1 width measurement and the satori render
 *  style can never drift apart (measured-wrap must equal rendered-wrap or the clip returns). */
const CREDIT_LETTER_SPACING = 1.5

interface OverlayInfographicOptions {
  graphicStructure: GraphicStructure
  width: number
  height: number
  palette: string[]
  credit?: string
  /**
   * Draw ONLY the masthead credit and skip every section card (2026-07-26).
   *
   * The graphic now arrives with its own lettering, so painting cards over it would hide exactly the
   * design the operator asked for — which is the defect this change exists to fix.
   */
  creditOnly?: boolean
}

interface LayoutText {
  text: string
  x: number
  y: number
  size: number
  kind: 'title' | 'titleBody' | 'head' | 'body' | 'credit'
}

interface LayoutCard {
  x: number
  y: number
  w: number
  h: number
  texts: LayoutText[]
}

export interface InfographicLayout {
  scale: number
  titleTexts: LayoutText[]
  /** Full-width band behind the title block — the U2 mask rect and a U4 reserved zone. */
  titleZone: { x: number; y: number; w: number; h: number }
  accentBar: { x: number; y: number; w: number; h: number }
  scrimBottom: number
  cards: LayoutCard[]
  creditText: LayoutText | null
  /** Band behind the credit line (null when there is no credit) — U2 mask + U4 reserved zone. */
  creditZone: { x: number; y: number; w: number; h: number } | null
  /** Section names that could not be placed within the canvas — should be EMPTY for every
   *  wizard ratio with typical storyboards; non-empty means the canvas is over-budget. */
  droppedSections: string[]
}

/**
 * Deterministic full-canvas layout: first section as the title block, remaining sections as
 * cards budgeted down the canvas, credit at the bottom. Pure — exported so the fit
 * invariants (nothing overflows, nothing silently dropped at sane densities) are unit-testable
 * across ALL wizard ratios, portrait and landscape.
 *
 * Type scale rides the SHORT edge (`min(width, height) / 1080`), not the width — width-based
 * scaling made landscape titles consume most of a 2160px-tall canvas and dropped every card.
 */
export function computeInfographicLayout(
  opts: Pick<OverlayInfographicOptions, 'graphicStructure' | 'width' | 'height' | 'credit'>,
): InfographicLayout {
  // Adaptive fit: dense storyboards (6+ sections with body text) legitimately exceed a
  // 2160px-tall canvas at the base type scale — shrink the whole type ramp in steps and take
  // the first scale where nothing drops. Dropping content is the LAST resort, not the first.
  let layout = layoutAtScale(opts, 1)
  for (const factor of [0.9, 0.8, 0.72, 0.65]) {
    if (layout.droppedSections.length === 0) return layout
    const smaller = layoutAtScale(opts, factor)
    if (smaller.droppedSections.length < layout.droppedSections.length || smaller.droppedSections.length === 0) {
      layout = smaller
    }
  }
  return layout
}

function layoutAtScale(
  opts: Pick<OverlayInfographicOptions, 'graphicStructure' | 'width' | 'height' | 'credit'>,
  scaleFactor: number,
): InfographicLayout {
  const { width, height } = opts
  const sections = opts.graphicStructure.slides_or_sections ?? []

  const S = (Math.min(width, height) / 1080) * scaleFactor
  const PAD = 64 * S
  const innerW = width - PAD * 2
  const TITLE_SIZE = 64 * S
  const TITLE_BODY_SIZE = 30 * S
  const HEAD_SIZE = 40 * S
  const BODY_SIZE = 26 * S
  const CREDIT_SIZE = 22 * S
  const CARD_PAD = 28 * S
  const CARD_GAP = 24 * S

  const layout: InfographicLayout = {
    scale: S,
    titleTexts: [],
    titleZone: { x: 0, y: 0, w: width, h: 0 },
    accentBar: { x: PAD, y: 0, w: 120 * S, h: 6 * S },
    scrimBottom: 0,
    cards: [],
    creditText: null,
    creditZone: null,
    droppedSections: [],
  }
  if (sections.length === 0) return layout

  const [title, ...rest] = sections

  // ── title block. U1: wraps measure EXACT Montserrat advances (text-metrics) — the old
  // charFactor estimate ran ~12–25% narrow on caps-heavy headlines and painted past the right
  // edge. `wrapAndClampLines` also ends an over-long block with a visible ellipsis instead of
  // the old `.slice()` that dropped the tail silently.
  const titleLines = wrapAndClampLines(title.headline ?? title.section_name ?? '', innerW, TITLE_SIZE, 700, 3)
  const titleBodyLines = wrapAndClampLines(title.body_text ?? '', innerW, TITLE_BODY_SIZE, 400, 3)
  let y = PAD + TITLE_SIZE
  for (const line of titleLines) {
    layout.titleTexts.push({ text: line, x: PAD, y: Math.round(y), size: TITLE_SIZE, kind: 'title' })
    y += TITLE_SIZE * 1.12
  }
  y += titleBodyLines.length ? 8 * S : 0
  for (const line of titleBodyLines) {
    layout.titleTexts.push({ text: line, x: PAD, y: Math.round(y), size: TITLE_BODY_SIZE, kind: 'titleBody' })
    y += TITLE_BODY_SIZE * 1.35
  }
  layout.accentBar.y = Math.round(y + 10 * S)
  const titleBottom = y + 26 * S
  layout.scrimBottom = Math.round(titleBottom + 40 * S)
  layout.titleZone = { x: 0, y: 0, w: width, h: layout.scrimBottom }

  // ── credit (bottom, reserved before cards are budgeted). The credit was the one unwrapped
  // text on the canvas — a long masthead name clipped the right edge; it now ellipsizes to fit.
  const credit = opts.credit?.trim()
  const creditH = credit ? CREDIT_SIZE * 1.4 + PAD : PAD
  if (credit) {
    const baseline = Math.round(height - PAD * 0.6)
    layout.creditText = {
      text: ellipsizeToWidth(credit.toUpperCase(), innerW, CREDIT_SIZE, 700, CREDIT_LETTER_SPACING),
      x: PAD,
      y: baseline,
      size: CREDIT_SIZE,
      kind: 'credit',
    }
    const zoneTop = Math.round(baseline - CREDIT_SIZE * 1.6)
    layout.creditZone = { x: 0, y: zoneTop, w: width, h: height - zoneTop }
  }

  // ── section cards, budgeted into [cardsTop, cardsBottom]
  const cardsTop = titleBottom + CARD_GAP
  const cardsBottom = height - creditH
  const cardsAvail = cardsBottom - cardsTop
  if (rest.length === 0) return layout
  if (cardsAvail < HEAD_SIZE * 2) {
    layout.droppedSections = rest.map((s) => s.section_name ?? s.headline ?? '?')
    return layout
  }

  const perCard = cardsAvail / rest.length
  const cardInnerW = innerW - CARD_PAD * 2
  const maxBodyLines = Math.max(
    0,
    Math.floor((perCard - CARD_GAP - CARD_PAD * 2 - HEAD_SIZE * 1.2 * 2) / (BODY_SIZE * 1.35)),
  )
  let cy = cardsTop
  for (const section of rest) {
    let headLines = wrapAndClampLines(section.headline ?? section.section_name ?? '', cardInnerW, HEAD_SIZE, 700, 2)
    let bodyLines = wrapAndClampLines(section.body_text ?? '', cardInnerW, BODY_SIZE, 400, maxBodyLines)
    const cardH = (head: string[], body: string[]) =>
      CARD_PAD * 2 + head.length * HEAD_SIZE * 1.2 + (body.length ? 8 * S + body.length * BODY_SIZE * 1.35 : 0)

    // Fit guard: shrink (drop body, then the second head line) rather than overflow the
    // canvas; a section that cannot fit even as a one-line headline is DROPPED and reported,
    // never painted past the bottom edge or over the credit.
    let h = cardH(headLines, bodyLines)
    if (cy + h > cardsBottom && bodyLines.length) {
      bodyLines = []
      h = cardH(headLines, bodyLines)
    }
    if (cy + h > cardsBottom && headLines.length > 1) {
      headLines = headLines.slice(0, 1)
      h = cardH(headLines, bodyLines)
    }
    if (cy + h > cardsBottom) {
      layout.droppedSections.push(section.section_name ?? section.headline ?? '?')
      continue
    }

    const texts: LayoutText[] = []
    let ty = cy + CARD_PAD + HEAD_SIZE
    for (const line of headLines) {
      texts.push({ text: line, x: Math.round(PAD + CARD_PAD), y: Math.round(ty), size: HEAD_SIZE, kind: 'head' })
      ty += HEAD_SIZE * 1.2
    }
    ty += bodyLines.length ? 8 * S : 0
    for (const line of bodyLines) {
      texts.push({ text: line, x: Math.round(PAD + CARD_PAD), y: Math.round(ty), size: BODY_SIZE, kind: 'body' })
      ty += BODY_SIZE * 1.35
    }
    layout.cards.push({ x: PAD, y: Math.round(cy), w: Math.round(innerW), h: Math.round(h), texts })
    cy += Math.max(h + CARD_GAP, perCard)
  }

  return layout
}

/**
 * U4: the text zones as normalized canvas fractions (0–1) for the field prompt's keep-calm
 * guidance — title band, each card, credit strip, top to bottom. Empty when there are no
 * sections (no text zones exist). Pure + exported for tests.
 */
export function reservedTextZones(
  layout: InfographicLayout,
  width: number,
  height: number,
): ReservedTextZone[] {
  const norm = (r: { x: number; y: number; w: number; h: number }): ReservedTextZone => ({
    x: Math.round((r.x / width) * 1000) / 1000,
    y: Math.round((r.y / height) * 1000) / 1000,
    w: Math.round((r.w / width) * 1000) / 1000,
    h: Math.round((r.h / height) * 1000) / 1000,
  })
  const zones: ReservedTextZone[] = []
  if (layout.titleZone.h > 0) zones.push(norm(layout.titleZone))
  for (const card of layout.cards) zones.push(norm(card))
  if (layout.creditZone) zones.push(norm(layout.creditZone))
  return zones
}

/**
 * U5/U2 zone colour: the card/scrim fill derived from the client's brand palette with a WCAG
 * contrast guard — white overlay text must stay readable, so the chosen colour is darkened in
 * steps until white-on-fill clears 4.5:1 (the old fixed `rgba(8,8,8,0.55)` both showed the
 * background through — the collision defect — and ignored the brand). Empty/invalid palette
 * falls back to the near-black house default. Pure + exported for tests.
 */
export function deriveZoneColor(palette: string[] | undefined): string {
  const FALLBACK = '#101014'
  const first = (palette ?? []).find((c) => /^#[0-9a-fA-F]{6}$/.test(c))
  if (!first) return FALLBACK
  let [r, g, b] = [parseInt(first.slice(1, 3), 16), parseInt(first.slice(3, 5), 16), parseInt(first.slice(5, 7), 16)]
  for (let i = 0; i < 12 && contrastWithWhite(r, g, b) < 4.5; i++) {
    // Blend 15% toward black per step — at most ~85% darkened, which passes for any input.
    r = Math.round(r * 0.85)
    g = Math.round(g * 0.85)
    b = Math.round(b * 0.85)
  }
  const hex = (v: number) => v.toString(16).padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

/** WCAG 2.x relative-luminance contrast of white text on the given fill. */
function contrastWithWhite(r: number, g: number, b: number): number {
  const lum = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  const L = 0.2126 * lum(r) + 0.7152 * lum(g) + 0.0722 * lum(b)
  return 1.05 / (L + 0.05)
}

/**
 * Typeset the whole infographic over the text-free field, from the pure layout above.
 * Exported for tests.
 */
export async function overlayInfographicText(
  imageBuffer: Buffer,
  opts: OverlayInfographicOptions,
): Promise<Buffer> {
  const { width, height } = opts
  const sections = opts.graphicStructure.slides_or_sections ?? []
  const accent = pickAccent(opts.palette)

  const base = await sharp(imageBuffer)
    .resize(width, height, { fit: 'cover', position: 'attention' })
    .png()
    .toBuffer()
  if (sections.length === 0) return base

  const layout = computeInfographicLayout(opts)
  if (!opts.creditOnly && layout.droppedSections.length > 0) {
    console.warn(
      `[infographic-image] ${layout.droppedSections.length} section(s) did not fit the ${width}x${height} canvas: ${layout.droppedSections.join(', ')}`,
    )
  }

  const S = layout.scale
  const styleFor = (
    kind: LayoutText['kind'],
  ): { fontWeight: number; color: string; letterSpacing?: number } => {
    switch (kind) {
      case 'title':
        return { fontWeight: 800, color: '#FFFFFF' }
      case 'titleBody':
        return { fontWeight: 400, color: '#F2F2F2' }
      case 'head':
        return { fontWeight: 700, color: '#FFFFFF' }
      case 'body':
        return { fontWeight: 400, color: '#EDEDED' }
      case 'credit':
        return { fontWeight: 700, color: accent, letterSpacing: CREDIT_LETTER_SPACING }
    }
  }

  // Text renders via satori with a bundled font (never tofu); the zone masks, accent bar and
  // card rects stay in the font-free SVG that librsvg rasterizes without any system-font lookup.
  const textItems: AbsoluteTextItem[] = []
  const pushText = (t: LayoutText) => {
    const s = styleFor(t.kind)
    textItems.push({
      text: t.text,
      x: t.x,
      baseline: t.y,
      fontSize: t.size,
      fontWeight: s.fontWeight,
      color: s.color,
      letterSpacing: s.letterSpacing,
    })
  }

  // U2: every text zone gets a FULLY OPAQUE mask in the palette-derived zone colour (U5), so
  // whatever Seedream drew underneath — motifs, gibberish logos — cannot show through where
  // text sits. The background stays visible only in the gutters between zones. The old
  // gradient scrim + rgba(0.55) cards let the art bleed through and collide with the copy.
  const zoneColor = deriveZoneColor(opts.palette)
  const rectParts: string[] = []
  if (layout.titleZone.h > 0 && !opts.creditOnly) {
    rectParts.push(
      `<rect x="0" y="0" width="${width}" height="${layout.titleZone.h}" fill="${zoneColor}"/>`,
    )
  }
  // Everything above the credit — the title band, the accent bar and the section cards — is the
  // composition the graphic no longer needs: the model has already lettered the copy into the image
  // itself. Painting these over it would hide exactly the design the operator asked for.
  if (!opts.creditOnly) {
    for (const t of layout.titleTexts) pushText(t)
    rectParts.push(
      `<rect x="${Math.round(layout.accentBar.x)}" y="${layout.accentBar.y}" width="${Math.round(layout.accentBar.w)}" height="${Math.round(layout.accentBar.h)}" fill="${accent}"/>`,
    )
    for (const card of layout.cards) {
      rectParts.push(
        `<rect x="${Math.round(card.x)}" y="${card.y}" width="${card.w}" height="${card.h}" rx="${Math.round(10 * S)}" fill="${zoneColor}"/>`,
      )
      for (const t of card.texts) pushText(t)
    }
  }
  if (layout.creditZone) {
    rectParts.push(
      `<rect x="0" y="${layout.creditZone.y}" width="${width}" height="${layout.creditZone.h}" fill="${zoneColor}"/>`,
    )
  }
  if (layout.creditText) pushText(layout.creditText)

  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    ${rectParts.join('')}
  </svg>`

  const textLayer = await renderAbsoluteTextLayer(width, height, textItems)
  const composites: sharp.OverlayOptions[] = [{ input: Buffer.from(svg), left: 0, top: 0 }]
  if (textLayer) composites.push({ input: textLayer, left: 0, top: 0 })

  return sharp(base).composite(composites).png().toBuffer()
}
