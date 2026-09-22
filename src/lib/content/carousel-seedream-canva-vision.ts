import sharp from 'sharp'
import { z } from 'zod'

import {
  callOpenRouterVision,
  GEMINI_FLASH_LATEST_MODEL,
  parseAIResponse,
} from '@/lib/ai/openrouter'
import type { CarouselCopyrightFlag, SeedreamTextKeptAsImageReason } from './carousel-seedream-canva'

/** Canva-available Google Fonts the text pass may choose from. */
export const SEEDREAM_CANVA_FONT_FAMILIES = [
  'Inter', 'Plus Jakarta Sans', 'Figtree', 'Manrope', 'Outfit', 'Urbanist', 'DM Sans', 'Poppins',
  'Montserrat', 'Lexend', 'Onest', 'Albert Sans', 'Red Hat Display', 'Sora', 'Bebas Neue', 'Oswald',
  'Anton', 'Archivo', 'Barlow Condensed', 'Playfair Display', 'Lora', 'Merriweather', 'DM Serif Display',
] as const

const hex = z.string().regex(/^#[0-9a-f]{6}$/i)

async function visionImage(buffer: Buffer) {
  const image = await sharp(buffer)
    .resize({ width: 864, height: 1080, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 86 })
    .toBuffer()
  return { base64: image.toString('base64'), mimeType: 'image/jpeg' }
}

const COPYRIGHT_SYSTEM = `You check finished social-media carousel slides for imagery an image model may refuse to edit for copyright or trademark reasons.

Flag ONLY pictures (drawn, printed, or photographed) of:
- characters, mascots, or symbols owned by a film, TV, anime, comic, game, or toy franchise (e.g. a pirate skull from One Piece, Totoro, Deadpool's mask);
- a company brand logo that is a main subject of the artwork (e.g. printed on a product the slide is about).

Do NOT flag:
- any words in the slide copy, even if they name a show or brand;
- the publisher's own logo (for example "A47 news ai");
- small incidental signage in a documentary photo of a real place or event;
- real people;
- generic shapes, stars, question marks, or objects with no franchise identity.

Return JSON only: {"flags":[{"label":"One Piece pirate skull on shirt 2","reason":"franchise emblem","box_2d":[ymin,xmin,ymax,xmax]}]}
box_2d uses 0-1000 coordinates of the whole slide and must tightly contain the flagged picture. Label must be short plain English naming the thing and where it is. Return {"flags":[]} when nothing qualifies.`

const copyrightResponseSchema = z.object({
  flags: z.array(z.object({
    label: z.string().min(1),
    reason: z.string().optional(),
    box_2d: z.array(z.number()).length(4),
  })).default([]),
})

/** Gemini `box_2d` ([ymin, xmin, ymax, xmax] on 0-1000) → normalized box, or null when unusable. */
export function geminiBoxToNormalized(box: number[]): CarouselCopyrightFlag['box'] | null {
  const [ymin, xmin, ymax, xmax] = box.map((value) => Math.max(0, Math.min(1000, value)) / 1000)
  const width = xmax - xmin
  const height = ymax - ymin
  if (!(width > 0.005) || !(height > 0.005)) return null
  return {
    x: Number(xmin.toFixed(4)),
    y: Number(ymin.toFixed(4)),
    width: Number(width.toFixed(4)),
    height: Number(height.toFixed(4)),
  }
}

export function parseCopyrightFlags(raw: unknown): CarouselCopyrightFlag[] {
  const parsed = copyrightResponseSchema.safeParse(raw)
  if (!parsed.success) throw new Error('Copyright check returned an invalid response')
  return parsed.data.flags.slice(0, 16).flatMap((flag) => {
    const box = geminiBoxToNormalized(flag.box_2d)
    return box
      ? [{ label: flag.label.trim().slice(0, 160), reason: (flag.reason ?? '').trim().slice(0, 300), box }]
      : []
  })
}

export async function checkCarouselSlideCopyright(params: {
  image: Buffer
  position: number
}): Promise<CarouselCopyrightFlag[]> {
  const image = await visionImage(params.image)
  let lastError: unknown = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await callOpenRouterVision(
        COPYRIGHT_SYSTEM,
        [image],
        `Check slide ${params.position}. Return the JSON object only.`,
        {
          temperature: 0,
          maxTokens: 2_000,
          timeout: 60_000,
          model: GEMINI_FLASH_LATEST_MODEL,
          responseFormat: { type: 'json_object' },
        },
      )
      return parseCopyrightFlags(parseAIResponse(raw))
    } catch (error) {
      lastError = error
    }
  }
  throw lastError ?? new Error('Copyright check failed')
}

