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
 * THE PERSISTED KEY IS `slides_or_sections`, AND THE BODY LEAF IS `body_text`.
 * `GraphicStructure` (src/types/database.ts) is `{ visual_hierarchy, slides_or_sections:
 * GraphicSlide[], design_specs, caption? }` and `GraphicSlide` is `{ slide_number, section_name,
 * headline, visual_description, body_text, ... }`. This list originally read `slides` / `sections`
 * with `body` / `text` — none of which exist on a real artifact — so `readStoryboardField` returned
 * an empty array for every storyboard, the seam's `if (fields.length > 0)` never fired, and the
 * graphics queue lettered images from copy the filter had never seen. The seam looked wired: it had
 * a ceiling row, an import, and a passing module-graph test.
 *
 * The legacy `slides` / `sections` spellings are kept because a path that does not exist on a given
 * artifact simply yields nothing, and older rows may carry them. `visual_description` and
 * `layout_notes` stay OUT: R23's allowlist is reader-facing copy, not production direction.
 */
export const STORYBOARD_READER_FACING_PATHS = [
  { path: ['caption'] as const, charCap: CAROUSEL_CAPTION_CAP },
  { path: ['slides_or_sections', '*', 'headline'] as const, charCap: CAROUSEL_HEADLINE_CAP },
  { path: ['slides_or_sections', '*', 'body_text'] as const, charCap: CAROUSEL_BODY_CAP },
  // `section_name` is reader-facing by FALLBACK, which is easy to miss by reading the type alone:
  // `resolveGraphicCaption` composes the caption hook from `lead.headline ?? lead.section_name`, and
  // the on-image letterer does `title.headline ?? title.section_name` / `section.headline ??
  // section.section_name`. A storyboard whose sections carry only `section_name` therefore letters
  // and captions from a string the filter never saw.
  { path: ['slides_or_sections', '*', 'section_name'] as const, charCap: CAROUSEL_HEADLINE_CAP },
  { path: ['slides', '*', 'section_name'] as const, charCap: CAROUSEL_HEADLINE_CAP },
  { path: ['sections', '*', 'section_name'] as const, charCap: CAROUSEL_HEADLINE_CAP },
  { path: ['slides', '*', 'headline'] as const, charCap: CAROUSEL_HEADLINE_CAP },
  { path: ['slides', '*', 'body'] as const, charCap: CAROUSEL_BODY_CAP },
  { path: ['slides', '*', 'text'] as const, charCap: CAROUSEL_BODY_CAP },
  { path: ['sections', '*', 'headline'] as const, charCap: CAROUSEL_HEADLINE_CAP },
  { path: ['sections', '*', 'body'] as const, charCap: CAROUSEL_BODY_CAP },
  { path: ['sections', '*', 'text'] as const, charCap: CAROUSEL_BODY_CAP },
] as const

/**
 * ENG-126 U5 — the SPOKEN body, which `resolveArticleBody` does not reach.
 *
 * FOUND BY SMOKE TEST, NOT BY A UNIT TEST. The audio seam was wired at the right place and gated on
 * `resolveArticleBody`, which resolves `content` / `body` / `full_text` / `conclusion` — the article
 * shapes. An audio row is `{ script: { segments: [{ script, timing, segment_name }] } }`, so the
 * resolver returned null and the filter silently never ran on a single audio piece. The run
 * completed, the output was fine, and nothing anywhere said the seam had been skipped.
 *
 * The unit tests missed it because they exercised the filter WITH `surface: 'spoken'` — which proves
 * the spoken rule set works, and proves nothing about whether the audio branch ever reaches it. A
 * seam test has to assert the seam was ENTERED, not that the thing behind it behaves.
 *
 * Only `segments[].script` is spoken prose. `timing`, `segment_name` and `article_anchor` are
 * production direction and a source quotation — the same allowlist discipline as R23's storyboard.
 */
export interface SpokenScriptField {
  readonly path: readonly string[]
  readonly value: string
}

export function readSpokenScriptFields(content: unknown): SpokenScriptField[] {
  if (!content || typeof content !== 'object') return []
  const script = (content as Record<string, unknown>).script
  if (!script || typeof script !== 'object') return []
  const segments = (script as Record<string, unknown>).segments
  if (!Array.isArray(segments)) return []
  const out: SpokenScriptField[] = []
  segments.forEach((segment, index) => {
    const value = (segment as Record<string, unknown> | null)?.script
    if (typeof value === 'string' && value.trim()) {
      out.push({ path: ['script', 'segments', String(index), 'script'], value })
    }
  })
  return out
}

