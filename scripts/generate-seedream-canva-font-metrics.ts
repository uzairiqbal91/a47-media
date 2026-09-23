/**
 * ENG-799: regenerate `src/lib/content/fonts/seedream-canva-font-metrics.ts`.
 *
 * Downloads each Canva font the Seedream text pass may choose (static TTF per weight from the
 * Google Fonts CSS API) and records its cap height, the height of a tall lowercase letter (d), and
 * the advance width of every printable ASCII character, in thousandths of an em. The app uses these to pick the font whose widths match the
 * lettering in the picture and to keep each line from wrapping in Canva.
 *
 * Run: npx tsx scripts/generate-seedream-canva-font-metrics.ts
 */
import { writeFileSync } from 'node:fs'

import { SEEDREAM_CANVA_FONT_FAMILIES } from '../src/lib/content/carousel-seedream-canva-vision'

const WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900]
const FIRST = 32
const LAST = 126
const OUT = 'src/lib/content/fonts/seedream-canva-font-metrics.ts'

function tables(font: DataView) {
  const count = font.getUint16(4)
  const found = new Map<string, number>()
  for (let index = 0; index < count; index += 1) {
    const record = 12 + index * 16
    const tag = String.fromCharCode(...[0, 1, 2, 3].map((offset) => font.getUint8(record + offset)))
    found.set(tag, font.getUint32(record + 8))
  }
  return found
}

/** Unicode code point → glyph id, from a format 4 or 12 cmap subtable. */
function cmapLookup(font: DataView, cmap: number): (code: number) => number {
  const count = font.getUint16(cmap + 2)
  let chosen = -1
  for (let index = 0; index < count; index += 1) {
    const record = cmap + 4 + index * 8
    const platform = font.getUint16(record)
    const encoding = font.getUint16(record + 2)
    const offset = cmap + font.getUint32(record + 4)
    const format = font.getUint16(offset)
    if (platform === 3 && encoding === 10 && format === 12) { chosen = offset; break }
    if (platform === 3 && encoding === 1 && format === 4 && chosen < 0) chosen = offset
  }
  if (chosen < 0) throw new Error('No Unicode cmap')
  if (font.getUint16(chosen) === 12) {
    const groups = font.getUint32(chosen + 12)
    return (code) => {
      for (let index = 0; index < groups; index += 1) {
        const group = chosen + 16 + index * 12
        const start = font.getUint32(group)
        const end = font.getUint32(group + 4)
        if (code >= start && code <= end) return font.getUint32(group + 8) + code - start
      }
      return 0
    }
  }
  const segments = font.getUint16(chosen + 6) / 2
  const ends = chosen + 14
  const starts = ends + segments * 2 + 2
  const deltas = starts + segments * 2
  const ranges = deltas + segments * 2
  return (code) => {
    for (let index = 0; index < segments; index += 1) {
      if (code > font.getUint16(ends + index * 2)) continue
      const start = font.getUint16(starts + index * 2)
      if (code < start) return 0
      const delta = font.getInt16(deltas + index * 2)
      const rangeOffset = font.getUint16(ranges + index * 2)
      if (rangeOffset === 0) return (code + delta) & 0xffff
      const glyph = font.getUint16(ranges + index * 2 + rangeOffset + (code - start) * 2)
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff
    }
    return 0
  }
}

function metrics(bytes: ArrayBuffer) {
  const font = new DataView(bytes)
  const offsets = tables(font)
  const head = offsets.get('head')!
  const hhea = offsets.get('hhea')!
  const hmtx = offsets.get('hmtx')!
  const os2 = offsets.get('OS/2')!
  const unitsPerEm = font.getUint16(head + 18)
  const longMetrics = font.getUint16(hhea + 34)
  const glyphOf = cmapLookup(font, offsets.get('cmap')!)
  const advance = (glyph: number) => font.getUint16(hmtx + Math.min(glyph, longMetrics - 1) * 4)
  const capHeight = font.getUint16(os2) >= 2 ? font.getInt16(os2 + 88) : Math.round(unitsPerEm * 0.7)
  // Glyph bounding box top from glyf, located through loca (short or long offsets per head).
  const glyf = offsets.get('glyf')!
  const loca = offsets.get('loca')!
  const longOffsets = font.getInt16(head + 50) === 1
  const glyphTop = (glyph: number) => {
    const start = longOffsets ? font.getUint32(loca + glyph * 4) : font.getUint16(loca + glyph * 2) * 2
    return font.getInt16(glyf + start + 8)
  }
  const ascender = glyphTop(glyphOf('d'.charCodeAt(0)))
  const widths: number[] = []
  for (let code = FIRST; code <= LAST; code += 1) {
    widths.push(Math.round((advance(glyphOf(code)) / unitsPerEm) * 1000))
  }
  const perMille = (value: number) => Math.round((value / unitsPerEm) * 1000)
  return { capHeight: perMille(capHeight), ascender: perMille(ascender), widths }
}

async function main() {
  const rows: string[] = []
  for (const family of SEEDREAM_CANVA_FONT_FAMILIES) {
    for (const weight of WEIGHTS) {
      const css = await fetch(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@${weight}`)
      if (!css.ok) continue
      const url = (await css.text()).match(/url\((https:[^)]+\.ttf)\)/)?.[1]
      if (!url) continue
      const font = await fetch(url)
      if (!font.ok) throw new Error(`${family} ${weight}: ${font.status}`)
      const { capHeight, ascender, widths } = metrics(await font.arrayBuffer())
      rows.push(`  ${JSON.stringify(`${family}|${weight}`)}: [${capHeight}, ${ascender}, ${JSON.stringify(widths.join(','))}],`)
      console.log(family, weight, capHeight, ascender)
    }
  }
  writeFileSync(OUT, `// Generated by scripts/generate-seedream-canva-font-metrics.ts. Do not edit by hand.
// "Family|weight": [cap height, height of "d", advance widths of U+0020..U+007E], all in thousandths of an em.
export const SEEDREAM_CANVA_FONT_METRICS: Record<string, [number, number, string]> = {
${rows.join('\n')}
}
`)
}

void main()