export type SeedreamLayerDescriptor = {
  zIndex: number
  name?: string
  description?: string
  box: [number, number, number, number]
}

const textRunSchema = z.object({ text: z.string().min(1), color: hex })
const textLayerSchema = z.object({
  z: z.number().int().positive(),
  kind: z.enum(['text', 'image']),
  font: z.string().optional(),
  weight: z.number().int().min(100).max(900).optional(),
  italic: z.boolean().optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
  lines: z.array(z.array(textRunSchema).min(1)).optional(),
  on_shape: z.boolean().optional(),
  reason: z.string().optional(),
})
const textAnalysisSchema = z.object({ layers: z.array(textLayerSchema).default([]) })

export type SeedreamTextLayerSpec = {
  zIndex: number
  fontFamily: string
  fontWeight: number
  align: 'left' | 'center' | 'right'
  lines: Array<Array<{ text: string; color: string }>>
  /** The letters sit on a plain box in the same layer; the box is rebuilt as a Canva shape. */
  onShape?: boolean
}

export function parseSeedreamTextAnalysis(raw: unknown, layerIndexes: Set<number>): Map<number, SeedreamTextLayerSpec> {
  const parsed = textAnalysisSchema.safeParse(raw)
  if (!parsed.success) throw new Error('Text layer analysis returned an invalid response')
  const families = new Map(SEEDREAM_CANVA_FONT_FAMILIES.map((family) => [family.toLocaleLowerCase(), family]))
  const specs = new Map<number, SeedreamTextLayerSpec>()
  for (const layer of parsed.data.layers) {
    if (layer.kind !== 'text' || !layerIndexes.has(layer.z) || !layer.lines?.length) continue
    specs.set(layer.z, {
      zIndex: layer.z,
      fontFamily: families.get((layer.font ?? '').trim().toLocaleLowerCase()) ?? 'Inter',
      fontWeight: Math.round((layer.weight ?? 400) / 100) * 100,
      align: layer.align ?? 'left',
      lines: layer.lines,
      ...(layer.on_shape ? { onShape: true } : {}),
    })
  }
  return specs
}

/** Image layers the model says carry words; logos and plain graphics are pictures by nature. */
export function parseSeedreamTextKeptAsImage(raw: unknown, layerIndexes: Set<number>): SeedreamTextKeptAsImageReason[] {
  const parsed = textAnalysisSchema.safeParse(raw)
  if (!parsed.success) return []
  return parsed.data.layers.flatMap((layer): SeedreamTextKeptAsImageReason[] => {
    if (layer.kind !== 'image' || !layerIndexes.has(layer.z)) return []
    if (layer.reason === 'text_on_shape') return ['text_on_shape']
    if (layer.reason === 'stylised_text') return ['stylised_text']
    return []
  })
}

export type SeedreamTextAnalysis = {
  specs: Map<number, SeedreamTextLayerSpec>
  keptAsImage: SeedreamTextKeptAsImageReason[]
}