/** Write one spoken-script field back, non-mutating, creating nothing that was not there. */
export function writeSpokenScriptField(content: unknown, path: readonly string[], value: string): unknown {
  return writeStoryboardField(content, path, value)
}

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

/**
 * ENG-447 U4 (R13, R18; KTD9) — the PIPELINE VIDEO shape, which no field reader covered.
 *
 * THE GAP THIS CLOSES, AND WHY IT WAS INVISIBLE.
 * ----------------------------------------------
 * Over the 30 days to 2026-08-29, 340 runs wrote a filter record and five completed video runs
 * wrote none. Two different shapes hid behind that one number. This is the first: a pipeline video
 * storyboard, whose listener- and reader-facing text lives under `video_structure.acts[].beats[]`.
 * `resolveArticleBody` does not reach it, `readSpokenScriptFields` reads `script.segments[]` and
 * not this, and `readStoryboardField` reads `graphic_structure`. Three readers, none of them
 * looking here — so the seam ran, found nothing, and wrote an empty record that looked exactly like
 * a clean piece. (The second shape is a media-pointer payload with no text at all; it never reaches
 * this seam, so its record is written by the agent media bridge at the run insert.)
 *
 * TWO SURFACES IN ONE ARTIFACT, WHICH IS WHY THE FIELDS CARRY THEIR OWN.
 * ---------------------------------------------------------------------
 * `narration` is spoken and `on_screen_text` is written, in the same beat. R13 says a spoken output
 * receives only the tells a listener can hear — an em dash in narration is inaudible and must not
 * be repaired, while the same dash in an on-screen card is read. Every other seam picks one surface
 * for the whole artifact; this one cannot, so the surface rides each field and the caller makes two
 * `filterFieldsAtSeam` calls sharing one budget.
 *
 * THE ALLOWLIST DISCIPLINE IS R23's, UNCHANGED.
 * `visual_description`, `audio_notes`, `shot_type`, `timing` and `article_anchor` are production
 * direction and a source anchor. A prose rewriter turned loose on "Aerial over the financial
 * district — slow push in." produces a shot nobody asked for, and the em dash in it is not a tell.
 * A storyboard that gains a new direction field is untouched because it was never on this list.
 */
export interface VideoStructureField {
  /** Concrete path with array indices resolved, e.g. `['video_structure','acts','0','beats','1','narration']`. */
  readonly path: readonly string[]
  readonly value: string
  /** R13 — `narration` reaches a listener, `on_screen_text` reaches a reader. */
  readonly surface: 'spoken' | 'written'
}

const VIDEO_BEAT_READER_FACING_LEAVES = [
  { leaf: 'narration', surface: 'spoken' as const },
  { leaf: 'on_screen_text', surface: 'written' as const },
] as const

export function readVideoStructureFields(content: unknown): VideoStructureField[] {
  const structure = at(content, 'video_structure')
  const acts = at(structure, 'acts')
  if (!Array.isArray(acts)) return []

  const out: VideoStructureField[] = []
  acts.forEach((act, actIndex) => {
    const beats = at(act, 'beats')
    if (!Array.isArray(beats)) return
    beats.forEach((beat, beatIndex) => {
      for (const { leaf, surface } of VIDEO_BEAT_READER_FACING_LEAVES) {
        const value = at(beat, leaf)
        if (typeof value !== 'string' || !value.trim()) continue
        out.push({
          path: ['video_structure', 'acts', String(actIndex), 'beats', String(beatIndex), leaf],
          value,
          surface,
        })
      }
    })
  })
  return out
}

/**
 * Write one beat field back, non-mutating, creating no key that was not already there.
 *
 * Shares `writeStoryboardField`'s traversal — it already walks objects and arrays by path segment
 * and refuses to create a missing parent, which is the whole discipline. A second implementation
 * would be a second chance to get "no-op, never create" wrong.
 */
export function writeVideoStructureField(content: unknown, path: readonly string[], value: string): unknown {
  return writeStoryboardField(content, path, value)
}
