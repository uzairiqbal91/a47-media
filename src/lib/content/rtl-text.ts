/**
 * ENG-2337 — right-to-left text for the satori text layer.
 *
 * Satori has no bidi pass and sets every letter left to right, so "أسعار الكهرباء" came out reversed, left-aligned and
 * joined the wrong way round. This module does what a text engine does before the glyphs are placed: the Unicode
 * bidi order of a line (`bidi-js`, UAX#9), each Arabic letter's joined form (its Unicode presentation form, which the
 * embedded Noto Sans Arabic carries as a plain character), the lam-alef ligatures, and where each vowel mark sits.
 * Satori then draws the characters it is given, in the order it is given them. PURE.
 *
 * What it cannot draw (a script with no embedded face, an Arabic letter with no presentation form: Sindhi, Pashto,
 * Kurdish extras) is named by `hasUndrawableRtl`, so the slide is put in front of a person.
 */
import bidiFactory from 'bidi-js'
import { NOTO_ARABIC_GLYPHS } from './fonts/noto-arabic-metrics'

export type TextDirection = 'ltr' | 'rtl'

const bidi = bidiFactory()

/** Any right-to-left letter (Hebrew, Arabic, Syriac, Thaana, N'Ko… and the Arabic presentation forms). */
const RTL_LETTER = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u
const ARABIC_CHAR = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufefc]/u
const MARK = /\p{Mn}/u
/** Bidi and joining controls: they steer the order and the joins, and are never drawn. */
const INVISIBLE = /[\u200b-\u200f\u061c\u202a-\u202e\u2060\u2066-\u2069\ufeff]/
const ZWJ = 0x200d
const TATWEEL = 0x0640

/** Whether a text needs this module at all: every other text takes the old path untouched. */
export function hasRtl(text: string): boolean {
  return RTL_LETTER.test(text)
}

/**
 * The direction a text reads in: the side most of its words are written in. Not the first letter's (as a browser's
 * `dir=auto`): an Urdu headline often opens with a Latin brand name. A draw reads as its first letter does.
 */
export function textDirection(text: string): TextDirection {
  let rtl = 0
  let ltr = 0
  let first: TextDirection | null = null
  for (const word of text.split(/\s+/)) {
    const reads = RTL_LETTER.test(word) ? 'rtl' : /\p{L}/u.test(word) ? 'ltr' : null
    if (!reads) continue
    first ??= reads
    if (reads === 'rtl') rtl += 1
    else ltr += 1
  }
  return rtl > ltr || (rtl === ltr && first === 'rtl') ? 'rtl' : 'ltr'
}

/** The paragraph a wrapped line belongs to: its whole text, where the line starts in it, and the side it reads from. */
export interface LineBidi { paragraph: string; start: number; direction: TextDirection }

/**
 * Each wrapped line (`lines` joined by one space) with its paragraph: every line is ordered as the block reads, never by
 * the few words it happens to hold. Nothing for a block with no right-to-left letter.
 */
export function paragraphLines(lines: readonly string[], direction?: TextDirection): Array<{ bidi?: LineBidi }> {
  const paragraph = lines.join(' ')
  if (!hasRtl(paragraph)) return lines.map(() => ({}))
  const reads = direction ?? textDirection(paragraph)
  let next = 0
  return lines.map((line) => {
    const start = next
    next += line.length + 1
    return { bidi: { paragraph, start, direction: reads } }
  })
}

interface LetterForms { isolated: string; final?: string; initial?: string; medial?: string }

/**
 * Each Arabic letter's joined forms. Unicode lists a letter's presentation forms together, always isolated, final,
 * initial, medial (two forms: a letter that joins only to the one before it), and each one normalizes to its letter.
 */
