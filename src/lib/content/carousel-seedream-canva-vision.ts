import sharp from 'sharp'
import { z } from 'zod'

import {
  callOpenRouterVision,
  FONT_VISION_MODEL,
  GEMINI_FLASH_LATEST_MODEL,
  parseAIResponse,
} from '@/lib/ai/openrouter'
import type { CarouselCopyrightFlag, SeedreamTextKeptAsImageReason } from './carousel-seedream-canva'

/** Canva-available Google Fonts the text pass may choose from. */
export const SEEDREAM_CANVA_FONT_FAMILIES = [
  'Inter', 'Plus Jakarta Sans', 'Figtree', 'Manrope', 'Outfit', 'Urbanist', 'DM Sans', 'Poppins',
  'Montserrat', 'Lexend', 'Onest', 'Albert Sans', 'Red Hat Display', 'Sora', 'Bebas Neue', 'Oswald',
  'Anton', 'Archivo', 'Barlow Condensed', 'Playfair Display', 'Lora', 'Merriweather', 'DM Serif Display',
  'Permanent Marker', 'Caveat', 'Patrick Hand', 'Shadows Into Light', 'Architects Daughter', 'Kalam',
] as const

const hex = z.string().regex(/^#[0-9a-f]{6}$/i)

async function visionImage(buffer: Buffer, width = 864) {
  const image = await sharp(buffer)
    .resize({ width, height: Math.round(width * 1.25), fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: width > 864 ? 92 : 86 })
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
  cap_px: z.number().positive().optional(),
  italic: z.boolean().optional(),
  box: z.array(z.number()).length(4).optional(),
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
  /** Height of the layer's capital letters in canvas pixels, as the model read it off the slide. */
  capHeightPx?: number
  italic?: boolean
  /** Where the letters start and end on the canvas, [x1, y1, x2, y2], as the model read them. */
  inkBox?: [number, number, number, number]
  align: 'left' | 'center' | 'right'
  lines: Array<Array<{ text: string; color: string }>>
  /** The letters sit on a plain box in the same layer; the box is rebuilt as a Canva shape. */
  onShape?: boolean
}

/** A model box is only worth keeping when it is the right way round and big enough to hold words. */
function modelInkBox(box: number[] | undefined): [number, number, number, number] | null {
  if (!box) return null
  const [x1, y1, x2, y2] = box.map((value) => Math.round(value))
  if (!(x2 - x1 >= 8) || !(y2 - y1 >= 8)) return null
  if ([x1, y1, x2, y2].some((value) => !Number.isFinite(value) || value < 0)) return null
  return [x1, y1, x2, y2]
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
      ...(layer.cap_px && layer.cap_px > 1 ? { capHeightPx: layer.cap_px } : {}),
      ...(layer.italic ? { italic: true } : {}),
      ...(modelInkBox(layer.box) ? { inkBox: modelInkBox(layer.box)! } : {}),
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

For text layers give the exact wording broken into the visual lines as shown, each line as colour runs, plus the closest font from this list: ${SEEDREAM_CANVA_FONT_FAMILIES.join(', ')}. Keep a trailing space on every word except the last on the line. Marker, brush, or handwritten lettering is Permanent Marker, Caveat, Patrick Hand, Shadows Into Light, Architects Daughter, or Kalam — not Inter. Match letter shapes carefully (look at a, g, y, t, 1, R). Give weight (100-900) and alignment, "italic":true for slanted lettering, "box": [x1,y1,x2,y2] in slide pixels drawn tight around the letters themselves — where the lettering starts and ends, not the layer box and not any coloured panel behind it — and "cap_px": how tall the capital letters are in slide pixels (measure a capital or a tall letter like b, d, h, k, l from its top down to the line the letters sit on, and use the layer box height as your ruler).

Return JSON only: {"layers":[{"z":1,"kind":"image","reason":"graphic"},{"z":5,"kind":"text","font":"Inter","weight":700,"cap_px":72,"box":[74,282,452,363],"align":"left","lines":[[{"text":"Hello ","color":"#1a1a1a"},{"text":"world","color":"#d14141"}]]},{"z":6,"kind":"text","on_shape":true,"font":"Montserrat","weight":700,"cap_px":24,"box":[430,290,900,330],"align":"center","lines":[[{"text":"22 September 2026","color":"#ffffff"}]]}]}`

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

/** What the lettering pass reads off one text layer. */
export type SeedreamLayerFont = {
  fontFamily: string
  fontWeight: number
  capHeightPx?: number
  italic?: boolean
}

const layerFontSchema = z.object({
  z: z.number().int().positive(),
  font: z.string().optional(),
  weight: z.number().int().min(100).max(900).optional(),
  cap_px: z.number().positive().optional(),
  italic: z.boolean().optional(),
})
const layerFontAnalysisSchema = z.object({ layers: z.array(layerFontSchema).default([]) })

export function parseSeedreamLayerFonts(raw: unknown, layerIndexes: Set<number>): Map<number, SeedreamLayerFont> {
  const parsed = layerFontAnalysisSchema.safeParse(raw)
  if (!parsed.success) throw new Error('Lettering analysis returned an invalid response')
  const families = new Map(SEEDREAM_CANVA_FONT_FAMILIES.map((family) => [family.toLocaleLowerCase(), family]))
  const fonts = new Map<number, SeedreamLayerFont>()
  for (const layer of parsed.data.layers) {
    if (!layerIndexes.has(layer.z)) continue
    // A name outside the list is a guess at a font Canva cannot set, so the layer keeps what it had.
    const fontFamily = families.get((layer.font ?? '').trim().toLocaleLowerCase())
    if (!fontFamily || !layer.weight) continue
    fonts.set(layer.z, {
      fontFamily,
      fontWeight: Math.round(layer.weight / 100) * 100,
      ...(layer.cap_px && layer.cap_px > 1 ? { capHeightPx: layer.cap_px } : {}),
      ...(layer.italic ? { italic: true } : {}),
    })
  }
  return fonts
}

const FONT_SYSTEM = `You name the typeface used on a finished social-media slide.

You get the slide picture and a list of LAYERS, each one piece of lettering already read off it: its box [x1,y1,x2,y2] in slide pixels and the words it shows. Look at that part of the picture and answer about the lettering there.

For each layer give:
- "font": the closest match from this list ONLY: ${SEEDREAM_CANVA_FONT_FAMILIES.join(', ')}.
- "weight": 100-900, how heavy the strokes are (400 normal, 700 bold, 800-900 very heavy).
- "cap_px": how tall the capital letters are in slide pixels — measure a capital or a tall letter like b, d, h, k, l from its top down to the line the letters sit on, using the layer box height as your ruler.
- "italic": true only when the letters slant.

How to choose the font:
- Judge the letter shapes, not the mood: a, g, y, t, e, R, G, 1. Is "a" one storey or two? Is "g" one storey or two? Is "t" cut straight or slanted? Are the ends of strokes flat or angled?
- Judge the width too. Set the same words in your candidate at the same capital height: if they would run noticeably wider or narrower than the picture, it is the wrong font. Montserrat, Poppins and Sora are wide; Inter, Archivo, Figtree, Manrope and Urbanist are narrower; Bebas Neue, Oswald, Anton and Barlow Condensed are condensed.
- Serifs (little feet on the strokes) mean Playfair Display, Lora, Merriweather or DM Serif Display. Marker, brush or handwriting means Permanent Marker, Caveat, Patrick Hand, Shadows Into Light, Architects Daughter or Kalam. Never answer with a handwritten or serif font for plain lettering, or the other way round.

Return JSON only: {"layers":[{"z":5,"font":"Archivo","weight":800,"cap_px":72},{"z":6,"font":"Lora","weight":400,"cap_px":24,"italic":true}]}`

/**
 * Names the font, weight, lettering height and slant on each text layer.
 *
 * A second look, deliberately separate from {@link analyseSeedreamTextLayers}: that pass has to
 * split layers, read wording and colours, and judging a typeface on top of all that is where it
 * slips. The caller keeps the first pass's answer for any layer this one does not name.
 */
export async function analyseSeedreamLayerFonts(params: {
  image: Buffer
  canvas: { width: number; height: number }
  layers: Array<{ zIndex: number; box: [number, number, number, number]; text: string }>
  model?: string
}): Promise<Map<number, SeedreamLayerFont>> {
  if (params.layers.length === 0) return new Map()
  // Letter shapes live in the fine detail, so this pass sees the slide at its own size.
  const image = await visionImage(params.image, params.canvas.width)
  const layerList = [
    `Slide canvas: ${params.canvas.width}x${params.canvas.height}px. Boxes are [x1,y1,x2,y2] in those pixels.`,
    ...params.layers.map((layer) => (
      `LAYER z=${layer.zIndex} box=${JSON.stringify(layer.box)} words=${JSON.stringify(layer.text.slice(0, 120))}`
    )),
  ].join('\n')
  const raw = await callOpenRouterVision(
    FONT_SYSTEM,
    [image],
    `${layerList}\n\nReturn the JSON object only.`,
    {
      temperature: 0,
      maxTokens: 2_000,
      timeout: 90_000,
      model: params.model ?? FONT_VISION_MODEL,
      responseFormat: { type: 'json_object' },
    },
  )
  return parseSeedreamLayerFonts(parseAIResponse(raw), new Set(params.layers.map((layer) => layer.zIndex)))
}

/** The lettering pass's reading replaces the layer pass's guess, layer by layer. */
export function applySeedreamLayerFonts(
  specs: Map<number, SeedreamTextLayerSpec>,
  fonts: Map<number, SeedreamLayerFont>,
): Map<number, SeedreamTextLayerSpec> {
  const merged = new Map(specs)
  for (const [zIndex, spec] of specs) {
    const font = fonts.get(zIndex)
    if (!font) continue
    const { capHeightPx, italic, ...rest } = spec
    merged.set(zIndex, {
      ...rest,
      fontFamily: font.fontFamily,
      fontWeight: font.fontWeight,
      ...(font.capHeightPx ?? capHeightPx ? { capHeightPx: font.capHeightPx ?? capHeightPx } : {}),
      ...(font.italic ?? italic ? { italic: true } : {}),
    })
  }
  return merged
}

export type SeedreamStoredCopyField = { field: string; value: string }

function copyTokens(value: string): string[] {
  return value.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/).filter(Boolean)
}

function lettersOf(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

/** Join colour runs into one line, inserting a space when Gemini omitted the gap between words. */
export function joinSeedreamLineRuns(runs: Array<{ text: string }>): string {
  return runs.reduce((text, run, index) => {
    if (index === 0) return run.text
    const needsSpace = /\S$/.test(text) && /^\S/.test(run.text)
    return `${text}${needsSpace ? ' ' : ''}${run.text}`
  }, '')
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
  const readLetters = lettersOf(read.join(''))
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
    // Gemini often returns a line with no spaces ("Dalamucapanpenutup"). Match the letters to a
    // stretch of stored words so the export keeps the real wording and gaps.
    if (windows.length === 0 && readLetters.length >= 6) {
      const wordLetters = words.map((word) => lettersOf(word))
      let prefix = ''
      const prefixAt = wordLetters.map((part) => {
        prefix += part
        return prefix
      })
      for (let start = 0; start < words.length; start += 1) {
        const before = start === 0 ? '' : prefixAt[start - 1]
        for (let end = start + 1; end <= words.length; end += 1) {
          const span = prefixAt[end - 1].slice(before.length)
          if (span.length < readLetters.length * 0.7 || span.length > readLetters.length * 1.3) continue
          if (span !== readLetters && !span.includes(readLetters) && !readLetters.includes(span)) continue
          const score = Math.min(span.length, readLetters.length) / Math.max(span.length, readLetters.length)
          if (score >= 0.75) {
            windows.push({ field: field.field, start, end, score, value: words.slice(start, end).join(' ') })
          }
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
    read: spec.lines.flatMap((line) => joinSeedreamLineRuns(line).split(/\s+/))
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
