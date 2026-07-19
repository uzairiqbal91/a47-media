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
 * wrong digit ("2.1%" → "21%"). Same philosophy as `render-native-graphic.ts`: "the words
 * are drawn by the overlay, never by the model."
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
import { INFOGRAPHIC_FIELD_PROMPT } from '@/lib/ai/infographic-prompts'
import { SEEDREAM_MODEL } from '@/lib/ai/ai-image-models'
import { generateSingleImage } from '@/lib/ai/seedream'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { wrapText, pickAccent } from '@/lib/content/overlay-slide-text'
import { renderAbsoluteTextLayer, type AbsoluteTextItem } from '@/lib/content/overlay-text-layer'
import { ASPECT_RATIO_DIMENSIONS } from '@/lib/wizard/format-config'
import { classifyImageRenderError, isSeedreamModerationError, reportSlideRenderFailure } from '@/lib/content/image-render-telemetry'
import type { GraphicStructure } from '@/types/database'

// Re-exported for existing importers (the infographic-image test) that referenced it here before
// #347 moved the classifier + moderation check into the shared telemetry module.
export { isSeedreamModerationError } from '@/lib/content/image-render-telemetry'

export type InfographicRefTier = 'uploaded' | 'scraped' | 'none'

export interface InfographicRenderSuccess {
  ok: true
  imageUrl: string
  storagePath: string
  model: string
  refTier: InfographicRefTier
  promptUsed: string
  mimeType: 'image/png'
}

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
  /** Full storage path inside the `infographics` bucket, e.g. `${runId}/v2.png`. */
  storagePath: string
  /** #369 free-form style guidance (agent runs) / accumulated refine instructions. */
  styleGuidance?: string
}

/** Hard deadlines. `generateSingleImage`'s own worst case (4 attempts × 90s + backoff
 *  ≈ 370s) exceeds every caller's `maxDuration` — without a bound, Vercel could kill the
 *  function AFTER `deduct_credits` committed (the documented deduct-first crash window) and
 *  no refund path would run. The render leg gets 210s and the post-render leg (CDN download
 *  + sharp typesetting + storage upload — the upload has no native timeout) gets 60s, so the
 *  whole render finishes (or THROWS, and callers refund) inside ≤270s of the 300s budget. */