const LETTER_FORMS: ReadonlyMap<string, LetterForms> = (() => {
  const forms = new Map<string, LetterForms>()
  for (const [start, end] of [[0xfb50, 0xfbb1], [0xfbd3, 0xfbe7], [0xfbfc, 0xfbff], [0xfe80, 0xfef4]]) {
    for (let cp = start; cp <= end;) {
      const letter = String.fromCodePoint(cp).normalize('NFKC')
      let count = 1
      while (cp + count <= end && String.fromCodePoint(cp + count).normalize('NFKC') === letter) count += 1
      const [isolated, final, initial, medial] = Array.from({ length: count }, (_, index) => String.fromCodePoint(cp + index))
      if (letter.length === 1) forms.set(letter, { isolated, final, initial, medial })
      cp += count
    }
  }
  const letter = (cp: number) => String.fromCodePoint(cp)
  // Forms Unicode keeps elsewhere, or only under another letter with the same shape.
  const dotless = { initial: '\ufbe8', medial: '\ufbe9' }
  forms.set(letter(0x0649), { ...forms.get(letter(0x0649))!, ...dotless }) // alef maksura
  forms.set(letter(0x06ba), { ...forms.get(letter(0x06ba))!, ...dotless }) // noon ghunna, rarely mid-word
  forms.set(letter(0x06c3), { isolated: letter(0x06c3), final: '\ufe94' }) // Urdu teh marbuta
  forms.set(letter(0x06d5), { isolated: '\ufee9', final: '\ufeea' }) // ae
  return forms
})()

/** Lam followed by an alef is one glyph: [isolated, joined to the letter before]. */
const LAM = '\u0644'
const LAM_ALEF: Readonly<Record<string, readonly [string, string]>> = {
  '\u0622': ['\ufef5', '\ufef6'],
  '\u0623': ['\ufef7', '\ufef8'],
  '\u0625': ['\ufef9', '\ufefa'],
  '\u0627': ['\ufefb', '\ufefc'],
}

/** A letter with no forms of its own, drawn as another letter and a mark. */
const AS_LETTER_AND_MARK: Readonly<Record<string, readonly [string, string]>> = { '\u06c2': ['\u06c1', '\u0654'] }

interface Cluster {
  /** What is drawn: a presentation form, or the character as written. */
  char: string
  /** Where its first character stands in the text it was shaped from. */
  index: number
  arabic: boolean
  marks: string[]
}

