/**
 * ENG-708 — the PICTURE BRIEF: what a Graphic (one picture) will show, planned before it is painted.
 *
 * A Graphic is one picture of any kind — an infographic, a flow diagram, a wordless cover — and the
 * words on it are painted by the image model, so they have to be decided first and decided
 * honestly. The storyboard stage already plans a carousel section by section with article anchors;
 * for a Graphic it plans exactly ONE section and, beside it, this brief. The content stage then
 * builds the piece's row straight from the brief (no carousel copy pass — a diagram's labels are not
 * headline-and-body prose), and the painter paints from it verbatim.
 *
 * Two rules the brief exists to hold:
 *  1. Nothing invented. Every text element carries an article anchor, and the storyboard prompt
 *     puts the VERIFIED SOURCE EXCERPTS in front of the model for a Graphic exactly as the text
 *     writer sees them — the word-check compares the painted words to THESE, never to what the
 *     painter chose to add.
 *  2. Wordless means wordless. "A single cover image, no words" is a brief with no headline and no
 *     elements, and the painter is told that the brand mark is the only text allowed.
 */
import { z } from 'zod'

/** Painted words a single picture can carry legibly; the storyboard is told, the check enforces. */
export const PICTURE_BRIEF_MAX_WORDS = 45
export const PICTURE_BRIEF_MAX_ELEMENTS = 8

const briefText = z.string().trim().min(1).max(160)
export const PICTURE_BRIEF_VISUAL_DIRECTION_MAX_CHARS = 600
const PICTURE_BRIEF_ANCHOR_MAX_CHARS = 240

/** Clip, never refuse: these strings are read by people and the painter, not painted as words. */
const clipped = (max: number) => z.string().trim().transform((value) => value.slice(0, max))

/**
 * The brief's shape. The PAINTED strings (`headline`, `elements[].text`) keep hard caps — a word the
 * check will look for must be the word the model wrote, whole. Everything else is CLIPPED rather
 * than refused: `visual_direction` over 600 characters used to fail the whole parse, and the reader
 * then fell back to the storyboard section — one packed element cut at 160 characters
 * ("… 2. Remittance fees fell … 3.") — on staging `3716ab71` (828 chars), `082d3bb3` (676) and
 * prod `f57ede67` (619: the five-step diagram that painted five steps in one element and an
 * unbriefed badge). The model cannot count characters; a cap on prose it will never see painted
 * must not discard four good elements. More than eight elements keeps the first eight for the same
 * reason.
 */
export const pictureBriefSchema = z.object({
  /** The picture's title line, or null for a wordless picture. */
  headline: briefText.nullable(),
  /** The facts, steps or labels painted on the picture, each traced to the article. */
  elements: z.preprocess(
    (value) => (Array.isArray(value) ? value.slice(0, PICTURE_BRIEF_MAX_ELEMENTS) : value),
    z.array(z.object({
      text: briefText,
      /** A short quote or pointer into the article that supports the element. */
      anchor: clipped(PICTURE_BRIEF_ANCHOR_MAX_CHARS).optional(),
    })).max(PICTURE_BRIEF_MAX_ELEMENTS),
  ),
  /** What the picture looks like: subject, composition, kind (diagram / infographic / cover / …). */
  visual_direction: clipped(PICTURE_BRIEF_VISUAL_DIRECTION_MAX_CHARS).pipe(z.string().min(1)),
  /** True when the operator asked for no words: headline null and elements empty. */
  wordless: z.boolean(),
})

export type PictureBrief = z.infer<typeof pictureBriefSchema>

/**
 * The block appended to the storyboard user prompt for a Graphic run. The storyboard's own JSON
 * schema is unchanged; the brief rides INSIDE `graphic_structure` as `picture_brief`, beside the
 * one section, so the artifact row stays the single planning record.
 */
export function pictureBriefStoryboardRules(params: {
  requestedFormat: string
  aspectRatio: string
}): string {
  return `## THIS IS A GRAPHIC — ONE PICTURE, NOT A CAROUSEL
The operator asked for: ${params.requestedFormat}
Shape: ${params.aspectRatio} (a single frame).

Plan exactly ONE section in graphic_structure.slides_or_sections, and ALSO write
graphic_structure.picture_brief — the exact words that will be painted on the picture and what it
shows. The painter paints the brief verbatim; nothing else reaches it.

picture_brief shape:
{
  "headline": "the title line on the picture, or null when the picture carries no words",
  "elements": [ { "text": "one fact, step, label or number, as it will appear", "anchor": "the article words that support it" } ],
  "visual_direction": "what the picture is and looks like: the kind (infographic / flow diagram / cover illustration / poster …), the subject, the composition, how the elements are arranged",
  "wordless": false
}

Rules for the brief:
- Every element and every number MUST come from the article or the VERIFIED SOURCE EXCERPTS. If a figure is not there, leave it out — a picture with fewer facts is right; an invented one is not.
- At most ${PICTURE_BRIEF_MAX_WORDS} painted words in total across headline + elements, and at most ${PICTURE_BRIEF_MAX_ELEMENTS} elements. ONE step, fact or label per element — a diagram with five steps is five elements, never one element with arrows in it. Short, plain, in the piece's language.
- The brand name is NEVER an element: the logo comes from the LOGO reference picture, so "include our logo" adds nothing to the words list.
- visual_direction describes the PICTURE only — layout, icons, colours, arrows. It must not ask for any words, numbers, badges, labels or captions that are not already an element: every character that will be painted lives in headline or elements, because that is the list the finished picture is checked against.
- If the operator asked for NO words (a cover image, "no text", "wordless"), set "wordless": true, "headline": null and "elements": [] — and describe the scene in visual_direction instead.
- Never plan a human figure for a story about a named person; describe objects, places, symbols or abstract composition instead.
- The caption (graphic_structure.caption) is still written: it is the social post text beside the picture, not words on it.
- Cite nothing in the storyboard itself: no "Sources" section, no source list, no outlet names as elements — the excerpts above are for checking your facts, and a storyboard that carries a Sources block is refused before it is saved.`
}

