/**
 * How much of an article a phone shows before the reviewer has to ask for more (ENG-439 U8, R15).
 *
 * The settled decision: headline, the opening body, and every flag — explicitly NOT the whole
 * article. A reviewer on a phone is deciding whether a piece is right, not proofreading it, and
 * scrolling nine paragraphs to reach an Approve button is what made that decision expensive.
 *
 * A pure function in its own module, not a slice inline in the panel, because the CUT POINT is the
 * part worth testing: an off-by-one that drops the paragraph carrying the piece's actual claim is
 * invisible in a rendered snapshot and obvious in a unit test.
 *
 * It returns only the OPENING, deliberately. A companion `rest` existed briefly so the panel could
 * render the two halves as adjacent elements; markdown does not survive that (a reference-style
 * link, a footnote or a fenced block straddling the cut all break), so the panel renders two whole
 * documents instead and there is nothing for a remainder to do. Note that this normalises as it
 * splits — blocks are trimmed and blank runs collapsed — so the excerpt is display markdown, not a
 * byte-exact prefix of the input, and it must never be the thing something is diffed or stored from.
 */

/** Paragraphs shown before the excerpt stops. Three is enough to carry a lede and its first turn. */
export const PHONE_EXCERPT_PARAGRAPHS = 3

export interface PhoneExcerpt {
  /** The markdown to render. Equal to the input when nothing was cut. */
  excerpt: string
  /** Blocks in the whole body — the denominator in "showing 3 of 9". */
  total: number
  shown: number
  truncated: boolean
}

/**
 * Split markdown into top-level blocks on blank lines.
 *
 * Blank-line separation is markdown's own block boundary, so this keeps a heading, a list, or a
 * fenced block whole rather than cutting through one — which is the difference between an excerpt
 * that ends mid-sentence and one that ends where a reader would have paused anyway.
 */
export function markdownBlocks(markdown: string): string[] {
  return markdown
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
}

/**
 * A block that renders NOTHING on its own: link and footnote definitions (`[f1]: https://…`).
 *
 * They have to travel with the excerpt. A definition lives at the foot of the article, so a cut at
 * three paragraphs always leaves it behind — and a reference-style link whose definition is missing
 * does not degrade to plain text, it renders as the literal `[the filing][f1]`, which reads as a
 * broken article rather than a shortened one. Carrying them costs no visible height.
 */
function isDefinitionBlock(block: string): boolean {
  const lines = block.split('\n').filter((line) => line.trim().length > 0)
  return lines.length > 0 && lines.every((line) => /^\s{0,3}\[[^\]]+\]:\s*\S/.test(line))
}

export function phoneExcerpt(
  markdown: string | null | undefined,
  paragraphs: number = PHONE_EXCERPT_PARAGRAPHS,
): PhoneExcerpt {
  const body = markdown ?? ''
  const blocks = markdownBlocks(body)

  // Definitions are not paragraphs, so they are neither counted nor cut — "the first 3 of 5" must
  // mean five things a reader would see.
  const visible = blocks.filter((block) => !isDefinitionBlock(block))
  const definitions = blocks.filter(isDefinitionBlock)

  // Nothing to cut: a piece already at or under the limit renders in full, and offers no control to
  // expand something that is already whole.
  if (visible.length <= paragraphs) {
    return { excerpt: body, total: visible.length, shown: visible.length, truncated: false }
  }

  return {
    excerpt: [...visible.slice(0, paragraphs), ...definitions].join('\n\n'),
    total: visible.length,
    shown: paragraphs,
    truncated: true,
  }
}