const SEEDREAM_DEADLINE_MS = 210_000
const POSTPROCESS_DEADLINE_MS = 60_000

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
): import('@/types/database').InfographicImageMetadata {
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
  }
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
    serviceClient, uploadClient, storagePath, styleGuidance,
  } = params

  const ratio = ASPECT_RATIO_DIMENSIONS[params.ratio] ? params.ratio : '9:16'
  const dims = ASPECT_RATIO_DIMENSIONS[ratio]

  const brand = await loadBrandIdentity(clientWorkspaceId, serviceClient, { withImageBranding: true })

  const prompt = INFOGRAPHIC_FIELD_PROMPT(
    graphicStructure, newsTitle, newsSummary, ratio,
    brand.paletteDirective || undefined,
    styleGuidance,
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

  let tempUrl: string
  try {
    // Probe-proven contract: exact pixel size string; refs via `image: [urls]`.
    const result = await withDeadline(
      generateSingleImage(
        prompt,
        `${dims.width}x${dims.height}`,
        false,
        undefined,
        brand.referenceImageUrls.length ? brand.referenceImageUrls : undefined,
      ),
      SEEDREAM_DEADLINE_MS,
      'Seedream render',
    )
    tempUrl = result.tempUrl
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (isSeedreamModerationError(message)) {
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
  const postProcessAndUpload = async (): Promise<void> => {
    const res = await fetch(tempUrl, { signal: AbortSignal.timeout(30_000) })
    if (!res.ok) throw new Error(`infographic download failed: ${res.status}`)
    const raw = Buffer.from(await res.arrayBuffer())
    const composed = await overlayInfographicText(raw, {
      graphicStructure,
      width: dims.width,
      height: dims.height,
      palette: brand.palette.length
        ? brand.palette
        : (graphicStructure.design_specs?.color_palette ?? []),
      credit: brand.name,
    })
    // upsert: a failed DB write AFTER a successful upload orphans `v{N}.png`; the retry (same
    // next version) must overwrite that orphan, not 409 on it forever.
    const { error: uploadError } = await uploadClient.storage
      .from('infographics')
      .upload(storagePath, composed, { contentType: 'image/png', upsert: true })
    if (uploadError) throw new Error(`infographic upload failed: ${uploadError.message}`)
  }
  try {
    await withDeadline(postProcessAndUpload(), POSTPROCESS_DEADLINE_MS, 'infographic post-processing')
  } catch (err) {
    await emitFailureTelemetry(err instanceof Error ? err.message : String(err))
    throw err
  }

  const { data: urlData } = uploadClient.storage.from('infographics').getPublicUrl(storagePath)

  return {
    ok: true,
    imageUrl: urlData.publicUrl,
    storagePath,
    model: SEEDREAM_MODEL,
    refTier: brand.referenceTier,
    promptUsed: prompt,
    mimeType: 'image/png',
  }
}

/* ═══════════════════ sharp-side typesetting (the Arm-B overlay) ═══════════════════ */

interface OverlayInfographicOptions {
  graphicStructure: GraphicStructure
  width: number
  height: number
  palette: string[]
  credit?: string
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
  accentBar: { x: number; y: number; w: number; h: number }
  scrimBottom: number
  cards: LayoutCard[]
  creditText: LayoutText | null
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
    accentBar: { x: PAD, y: 0, w: 120 * S, h: 6 * S },
    scrimBottom: 0,
    cards: [],
    creditText: null,
    droppedSections: [],
  }
  if (sections.length === 0) return layout

  const [title, ...rest] = sections

  // ── title block
  const titleLines = wrapText(title.headline ?? title.section_name ?? '', innerW, TITLE_SIZE, 0.56).slice(0, 3)
  const titleBodyLines = wrapText(title.body_text ?? '', innerW, TITLE_BODY_SIZE, 0.5).slice(0, 3)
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

  // ── credit (bottom, reserved before cards are budgeted)
  const credit = opts.credit?.trim()
  const creditH = credit ? CREDIT_SIZE * 1.4 + PAD : PAD
  if (credit) {
    layout.creditText = {
      text: credit.toUpperCase(),
      x: PAD,
      y: Math.round(height - PAD * 0.6),
      size: CREDIT_SIZE,
      kind: 'credit',
    }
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
    let headLines = wrapText(section.headline ?? section.section_name ?? '', cardInnerW, HEAD_SIZE, 0.52).slice(0, 2)
    let bodyLines = maxBodyLines > 0 ? wrapText(section.body_text ?? '', cardInnerW, BODY_SIZE, 0.5).slice(0, maxBodyLines) : []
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
  if (layout.droppedSections.length > 0) {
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
        return { fontWeight: 700, color: accent, letterSpacing: 1.5 }
    }
  }

  // Text renders via satori with a bundled font (never tofu); the scrim, accent bar and card rects
  // stay in the font-free SVG that librsvg rasterizes without any system-font lookup.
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

  const rectParts: string[] = []
  for (const t of layout.titleTexts) pushText(t)
  rectParts.push(
    `<rect x="${Math.round(layout.accentBar.x)}" y="${layout.accentBar.y}" width="${Math.round(layout.accentBar.w)}" height="${Math.round(layout.accentBar.h)}" fill="${accent}"/>`,
  )
  for (const card of layout.cards) {
    rectParts.push(
      `<rect x="${Math.round(card.x)}" y="${card.y}" width="${card.w}" height="${card.h}" rx="${Math.round(10 * S)}" fill="rgba(8,8,8,0.55)"/>`,
    )
    for (const t of card.texts) pushText(t)
  }
  if (layout.creditText) pushText(layout.creditText)

  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="topscrim" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="rgba(0,0,0,0.62)"/>
        <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="${width}" height="${layout.scrimBottom}" fill="url(#topscrim)"/>
    ${rectParts.join('')}
  </svg>`

  const textLayer = await renderAbsoluteTextLayer(width, height, textItems)
  const composites: sharp.OverlayOptions[] = [{ input: Buffer.from(svg), left: 0, top: 0 }]
  if (textLayer) composites.push({ input: textLayer, left: 0, top: 0 })

  return sharp(base).composite(composites).png().toBuffer()
}