/**
 * Read the brief off a stored storyboard. When the model did not write `picture_brief` (an older
 * artifact, a model that skipped it), it is DERIVED from the one section — headline and body — so a
 * Graphic never renders from nothing. `null` only when there is no graphic plan at all.
 */
export function readPictureBrief(storyboard: unknown, options: { wordlessAsk?: boolean } = {}): PictureBrief | null {
  const structure = (storyboard as { graphic_structure?: unknown } | null)?.graphic_structure
  if (!structure || typeof structure !== 'object') return null
  const raw = (structure as { picture_brief?: unknown }).picture_brief
  const parsed = pictureBriefSchema.safeParse(raw)
  if (parsed.success) return normalizeBrief(parsed.data, options)

  const sections = (structure as { slides_or_sections?: unknown }).slides_or_sections
  const first = Array.isArray(sections) ? sections[0] : null
  if (!first || typeof first !== 'object') return null
  const section = first as Record<string, unknown>
  const headline = typeof section.headline === 'string' ? section.headline.trim().slice(0, 160) : ''
  const body = typeof section.body_text === 'string' ? section.body_text.trim() : ''
  const anchor = typeof section.article_anchor === 'string' ? section.article_anchor.trim().slice(0, 240) : undefined
  const visual = typeof section.visual_description === 'string' ? section.visual_description.trim() : ''
  return normalizeBrief({
    headline: headline || null,
    elements: splitSectionBodyIntoElements(body).map((text) => ({ text, ...(anchor ? { anchor } : {}) })),
    visual_direction: (visual || headline || 'A single editorial picture for this story.').slice(0, PICTURE_BRIEF_VISUAL_DIRECTION_MAX_CHARS),
    wordless: false,
  }, options)
}

/**
 * The fallback's elements: a section body written as "1. … 2. … 3. …" (or one item per line) is one
 * element per item, each whole — never a 160-character slice that ends mid-fact ("3."). A body
 * with no such structure is one element, cut at a word boundary.
 */
export function splitSectionBodyIntoElements(body: string): string[] {
  const trimmed = body.trim()
  if (!trimmed) return []
  const numbered = trimmed
    .split(/(?:^|\s)(?=\d{1,2}[.)]\s)/)
    .map((part) => part.replace(/^\d{1,2}[.)]\s+/, '').trim())
    .filter((part) => part.length > 0)
  const lines = numbered.length > 1
    ? numbered
    : trimmed.split(/\n+/).map((line) => line.replace(/^[-•*]\s+/, '').trim()).filter((line) => line.length > 0)
  return lines
    .slice(0, PICTURE_BRIEF_MAX_ELEMENTS)
    .map((line) => clipAtWord(line, 160))
    .filter((line) => line.length > 0)
}

function clipAtWord(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const lastSpace = cut.lastIndexOf(' ')
  return (lastSpace > max / 2 ? cut.slice(0, lastSpace) : cut).trim()
}

/** A wordless ask wins over a brief that still carries words; a brief with no words is wordless. */
function normalizeBrief(brief: PictureBrief, options: { wordlessAsk?: boolean }): PictureBrief {
  const wordless = options.wordlessAsk === true || brief.wordless || (brief.headline === null && brief.elements.length === 0)
  return wordless
    ? { headline: null, elements: [], visual_direction: brief.visual_direction, wordless: true }
    : { ...brief, wordless: false }
}

/**
 * Every painted string the brief commits to, in reading order — what the word-check expects.
 * An element that is just the brand name is dropped: the mark carries it (staging `04a26a38`
 * wrote "TORCHLIGHT 10" as a fifth element when the ask said "with our logo").
 */
export function pictureBriefWords(brief: PictureBrief, options: { brandName?: string } = {}): string[] {
  const brand = options.brandName?.trim().toLowerCase() ?? ''
  return [brief.headline ?? '', ...brief.elements.map((element) => element.text)]
    .map((text) => text.trim())
    .filter((text) => text.length > 0)
    .filter((text) => !brand || text.toLowerCase() !== brand)
}

/** "no words", "wordless", "no text", "text-free", "without any words/text" in the operator's ask. */
export function asksForWordlessPicture(description: string | undefined): boolean {
  if (!description) return false
  return /\b(no|without( any)?|zero)\s+(words|text|copy|lettering|writing)\b|\bword-?less\b|\btext-?free\b/i.test(description)
}
