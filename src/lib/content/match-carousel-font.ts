import { readFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { normalizeFontFamily } from '@/lib/brand/font-file'
import { resolveApprovedCarouselFont } from './carousel-font-registry'
import { registerOverlayFonts, renderTextBox } from './overlay-text-layer'
import type { EditableCarouselBox } from './editable-carousel-manifest'

export interface CarouselFontCandidate {
  family: string
  weight: number
  style: string
  data: Buffer
  source: 'workspace_upload' | 'system_catalog' | 'bundled'
  licensed: boolean
}

export interface CarouselFontMatchAlternative {
  family: string
  weight: number
  score: number
}

export interface CarouselFontMatch {
  family: string
  weight: number
  score: number
  confidence: 'high' | 'medium' | 'low'
  source: 'prompt_reference' | 'visual_match' | 'category_fallback'
  alternatives: CarouselFontMatchAlternative[]
}

const MATCH_WIDTH = 192
const MATCH_HEIGHT = 96

function arrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer
}

function confidence(score: number): CarouselFontMatch['confidence'] {
  if (score >= 0.82) return 'high'
  if (score >= 0.65) return 'medium'
  return 'low'
}

async function sourceMask(params: {
  source: Buffer
  box: EditableCarouselBox
  canvas: { width: number; height: number }
  color?: string
}): Promise<Buffer> {
  const left = Math.max(0, Math.floor(params.box.x * params.canvas.width))
  const top = Math.max(0, Math.floor(params.box.y * params.canvas.height))
  const width = Math.max(1, Math.min(params.canvas.width - left, Math.ceil(params.box.width * params.canvas.width)))
  const height = Math.max(1, Math.min(params.canvas.height - top, Math.ceil(params.box.height * params.canvas.height)))
  const crop = sharp(params.source).resize(params.canvas.width, params.canvas.height, { fit: 'fill' })
    .extract({ left, top, width, height })
  if (params.color && /^#[0-9a-f]{6}$/i.test(params.color)) {
    const rgb = Buffer.from(params.color.slice(1).match(/../g)!.map((value) => Number.parseInt(value, 16)))
    const raw = await crop.removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const mask = Buffer.alloc(raw.info.width * raw.info.height)
    for (let pixel = 0, offset = 0; pixel < mask.length; pixel += 1, offset += raw.info.channels) {
      const distance = Math.sqrt(
        (raw.data[offset] - rgb[0]) ** 2 + (raw.data[offset + 1] - rgb[1]) ** 2 + (raw.data[offset + 2] - rgb[2]) ** 2,
      )
      mask[pixel] = Math.max(0, 255 - Math.round(distance * 2.2))
    }
    return sharp(mask, { raw: { width: raw.info.width, height: raw.info.height, channels: 1 } })
      .threshold(92).trim({ background: '#000000' })
      .resize(MATCH_WIDTH, MATCH_HEIGHT, { fit: 'contain', background: '#000000' }).raw().toBuffer()
  }
  return crop.greyscale().normalize().threshold(170).trim({ background: '#000000' }).resize(MATCH_WIDTH, MATCH_HEIGHT, {
    fit: 'contain', background: '#000000',
  }).raw().toBuffer()
}

async function candidateMask(params: {
  candidate: CarouselFontCandidate
  text: string
  lineCount: number
}): Promise<Buffer> {
  const weight = params.candidate.weight >= 600 ? 700 : 400
  const lines = params.lineCount > 1
    ? splitEvenly(params.text, params.lineCount)
    : [params.text]
  const png = await renderTextBox(900, 450, {
    lines,
    fontSize: Math.max(48, Math.floor(260 / Math.max(1, lines.length))),
    fontWeight: weight,
    color: '#ffffff',
    lineHeight: 1,
    fontFamily: params.candidate.family,
  })
  if (!png) return Buffer.alloc(MATCH_WIDTH * MATCH_HEIGHT)
  return sharp(png).ensureAlpha().extractChannel(3).trim({ background: '#000000' })
    .resize(MATCH_WIDTH, MATCH_HEIGHT, { fit: 'contain', background: '#000000' }).raw().toBuffer()
}

function splitEvenly(text: string, lineCount: number): string[] {
  const words = text.trim().split(/\s+/)
  if (lineCount <= 1 || words.length <= 1) return [text]
  const lines: string[] = []
  let offset = 0
  for (let line = 0; line < lineCount; line += 1) {
    const remainingLines = lineCount - line
    const take = Math.max(1, Math.ceil((words.length - offset) / remainingLines))
    lines.push(words.slice(offset, offset + take).join(' '))
    offset += take
  }
  return lines.filter(Boolean)
}

export function scoreCarouselFontMasks(left: Buffer, right: Buffer): number {
  let intersection = 0
  let leftInk = 0
  let rightInk = 0
  const length = Math.min(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    const a = left[index] >= 128
    const b = right[index] >= 128
    if (a) leftInk += 1
    if (b) rightInk += 1
    if (a && b) intersection += 1
  }
  return (2 * intersection) / Math.max(1, leftInk + rightInk)
}

function promptBonus(family: string, referencedFamily?: string): number {
  if (!referencedFamily) return 0
  return normalizeFontFamily(family) === normalizeFontFamily(referencedFamily) ? 0.05 : 0
}

export async function matchCarouselFont(params: {
  source: Buffer
  box: EditableCarouselBox
  canvas: { width: number; height: number }
  text: string
  lineCount?: number
  color?: string
  referencedFamily?: string
  candidates: CarouselFontCandidate[]
}): Promise<CarouselFontMatch | null> {
  if (!params.text.trim() || params.candidates.length === 0) return null
  registerOverlayFonts(params.candidates.filter((item) => item.licensed).map((candidate) => ({
    name: candidate.family,
    data: arrayBuffer(candidate.data),
    weight: candidate.weight >= 600 ? 700 as const : 400 as const,
  })))
  const observed = await sourceMask(params)
  const ranked = []
  for (const candidate of params.candidates.filter((item) => item.licensed)) {
    const rendered = await candidateMask({ candidate, text: params.text, lineCount: params.lineCount ?? 1 })
    const silhouette = scoreCarouselFontMasks(observed, rendered)
    const score = Math.min(1, silhouette * 0.95 + promptBonus(candidate.family, params.referencedFamily))
    ranked.push({ family: candidate.family, weight: candidate.weight, score })
  }
  ranked.sort((left, right) => right.score - left.score || left.family.localeCompare(right.family))
  const winner = ranked[0]
  if (!winner) return null
  const referenced = params.referencedFamily
    && normalizeFontFamily(winner.family) === normalizeFontFamily(params.referencedFamily)
  return {
    ...winner,
    confidence: confidence(winner.score),
    source: referenced ? 'prompt_reference' : winner.score >= 0.65 ? 'visual_match' : 'category_fallback',
    alternatives: ranked.slice(1, 4),
  }
}

export async function loadCarouselFontCandidates(params: {
  category: 'condensed_sans' | 'sans' | 'serif' | 'monospace'
}): Promise<CarouselFontCandidate[]> {
  const requested = params.category === 'condensed_sans' ? 'Bebas Neue' : 'Montserrat'
  const role = params.category === 'condensed_sans' || params.category === 'serif' ? 'heading' : 'body'
  const font = resolveApprovedCarouselFont(requested, role)
  const data = await readFile(path.join(process.cwd(), 'public/fonts/carousel', font.file))
  return [{
    family: font.family,
    weight: font.weight,
    style: 'normal',
    data,
    source: 'bundled',
    licensed: true,
  }]
}
