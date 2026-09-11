import sharp from 'sharp'
import { registerOverlayFonts, renderTextBox } from './overlay-text-layer'
import { scoreCarouselFontMasks, type CarouselFontCandidate, type CarouselFontMatch } from './match-carousel-font'
import type { EditableCarouselBox } from './editable-carousel-manifest'

const MIN_FONT_MATCH_SCORE = 0.65
const MIN_LAYOUT_SIMILARITY = 0.78

export interface CarouselTextReconstruction {
  mode: 'editable_reconstruction' | 'visual_fallback'
  lines: string[]
  fontFamily: string
  fontWeight: number
  fontSizePx: number
  lineHeight: number
  letterSpacingEm: number
  align: 'left' | 'center' | 'right'
  fontMatchScore: number
  layoutSimilarity: number
  reasonCodes: string[]
}

interface LineComponent {
  text?: string
  box: EditableCarouselBox
  lineCount?: number
}

function normalizedWords(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

export function recoverCarouselHeadlineLines(params: {
  canonicalText: string
  components: LineComponent[]
}): { status: 'resolved'; lines: string[] } | { status: 'unresolved'; reasonCode: string } {
  const ordered = [...params.components]
    .filter((component) => component.text?.trim())
    .sort((left, right) => left.box.y - right.box.y || left.box.x - right.box.x)
  if (ordered.some((component) => (component.lineCount ?? 1) > 1 && !component.text!.includes('\n'))) {
    return { status: 'unresolved', reasonCode: 'headline_line_structure_unresolved' }
  }
  const lines = ordered.flatMap((component) => component.text!.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
  if (lines.length > 0 && normalizedWords(lines.join(' ')) === normalizedWords(params.canonicalText)) {
    return { status: 'resolved', lines }
  }
  return { status: 'unresolved', reasonCode: 'headline_line_structure_unresolved' }
}

export function decideCarouselTextReconstruction(params: {
  lines: string[]
  fontMatchScore: number
  layoutSimilarity: number
  fontAvailable: boolean
  insideSafeArea: boolean
}): { mode: CarouselTextReconstruction['mode']; reasonCodes: string[] } {
  const reasonCodes: string[] = []
  if (params.lines.length === 0) reasonCodes.push('headline_line_structure_unresolved')
  if (params.fontMatchScore < MIN_FONT_MATCH_SCORE) reasonCodes.push('headline_font_match_low')
  if (params.layoutSimilarity < MIN_LAYOUT_SIMILARITY) reasonCodes.push('headline_layout_similarity_low')
  if (!params.fontAvailable) reasonCodes.push('headline_font_unavailable')
  if (!params.insideSafeArea) reasonCodes.push('headline_outside_safe_area')
  return { mode: reasonCodes.length === 0 ? 'editable_reconstruction' : 'visual_fallback', reasonCodes }
}

function arrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer
}

async function alphaMask(bytes: Buffer, width: number, height: number): Promise<Buffer> {
  return sharp(bytes).ensureAlpha().resize(width, height, { fit: 'fill' }).extractChannel(3).raw().toBuffer()
}

function maskBounds(mask: Buffer, width: number, height: number) {
  let left = width
  let top = height
  let right = -1
  let bottom = -1
  for (let index = 0; index < mask.length; index += 1) {
    if (mask[index] < 64) continue
    const x = index % width
    const y = Math.floor(index / width)
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  return right < left ? null : { left, top, right, bottom }
}

function boundsSimilarity(left: ReturnType<typeof maskBounds>, right: ReturnType<typeof maskBounds>, width: number, height: number) {
  if (!left || !right) return 0
  const error = (
    Math.abs(left.left - right.left) / width
    + Math.abs(left.right - right.right) / width
    + Math.abs(left.top - right.top) / height
    + Math.abs(left.bottom - right.bottom) / height
  ) / 4
  return Math.max(0, 1 - error * 4)
}

export async function evaluateCarouselTextReconstruction(params: {
  sourceLayer: Buffer
  box: EditableCarouselBox
  canvas: { width: number; height: number }
  canonicalText: string
  components: LineComponent[]
  fontMatch: CarouselFontMatch
  candidates: CarouselFontCandidate[]
  requestedFontSizePx: number
  lineHeight: number
  letterSpacingEm: number
  align: 'left' | 'center' | 'right'
  insideSafeArea: boolean
}): Promise<CarouselTextReconstruction> {
  const recovered = recoverCarouselHeadlineLines({
    canonicalText: params.canonicalText,
    components: params.components,
  })
  const rankedMatches = [
    { family: params.fontMatch.family, weight: params.fontMatch.weight, score: params.fontMatch.score },
    ...params.fontMatch.alternatives,
  ]
  const candidates = rankedMatches.flatMap((ranked) => {
    const candidate = params.candidates.find((item) =>
      item.licensed
      && item.family.toLocaleLowerCase() === ranked.family.toLocaleLowerCase()
      && item.weight === ranked.weight,
    ) ?? params.candidates.find((item) =>
      item.licensed && item.family.toLocaleLowerCase() === ranked.family.toLocaleLowerCase(),
    )
    return candidate ? [{ candidate, fontMatchScore: ranked.score }] : []
  })
  const lines = recovered.status === 'resolved' ? recovered.lines : []
  if (candidates.length === 0 || recovered.status === 'unresolved') {
    const decision = decideCarouselTextReconstruction({
      lines,
      fontMatchScore: params.fontMatch.score,
      layoutSimilarity: 0,
      fontAvailable: candidates.length > 0,
      insideSafeArea: params.insideSafeArea,
    })
    return {
      mode: 'visual_fallback', lines, fontFamily: params.fontMatch.family,
      fontWeight: params.fontMatch.weight, fontSizePx: params.requestedFontSizePx,
      lineHeight: params.lineHeight, letterSpacingEm: params.letterSpacingEm, align: params.align,
      fontMatchScore: params.fontMatch.score, layoutSimilarity: 0,
      reasonCodes: [...new Set([
        ...(recovered.status === 'unresolved' ? [recovered.reasonCode] : []),
        ...decision.reasonCodes,
      ])],
    }
  }

  registerOverlayFonts(candidates.map(({ candidate }) => ({
    name: candidate.family,
    data: arrayBuffer(candidate.data),
    weight: candidate.weight >= 600 ? 700 as const : 400 as const,
  })))
  const width = Math.max(32, Math.round(params.box.width * params.canvas.width))
  const height = Math.max(24, Math.round(params.box.height * params.canvas.height))
  const source = await alphaMask(params.sourceLayer, width, height)
  const sizes = [0.82, 0.9, 0.96, 1, 1.04, 1.1].map((scale) => Math.max(10, params.requestedFontSizePx * scale))
  const lineHeights = [...new Set([params.lineHeight, 0.95, 1, 1.05])]
  let best = {
    score: 0, fontSizePx: params.requestedFontSizePx, lineHeight: params.lineHeight,
    candidate: candidates[0].candidate, fontMatchScore: candidates[0].fontMatchScore,
  }
  for (const matched of candidates) {
    for (const fontSizePx of sizes) {
      for (const lineHeight of lineHeights) {
        const rendered = await renderTextBox(width, height, {
          lines, fontSize: fontSizePx, fontWeight: matched.candidate.weight, color: '#ffffff',
          textAlign: params.align, lineHeight, letterSpacingEm: params.letterSpacingEm,
          fontFamily: matched.candidate.family,
        })
        if (!rendered) continue
        const candidateMask = await alphaMask(rendered, width, height)
        const overlap = scoreCarouselFontMasks(source, candidateMask)
        const edgeFit = boundsSimilarity(maskBounds(source, width, height), maskBounds(candidateMask, width, height), width, height)
        const score = overlap * 0.8 + edgeFit * 0.2
        if (score > best.score) best = {
          score, fontSizePx, lineHeight,
          candidate: matched.candidate, fontMatchScore: matched.fontMatchScore,
        }
      }
    }
  }
  const decision = decideCarouselTextReconstruction({
    lines,
    fontMatchScore: best.fontMatchScore,
    layoutSimilarity: best.score,
    fontAvailable: true,
    insideSafeArea: params.insideSafeArea,
  })
  return {
    mode: decision.mode, lines, fontFamily: best.candidate.family, fontWeight: best.candidate.weight,
    fontSizePx: best.fontSizePx, lineHeight: best.lineHeight, letterSpacingEm: params.letterSpacingEm,
    align: params.align, fontMatchScore: best.fontMatchScore, layoutSimilarity: best.score,
    reasonCodes: decision.reasonCodes,
  }
}
