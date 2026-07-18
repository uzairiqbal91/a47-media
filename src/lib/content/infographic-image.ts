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
import { ASPECT_RATIO_DIMENSIONS } from '@/lib/wizard/format-config'
import type { GraphicStructure } from '@/types/database'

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
  /** #369 free-form style guidance (agent runs). */
  styleGuidance?: string
}

/** The moderation-error family thrown by `generateSingleImage` as `Seedream API error 400: …`.
 *  BytePlus moderation codes all carry a "Sensitive"/"risk" marker (e.g.
 *  InputTextSensitiveContentDetected, OutputImageSensitiveContentDetected,
 *  InputImageSensitiveContentDetected); plain parameter errors do not. */
export function isSeedreamModerationError(message: string): boolean {
  return /sensitive|content.?risk|moderation|IPInfringement/i.test(message) && /400|Sensitive|risk/i.test(message)
}

/**
 * Render one infographic: brand load → field prompt → Seedream (refs) → text overlay → upload.
 *
 * Error contract (R8): moderation rejections return a typed `{ ok: false, kind: 'moderation' }`
 * result; EVERY other failure (generation, download, overlay, upload) THROWS so callers can
 * refund — the wizard's billing contract is refund-on-every-post-deduct-failure.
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

  let tempUrl: string
  try {
    // Probe-proven contract: exact pixel size string; refs via `image: [urls]`.
    const result = await generateSingleImage(
      prompt,
      `${dims.width}x${dims.height}`,
      false,
      undefined,
      brand.referenceImageUrls.length ? brand.referenceImageUrls : undefined,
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
    throw err
  }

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

  const { error: uploadError } = await uploadClient.storage
    .from('infographics')
    .upload(storagePath, composed, { contentType: 'image/png', upsert: false })
  if (uploadError) throw new Error(`infographic upload failed: ${uploadError.message}`)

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

const DEFAULT_ACCENT = '#B8451E'

interface OverlayInfographicOptions {
  graphicStructure: GraphicStructure
  width: number
  height: number
  palette: string[]
  credit?: string
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** Rough word-wrap for SVG text (no text measuring in sharp) — same approach as
 *  `overlay-slide-text.ts`. `charFactor` ≈ avg glyph width / font size. */
function wrapText(text: string, maxWidth: number, fontSize: number, charFactor: number): string[] {
  const clean = text.trim().replace(/\s+/g, ' ')
  if (!clean) return []
  const charsPerLine = Math.max(1, Math.floor(maxWidth / (fontSize * charFactor)))
  const words = clean.split(' ')
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    const test = current ? `${current} ${word}` : word
    if (test.length > charsPerLine && current) {
      lines.push(current)
      current = word
    } else {
      current = test
    }
  }
  if (current) lines.push(current)
  return lines
}

function pickAccent(palette: string[] | undefined): string {
  for (const c of palette ?? []) {
    if (/^#[0-9a-fA-F]{6}$/.test(c)) {
      const r = parseInt(c.slice(1, 3), 16)
      const g = parseInt(c.slice(3, 5), 16)
      const b = parseInt(c.slice(5, 7), 16)
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
      if (lum > 40 && lum < 235) return c
    }
  }
  return DEFAULT_ACCENT
}