const EMOJI_START = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[0-9#*]\ufe0f?\u20e3)/u
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' })

/** The whole emoji that starts at `index`, or null. */
function emojiAt(text: string, index: number): string | null {
  if (!EMOJI_START.test(text.slice(index, index + 4))) return null
  for (const { segment } of graphemes.segment(text.slice(index, index + 64))) return segment
  return null
}

/** A text's drawn characters, in reading order: Arabic letters in their joined forms, invisible controls gone. */
function shape(text: string): Cluster[] {
  const bases: Array<{ char: string; index: number; marks: string[] }> = []
  for (let index = 0; index < text.length;) {
    // An emoji is one drawn thing whatever it is spelled with (joiners, skin tones, flags).
    const emoji = emojiAt(text, index)
    if (emoji) {
      bases.push({ char: emoji, index, marks: [] })
      index += emoji.length
      continue
    }
    const char = String.fromCodePoint(text.codePointAt(index)!)
    const previous = bases.at(-1)
    if (MARK.test(char) && previous) {
      // A letter and its mark written apart (alef + hamza) are the one letter Unicode has for them.
      const composed = previous.marks.length === 0 ? (previous.char + char).normalize('NFC') : ''
      if (composed && [...composed].length === 1) previous.char = composed
      else previous.marks.push(char)
    } else {
      bases.push({ char, index, marks: [] })
    }
    index += char.length
  }
  for (const base of bases) {
    const split = AS_LETTER_AND_MARK[base.char]
    if (!split) continue
    base.char = split[0]
    base.marks.unshift(split[1])
  }
  const joinsNext = (base: { char: string } | undefined) => Boolean(base && (LETTER_FORMS.get(base.char)?.initial || [TATWEEL, ZWJ].includes(base.char.codePointAt(0)!)))
  const joinsPrevious = (base: { char: string } | undefined) => Boolean(base && (LETTER_FORMS.get(base.char)?.final || [TATWEEL, ZWJ].includes(base.char.codePointAt(0)!)))
  const clusters: Cluster[] = []
  for (let at = 0; at < bases.length; at += 1) {
    const base = bases[at]
    const forms = LETTER_FORMS.get(base.char)
    const afterJoin = Boolean(forms?.final) && joinsNext(bases[at - 1])
    const alef = base.char === LAM ? bases[at + 1] : undefined
    const ligature = alef && LAM_ALEF[alef.char]
    if (ligature) {
      clusters.push({ char: ligature[afterJoin ? 1 : 0], index: base.index, arabic: true, marks: [...base.marks, ...alef.marks] })
      at += 1
      continue
    }
    if (INVISIBLE.test(base.char) && !EMOJI_START.test(base.char)) continue
    const beforeJoin = Boolean(forms?.initial) && joinsPrevious(bases[at + 1])
    const char = !forms ? base.char
      : afterJoin && beforeJoin ? forms.medial!
        : afterJoin ? forms.final!
          : beforeJoin ? forms.initial!
            : forms.isolated
    const arabic = ARABIC_CHAR.test(char)
    // A mark on a Latin letter stays in its text; an Arabic one is placed by hand (`markPlacements`).
    clusters.push(arabic
      ? { char, index: base.index, arabic, marks: base.marks }
      : { char: char + base.marks.join(''), index: base.index, arabic, marks: [] })
  }
  return clusters
}

const glyphBox = (char: string, weight: 400 | 700) => NOTO_ARABIC_GLYPHS[weight][char.codePointAt(0)!]

/**
 * The advance of every drawn character, in font units: the Arabic ones' own, any other's from `advanceOf`. `spaced`: how
 * many of them take letter spacing (Arabic letters are never spaced apart).
 */
export function rtlAdvance(text: string, weight: 400 | 700, advanceOf: (codePoint: number) => number): { units: number; spaced: number } {
  let units = 0
  let spaced = 0
  for (const cluster of shape(text)) {
    const box = glyphBox(cluster.char, weight)
    if (cluster.arabic && box) {
      units += box[0]
      continue
    }
    for (const char of cluster.char) units += advanceOf(char.codePointAt(0)!)
    spaced += 1
  }
  return { units, spaced }
}

/**
 * Right-to-left words are drawn in Noto Sans Arabic, whatever the slot's face, and measured at its advances: a chosen
 * face narrower than Montserrat gives their line no extra room.
 */
export function faceWidthScale(scale: number, text: string): number {
  return hasRtl(text) ? Math.max(1, scale) : scale
}

/** The Arabic letters drawn as written: they join to nothing, so they need no form. */
const NON_JOINING = /[\u0621\u0674]/

/** Right-to-left text this module cannot draw properly: another script, or an Arabic letter with no joined forms. */
export function hasUndrawableRtl(text: string): boolean {
  for (const cluster of shape(text)) {
    if (!RTL_LETTER.test(cluster.char)) continue
    if (!cluster.arabic) return true
    const [char] = [...cluster.char]
    // Letters only: a stretch mark (tatweel) and the small raised letters are drawn as written.
    if (!/\p{Lo}/u.test(char) || NON_JOINING.test(char)) continue
    // Every letter with forms is drawn as one of them; what is left as an Arabic-block letter has none.
    if (char < '\ufb50' && !(LETTER_FORMS.get(char)?.isolated === char)) return true
  }
  return false
}

/**
 * Each character's bidi level. `bidi-js` reads one UTF-16 unit at a time and takes every surrogate for a left-to-right
 * letter, so an emoji would pull the words beside it out of order: each astral character is read as one that has its class.
 */
function embeddingLevels(text: string, direction: TextDirection): Uint8Array {
  const sameClass = text.replace(/[\u{10000}-\u{10ffff}]/gu, (char) => (
    RTL_LETTER.test(char) ? '\u05d0'
      : /\p{Nd}/u.test(char) ? '0'
        : /[\p{L}\p{N}\p{Regional_Indicator}]/u.test(char) ? 'A'
          : /\p{M}/u.test(char) ? '\u0300'
            : '\u263a'
  ).repeat(2))
  return bidi.getEmbeddingLevels(sameClass, direction).levels
}

/** A vowel mark, placed from its segment's left edge and the baseline (em; y runs up). */
export interface RtlMark { char: string; x: number; y: number }

/** A stretch of one line as drawn, left to right: one colour, all Arabic or none. */
export interface RtlSegment { text: string; color: string; arabic: boolean; marks: RtlMark[] }

const SHADDA = '\u0651'
const MARK_GAP = 62

/** Where a letter's marks go: centred on its ink, above or below it, one over the other (HarfBuzz's own rule for a face without anchors). */
function markPlacements(cluster: Cluster, penUnits: number, weight: 400 | 700): RtlMark[] {
  const base = glyphBox(cluster.char, weight)
  if (!base) return []
  const [, left, right] = base
  let [, , , bottom, top] = base
  // A shadda sits on its letter and the vowel on the shadda, whichever was typed first: a fatha under it would read as a kasra.
  const marks = [...cluster.marks].sort((a, b) => Number(b === SHADDA) - Number(a === SHADDA))
  return marks.flatMap((char) => {
    const mark = glyphBox(char, weight)
    if (!mark) return []
    const [, markLeft, markRight, markBottom, markTop] = mark
    const below = markTop < 0
    // A mark drawn higher (lower) than it needs is brought only half way in, as HarfBuzz does.
    let y = below ? bottom - MARK_GAP - markTop : top + MARK_GAP - markBottom
    if (below ? y > 0 : y < 0) y /= 2
    if (below) bottom = markBottom + y
    else top = markTop + y
    return [{ char, x: (penUnits + (left + right) / 2 - (markLeft + markRight) / 2) / 1000, y: y / 1000 }]
  })
}

/**
 * One wrapped line as it is drawn, left to right. `paragraph` and `start`: the whole text the line was wrapped from and
 * where the line starts in it, so a number or a bracket next to a line break is ordered as the paragraph orders it.
 */
export function layoutRtlLine(params: {
  runs: ReadonlyArray<{ text: string; color: string }>
  direction: TextDirection
  weight: 400 | 700
  paragraph?: string
  start?: number
}): RtlSegment[] {
  const line = params.runs.map((run) => run.text).join('')
  const start = params.start ?? 0
  const inParagraph = params.paragraph !== undefined && params.paragraph.slice(start, start + line.length) === line
  const levels = inParagraph
    ? embeddingLevels(params.paragraph!, params.direction).slice(start, start + line.length)
    : embeddingLevels(line, params.direction)
  const colors = params.runs.flatMap((run) => Array.from({ length: run.text.length }, () => run.color))
  const ordered = visualOrder(shape(line).map((cluster) => ({ ...cluster, level: levels[cluster.index] })))

  const segments: RtlSegment[] = []
  let penUnits = 0
  ordered.forEach((cluster, at) => {
    const char = cluster.level % 2 === 1 ? bidi.getMirroredCharacter(cluster.char) ?? cluster.char : cluster.char
    const color = colors[cluster.index]
    // The space between two Arabic words is theirs: the words stay one piece, exactly spaced.
    const arabic = cluster.arabic || (char === ' ' && Boolean(ordered[at - 1]?.arabic && ordered[at + 1]?.arabic))
    let segment = segments.at(-1)
    if (!segment || segment.arabic !== arabic || segment.color !== color) {
      segment = { text: '', color, arabic, marks: [] }
      segments.push(segment)
      penUnits = 0
    }
    if (arabic) {
      segment.marks.push(...markPlacements(cluster, penUnits, params.weight))
      penUnits += glyphBox(char, params.weight)?.[0] ?? (char === ' ' ? ARABIC_SPACE : 0)
    }
    segment.text += char
  })
  return segments
}

/** Noto Sans Arabic's own space, both weights. */
const ARABIC_SPACE = 260

/** UAX#9 L2: from the highest level down to the lowest odd one, reverse every stretch at that level or above. */
function visualOrder<T extends { level: number }>(items: readonly T[]): T[] {
  const ordered = [...items]
  const highest = Math.max(0, ...ordered.map((item) => item.level))
  for (let level = highest; level >= 1; level -= 1) {
    for (let from = 0; from < ordered.length; from += 1) {
      if (ordered[from].level < level) continue
      let to = from
      while (to + 1 < ordered.length && ordered[to + 1].level >= level) to += 1
      ordered.splice(from, to - from + 1, ...ordered.slice(from, to + 1).reverse())
      from = to
    }
  }
  return ordered
}
