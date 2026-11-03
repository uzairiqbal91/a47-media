/**
 * ENG-1858 — parts of a reel drawn in another layout than its template's main page: the clip full
 * screen, framed on the page colour, boxed full width, or under a headline card. Asked for in the Today
 * edit panel or in chat; times are seconds of the finished reel from its start. Light on purpose: the
 * routes and the review checks import it without the renderer.
 */
import { z } from 'zod'

export const REEL_PART_LAYOUTS = ['full', 'framed', 'boxed', 'headline_card'] as const
export type ReelPartLayout = (typeof REEL_PART_LAYOUTS)[number]
export type ReelLayoutPart = { from: number; to: number; layout: ReelPartLayout }
/** At most this many layout parts a reel. */
export const REEL_LAYOUT_PARTS_MAX = 8
/** A part shorter than this is not worth a screen of its own. */
export const REEL_LAYOUT_PART_MIN_SECONDS = 1

export const REEL_PART_LAYOUT_LABELS: Record<ReelPartLayout, string> = {
  full: 'Clip full screen',
  framed: 'Framed on the page colour',
  boxed: 'Boxed, full width',
  headline_card: 'Under a headline card',
}

export const reelLayoutPartSchema = z.object({
  from: z.number().finite().min(0),
  to: z.number().finite().min(0),
  layout: z.enum(REEL_PART_LAYOUTS),
})
export const reelLayoutPartsSchema = z.array(reelLayoutPartSchema).max(REEL_LAYOUT_PARTS_MAX)

/** Rounded to a tenth of a second and in time order. PURE. */
export function normaliseLayoutParts(parts: readonly ReelLayoutPart[]): ReelLayoutPart[] {
  return parts
    .map((p) => ({ from: Math.round(p.from * 10) / 10, to: Math.round(p.to * 10) / 10, layout: p.layout }))
    .sort((a, b) => a.from - b.from || a.to - b.to)
}

/** The parts kept on a reel row, read leniently (anything unreadable is dropped). PURE. */
export function storedLayoutParts(value: unknown): ReelLayoutPart[] {
  const parsed = reelLayoutPartsSchema.safeParse(value)
  return parsed.success ? normaliseLayoutParts(parsed.data) : []
}

export function sameLayoutParts(a: readonly ReelLayoutPart[], b: readonly ReelLayoutPart[]): boolean {
  const [x, y] = [normaliseLayoutParts(a), normaliseLayoutParts(b)]
  return x.length === y.length && x.every((p, i) => p.from === y[i].from && p.to === y[i].to && p.layout === y[i].layout)
}

/** What is wrong with the parts for a reel of `reelSeconds`, in words a reviewer reads; null when fine. PURE. */
export function layoutPartsProblem(parts: readonly ReelLayoutPart[], reelSeconds: number): string | null {
  if (parts.length > REEL_LAYOUT_PARTS_MAX) return `A video can have at most ${REEL_LAYOUT_PARTS_MAX} parts in another layout.`
  for (const part of normaliseLayoutParts(parts)) {
    if (!(REEL_PART_LAYOUTS as readonly string[]).includes(part.layout)) return 'Pick one of the layouts shown.'
    if (part.to <= part.from) return 'Each part has to end after it starts.'
    if (part.to - part.from < REEL_LAYOUT_PART_MIN_SECONDS) return `Each part needs at least ${REEL_LAYOUT_PART_MIN_SECONDS} second.`
    if (part.to > reelSeconds + 0.5) return `The video is ${Math.round(reelSeconds * 10) / 10} seconds long; keep each part inside it.`
  }
  return null
}

/** A chat tool's `layout_parts` argument: the usable parts, or none when it is missing or unreadable. PURE. */
export function layoutPartsArg(value: unknown): ReelLayoutPart[] {
  const parsed = reelLayoutPartsSchema.safeParse(value)
  return parsed.success ? normaliseLayoutParts(parsed.data).filter((p) => p.to - p.from >= REEL_LAYOUT_PART_MIN_SECONDS) : []
}

/**
 * The parts after a new trim (review of ENG-1858): moved by `bySeconds` (the old start less the new),
 * so each still covers the same footage, then cut to the new length; a part left under a second goes. PURE.
 */
export function shiftLayoutParts(parts: readonly ReelLayoutPart[], bySeconds: number, reelSeconds: number): ReelLayoutPart[] {
  return normaliseLayoutParts(parts.map((p) => ({ from: Math.max(0, p.from + bySeconds), to: Math.min(reelSeconds, p.to + bySeconds), layout: p.layout })))
    .filter((p) => p.to - p.from >= REEL_LAYOUT_PART_MIN_SECONDS)
}