/**
 * Typeset the whole infographic over the text-free field: first section as the title block,
 * remaining sections as translucent cards evenly stacked down the canvas, credit line at the
 * bottom. Deterministic layout — line counts are budgeted per section so dense storyboards
 * truncate gracefully instead of overflowing. Exported for tests.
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

  // All metrics scale off the canvas width (the probe dims are 2160-wide portrait / 2880+ landscape).
  const S = width / 1080
  const PAD = 64 * S
  const innerW = width - PAD * 2
  const TITLE_SIZE = 64 * S
  const TITLE_BODY_SIZE = 30 * S
  const HEAD_SIZE = 40 * S
  const BODY_SIZE = 26 * S
  const CREDIT_SIZE = 22 * S
  const CARD_PAD = 28 * S
  const CARD_GAP = 24 * S

  const [title, ...rest] = sections
  let svgParts: string[] = []

  // ── title block (top, over a top-down scrim)
  const titleLines = wrapText(title.headline ?? title.section_name ?? '', innerW, TITLE_SIZE, 0.56).slice(0, 3)
  const titleBodyLines = wrapText(title.body_text ?? '', innerW, TITLE_BODY_SIZE, 0.5).slice(0, 3)
  let y = PAD + TITLE_SIZE
  const titleAttrs = `font-family="Georgia, 'DejaVu Serif', 'Times New Roman', serif" font-size="${TITLE_SIZE}" font-weight="800" fill="#FFFFFF"`
  for (const line of titleLines) {
    svgParts.push(`<text x="${PAD}" y="${Math.round(y)}" ${titleAttrs}>${escapeXml(line)}</text>`)
    y += TITLE_SIZE * 1.12
  }
  y += titleBodyLines.length ? 8 * S : 0
  const titleBodyAttrs = `font-family="'Helvetica Neue', Arial, 'DejaVu Sans', sans-serif" font-size="${TITLE_BODY_SIZE}" font-weight="400" fill="#F2F2F2"`
  for (const line of titleBodyLines) {
    svgParts.push(`<text x="${PAD}" y="${Math.round(y)}" ${titleBodyAttrs}>${escapeXml(line)}</text>`)
    y += TITLE_BODY_SIZE * 1.35
  }
  svgParts.push(`<rect x="${PAD}" y="${Math.round(y + 10 * S)}" width="${Math.round(120 * S)}" height="${Math.round(6 * S)}" fill="${accent}"/>`)
  const titleBottom = y + 26 * S

  // ── section cards, evenly budgeted over the remaining canvas
  const creditH = opts.credit?.trim() ? CREDIT_SIZE * 1.4 + PAD : PAD
  const cardsTop = titleBottom + CARD_GAP
  const cardsAvail = height - cardsTop - creditH
  const headAttrs = `font-family="'Helvetica Neue', Arial, 'DejaVu Sans', sans-serif" font-size="${HEAD_SIZE}" font-weight="700" fill="#FFFFFF"`
  const bodyAttrs = `font-family="'Helvetica Neue', Arial, 'DejaVu Sans', sans-serif" font-size="${BODY_SIZE}" font-weight="400" fill="#EDEDED"`

  if (rest.length > 0 && cardsAvail > HEAD_SIZE * 2) {
    const perCard = cardsAvail / rest.length
    const cardInnerW = innerW - CARD_PAD * 2
    // Budget body lines so the card never overflows its slot.
    const maxBodyLines = Math.max(
      0,
      Math.floor((perCard - CARD_GAP - CARD_PAD * 2 - HEAD_SIZE * 1.2 * 2) / (BODY_SIZE * 1.35)),
    )
    let cy = cardsTop
    for (const section of rest) {
      const headLines = wrapText(section.headline ?? section.section_name ?? '', cardInnerW, HEAD_SIZE, 0.52).slice(0, 2)
      const bodyLines = maxBodyLines > 0 ? wrapText(section.body_text ?? '', cardInnerW, BODY_SIZE, 0.5).slice(0, maxBodyLines) : []
      const cardH =
        CARD_PAD * 2 + headLines.length * HEAD_SIZE * 1.2 + (bodyLines.length ? 8 * S + bodyLines.length * BODY_SIZE * 1.35 : 0)
      svgParts.push(
        `<rect x="${PAD}" y="${Math.round(cy)}" width="${Math.round(innerW)}" height="${Math.round(cardH)}" rx="${Math.round(10 * S)}" fill="rgba(8,8,8,0.55)"/>`,
      )
      let ty = cy + CARD_PAD + HEAD_SIZE
      for (const line of headLines) {
        svgParts.push(`<text x="${Math.round(PAD + CARD_PAD)}" y="${Math.round(ty)}" ${headAttrs}>${escapeXml(line)}</text>`)
        ty += HEAD_SIZE * 1.2
      }
      ty += bodyLines.length ? 8 * S : 0
      for (const line of bodyLines) {
        svgParts.push(`<text x="${Math.round(PAD + CARD_PAD)}" y="${Math.round(ty)}" ${bodyAttrs}>${escapeXml(line)}</text>`)
        ty += BODY_SIZE * 1.35
      }
      cy += Math.max(cardH + CARD_GAP, perCard)
    }
  }

  // ── credit
  if (opts.credit?.trim()) {
    const creditAttrs = `font-family="'Helvetica Neue', Arial, 'DejaVu Sans', sans-serif" font-size="${CREDIT_SIZE}" font-weight="700" letter-spacing="1.5" fill="${accent}"`
    svgParts.push(
      `<text x="${PAD}" y="${Math.round(height - PAD * 0.6)}" ${creditAttrs}>${escapeXml(opts.credit.trim().toUpperCase())}</text>`,
    )
  }

  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="topscrim" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="rgba(0,0,0,0.62)"/>
        <stop offset="100%" stop-color="rgba(0,0,0,0)"/>
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="${width}" height="${Math.round(titleBottom + 40 * S)}" fill="url(#topscrim)"/>
    ${svgParts.join('')}
  </svg>`

  return sharp(base)
    .composite([{ input: Buffer.from(svg), left: 0, top: 0 }])
    .png()
    .toBuffer()
}