const TEXT_SYSTEM = `You turn image layers split from a finished carousel slide into Canva-editable text where that is safe.

For each LAYER decide kind:
- "text" when the layer is lettering a reader reads as words: a headline, one line of a headline, body copy, a label, a date. A light drop shadow, thin outline or soft glow is fine; Canva shows the letters without that effect.
  - When the letters sit on a plain single-colour box, pill, badge or highlight in the same layer, it is still "text": add "on_shape":true. Canva rebuilds the box as a shape behind the text.
- "image" for everything else, with a reason:
  - "logo" for logos and brand wordmarks (always image).
  - "text_on_shape" when the letters sit on a box that is NOT one flat colour (gradient, photo, texture, torn paper, odd outline).
  - "stylised_text" when the letters are 3D, extruded, textured, distorted or set on a curve.
  - "graphic" for photos, icons, shapes and lines without words.

For text layers give the exact wording broken into the visual lines as shown, each line as colour runs, plus the closest font from this list: ${SEEDREAM_CANVA_FONT_FAMILIES.join(', ')}. Match letter shapes carefully (look at a, g, y, t, 1, R). Give weight (100-900) and alignment.

Return JSON only: {"layers":[{"z":1,"kind":"image","reason":"graphic"},{"z":5,"kind":"text","font":"Inter","weight":700,"align":"left","lines":[[{"text":"Hello ","color":"#1a1a1a"},{"text":"world","color":"#d14141"}]]},{"z":6,"kind":"text","on_shape":true,"font":"Montserrat","weight":700,"align":"center","lines":[[{"text":"22 September 2026","color":"#ffffff"}]]}]}`

export async function analyseSeedreamTextLayers(params: {
  image: Buffer
  canvas: { width: number; height: number }
  layers: SeedreamLayerDescriptor[]
}): Promise<SeedreamTextAnalysis> {
  if (params.layers.length === 0) return { specs: new Map(), keptAsImage: [] }
  const image = await visionImage(params.image)
  const layerList = [
    `Slide canvas: ${params.canvas.width}x${params.canvas.height}px. Boxes are [x1,y1,x2,y2] in those pixels.`,
    ...params.layers.map((layer) => (
      `LAYER z=${layer.zIndex} name=${JSON.stringify(layer.name ?? '')} box=${JSON.stringify(layer.box)} description=${JSON.stringify((layer.description ?? '').slice(0, 240))}`
    )),
  ].join('\n')
  let lastError: unknown = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await callOpenRouterVision(
        TEXT_SYSTEM,
        [image],
        `${layerList}\n\nReturn the JSON object only.`,
        {
          temperature: 0,
          maxTokens: 5_000,
          timeout: 90_000,
          model: GEMINI_FLASH_LATEST_MODEL,
          responseFormat: { type: 'json_object' },
        },
      )
      const parsed = parseAIResponse(raw)
      const layerIndexes = new Set(params.layers.map((layer) => layer.zIndex))
      return {
        specs: parseSeedreamTextAnalysis(parsed, layerIndexes),
        keptAsImage: parseSeedreamTextKeptAsImage(parsed, layerIndexes),
      }
    } catch (error) {
      lastError = error
    }
  }
  throw lastError ?? new Error('Text layer analysis failed')
}

export type SeedreamStoredCopyField = { field: string; value: string }

function copyTokens(value: string): string[] {
  return value.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/).filter(Boolean)
}

/** The layer's own line breaks and colours, re-applied to the stored words. */
function applyStoredWords(spec: SeedreamTextLayerSpec, value: string): SeedreamTextLayerSpec {
  const readLines = spec.lines.map((line) => {
    const words: Array<{ text: string; color: string }> = []
    let pending = ''
    let pendingColor = line[0]?.color ?? '#000000'
    for (const run of line) {
      for (const char of run.text) {
        if (/\s/.test(char)) {
          if (pending) words.push({ text: pending, color: pendingColor })
          pending = ''
        } else {
          if (!pending) pendingColor = run.color
          pending += char
        }
      }
    }
    if (pending) words.push({ text: pending, color: pendingColor })
    return words
  }).filter((words) => words.length > 0)
  const readWords = readLines.flat()
  const letters = readWords.map((word) => word.text).join('').replace(/[^\p{L}]/gu, '')
  const upper = letters.length > 0 && letters === letters.toLocaleUpperCase() && letters !== letters.toLocaleLowerCase()
  const stored = (upper ? value.toLocaleUpperCase() : value).trim().split(/\s+/).filter(Boolean)
  if (stored.length === 0 || readWords.length === 0) return spec

  const lineCount = Math.min(readLines.length, stored.length)
  const counts: number[] = []
  let readSeen = 0
  let placed = 0
  for (let index = 0; index < lineCount; index += 1) {
    readSeen += readLines[index].length
    const end = index === lineCount - 1
      ? stored.length
      : Math.min(stored.length - (lineCount - index - 1), Math.max(placed + 1, Math.round((readSeen / readWords.length) * stored.length)))
    counts.push(end - placed)
    placed = end
  }

  let wordIndex = 0
  const lines = counts.map((count) => {
    const runs: Array<{ text: string; color: string }> = []
    for (let offset = 0; offset < count; offset += 1) {
      const color = readWords[Math.min(readWords.length - 1, Math.floor((wordIndex * readWords.length) / stored.length))].color
      const text = `${stored[wordIndex]}${offset < count - 1 ? ' ' : ''}`
      const last = runs.at(-1)
      if (last && last.color === color) last.text += text
      else runs.push({ text, color })
      wordIndex += 1
    }
    return runs
  })
  return { ...spec, lines }
}

