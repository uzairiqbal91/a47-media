/**
 * ENG-126 U6/U7 — the field-level seams: which strings are reader-facing, and their hard caps.
 *
 * THE STORYBOARD ALLOWLIST IS THE WHOLE SAFETY STORY (R23)
 * -------------------------------------------------------
 * A denylist inverts the failure: a direction field added later would be filtered by default, and
 * the filter would be rewriting pacing notes, shot lists and art direction as though they were
 * prose. So this is an ALLOWLIST of reader-facing paths — the graphic caption, and each slide or
 * section's headline and body text — and everything else in the artifact is never read and never
 * written.
 *
 * The caps are the shipped truncation limits, lifted from the carousel branch rather than restated,
 * because the filter has to refuse a rewrite that would exceed the same ceiling the slice enforces.
 */

/** The carousel branch's shipped truncation limits. */
export const CAROUSEL_HEADLINE_CAP = 120
export const CAROUSEL_BODY_CAP = 220
export const CAROUSEL_CAPTION_CAP = 2200

/**
 * The reader-facing paths inside a storyboard's `graphic_structure`.
 *
 * `slides` and `sections` are both used by the storyboard prompt depending on format; both are
 * listed so a format that emits one is not silently unfiltered. A path that does not exist on a
 * given artifact simply yields nothing.
 */
export const STORYBOARD_READER_FACING_PATHS = [
  { path: ['caption'] as const, charCap: CAROUSEL_CAPTION_CAP },
  { path: ['slides', '*', 'headline'] as const, charCap: CAROUSEL_HEADLINE_CAP },
  { path: ['slides', '*', 'body'] as const, charCap: CAROUSEL_BODY_CAP },
  { path: ['slides', '*', 'text'] as const, charCap: CAROUSEL_BODY_CAP },
  { path: ['sections', '*', 'headline'] as const, charCap: CAROUSEL_HEADLINE_CAP },
  { path: ['sections', '*', 'body'] as const, charCap: CAROUSEL_BODY_CAP },
  { path: ['sections', '*', 'text'] as const, charCap: CAROUSEL_BODY_CAP },
] as const

export interface StoryboardField {
  /** Concrete path with array indices resolved, e.g. `['slides', '2', 'headline']`. */
  readonly path: readonly string[]
  readonly value: string
  readonly charCap: number
}

function at(node: unknown, key: string): unknown {
  if (node === null || typeof node !== 'object') return undefined
  return (node as Record<string, unknown>)[key]
}

/**
 * Resolve every concrete reader-facing string in a storyboard's graphic structure.
 *
 * Returns nothing for an artifact with no graphic structure, and skips any path that is absent or
 * is not a string — a storyboard that gains a new direction field is untouched because it was never
 * on the list, not because a check happened to reject it.
 */
export function readStoryboardField(graphicStructure: unknown): StoryboardField[] {
  if (!graphicStructure || typeof graphicStructure !== 'object') return []
  const out: StoryboardField[] = []
  for (const { path, charCap } of STORYBOARD_READER_FACING_PATHS) {
    const [head, ...rest] = path
    if (head === undefined) continue
    if (rest[0] === '*') {
      const collection = at(graphicStructure, head)
      if (!Array.isArray(collection)) continue
      const leaf = rest[1]
      if (leaf === undefined) continue
      collection.forEach((item, index) => {
        const value = at(item, leaf)
        if (typeof value === 'string' && value.trim()) {
          out.push({ path: [head, String(index), leaf], value, charCap })
        }
      })
      continue
    }
    const value = at(graphicStructure, head)
    if (typeof value === 'string' && value.trim()) out.push({ path: [head], value, charCap })
  }
  return out
}

/**
 * Write one field back, non-mutating, creating no key that was not already there.
 *
 * A write to a path whose parent is missing is a no-op rather than a create: the allowlist decides
 * what may be *read*, and the same discipline has to hold on the way back or a filter pass could
 * introduce a field the storyboard never had.
 */
export function writeStoryboardField(
  graphicStructure: unknown,
  path: readonly string[],
  value: string,
): unknown {
  if (!graphicStructure || typeof graphicStructure !== 'object') return graphicStructure
  const [head, ...rest] = path
  if (head === undefined) return graphicStructure

  if (Array.isArray(graphicStructure)) {
    const index = Number(head)
    if (!Number.isInteger(index) || index < 0 || index >= graphicStructure.length) return graphicStructure
    const copy = [...graphicStructure]
    copy[index] = rest.length === 0 ? value : writeStoryboardField(copy[index], rest, value)
    return copy
  }

  const node = graphicStructure as Record<string, unknown>
  if (!(head in node)) return graphicStructure
  return { ...node, [head]: rest.length === 0 ? value : writeStoryboardField(node[head], rest, value) }
}