/** Longest in-order run of shared words; tolerates a word Gemini misread or skipped. */
function commonWordCount(left: string[], right: string[]): number {
  let previous = new Array<number>(right.length + 1).fill(0)
  for (const word of left) {
    const current = new Array<number>(right.length + 1).fill(0)
    for (let index = 0; index < right.length; index += 1) {
      current[index + 1] = word === right[index]
        ? previous[index] + 1
        : Math.max(previous[index + 1], current[index])
    }
    previous = current
  }
  return previous[right.length]
}

type CopyWindow = { field: string; start: number; end: number; score: number; value: string }

/** Every stretch of each stored field that this layer could be showing, best first. */
function copyWindows(read: string[], copy: SeedreamStoredCopyField[], minimumOverlap: number): CopyWindow[] {
  const slack = Math.ceil(read.length * 0.2)
  return copy.flatMap((field) => {
    const words = field.value.trim().split(/\s+/).filter(Boolean)
    const normalized = words.map((word) => copyTokens(word).join(' '))
    const windows: CopyWindow[] = []
    for (let length = Math.max(1, read.length - slack); length <= Math.min(words.length, read.length + slack); length += 1) {
      for (let start = 0; start + length <= words.length; start += 1) {
        const score = commonWordCount(read, normalized.slice(start, start + length)) / Math.max(read.length, length)
        if (score >= minimumOverlap) {
          windows.push({ field: field.field, start, end: start + length, score, value: words.slice(start, start + length).join(' ') })
        }
      }
    }
    return windows
  }).sort((left, right) => right.score - left.score || (right.end - right.start) - (left.end - left.start))
}

/**
 * Editable text uses the slide's stored copy, never words read back from pixels. Gemini only says
 * which layers are plain lettering and how they look. Seedream often splits a headline into one
 * layer per line, so each layer binds to the stretch of a stored field it shows, and one field can
 * feed several layers as long as their stretches do not overlap. A layer that matches none stays a
 * picture.
 */
export function bindSeedreamTextToStoredCopy(
  specs: Map<number, SeedreamTextLayerSpec>,
  copy: SeedreamStoredCopyField[],
  minimumOverlap = 0.6,
): Map<number, SeedreamTextLayerSpec> {
  const layers = [...specs.values()].map((spec) => ({
    spec,
    read: spec.lines.flatMap((line) => line.map((run) => run.text).join('').split(/\s+/))
      .map((word) => copyTokens(word).join(' '))
      .filter(Boolean),
  })).filter((layer) => layer.read.length > 0)
  // Bigger layers claim their words first, so a one-word line cannot take a word out of the body.
  layers.sort((left, right) => right.read.length - left.read.length)
  const claimed = new Map<string, Array<[number, number]>>()
  const bound = new Map<number, SeedreamTextLayerSpec>()
  for (const layer of layers) {
    const window = copyWindows(layer.read, copy, minimumOverlap).find((candidate) => (
      !(claimed.get(candidate.field) ?? []).some(([start, end]) => candidate.start < end && start < candidate.end)
    ))
    if (!window) continue
    claimed.set(window.field, [...(claimed.get(window.field) ?? []), [window.start, window.end]])
    bound.set(layer.spec.zIndex, applyStoredWords(layer.spec, window.value))
  }
  return bound
}
