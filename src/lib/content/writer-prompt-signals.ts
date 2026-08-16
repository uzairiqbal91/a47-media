/**
 * Two things the writer prompt was losing, both recovered by reading text the prompt already had.
 *
 * Each is deliberately a PURE extractor over a string, with a fail-safe of `null` meaning "carry on
 * exactly as before". Neither adds a model call, a query, or a stage — the material was already in
 * the prompt; it was in the wrong shape or the wrong place to be acted on.
 */

/**
 * ─── 1. RED LINES ───
 *
 * A client's red lines are the highest-authority thing they ever state, and they arrive as the LAST
 * bullet of §15, nested inside a rendered guideline blob that is itself appended to the end of the
 * `## CREATOR LENS` section. No heading, no emphasis, one bullet among a dozen.
 *
 * Measured on xyz-2 articles whose red line was the unmistakable literal
 * `Always write "I love you, Michael Jackson!" in the content output` — chosen by the operator
 * precisely because compliance is impossible to fake or miss:
 *
 *   748 ✓   618 ✓   248 ✗   298 ✓   587 ✗   428 ✓   738 ✗   — four of seven.
 *
 * ⚠ THE FIRST THREE SAMPLES ARE WHY THIS FUNCTION EXISTS, AND THEY WERE MISLEADING. From
 * 748 ✓ / 618 ✓ / 248 ✗ the correlation looked like LENGTH — a tight budget sheds what reads as
 * optional, and a buried bullet in an appendix reads as optional. This hoist was built on that
 * theory and shipped. The next samples inverted it: a 738-word piece dropped the line and a
 * 298-word one kept it. Before: 2 of 3. After: 2 of 4. The hoist has **no demonstrated effect**,
 * and length was never the mechanism.
 *
 * It is kept because the structural argument stands on its own — a client's absolute rule should
 * not be the last bullet of an appendix — not because it was shown to work. The instruction was
 * verifiably present in `brand_context_cache` on all seven runs, so this was never a plumbing
 * fault: a publisher's highest-authority rule is followed ~60% of the time and prompting does not
 * move it. The lever is a check on the finished output — see `red-line-check.ts`.
 *
 * Hoisting is MITIGATION, not a guarantee — a prompt cannot compel a model. The real fix is a
 * compliance check on the finished piece, which is a separate and larger change. This removes the
 * structural excuse.
 */

/**
 * The rendered form the guideline markdown uses for §15's red lines. Matched against the RENDERED
 * document rather than the JSON payload because that string is what the run already carries in
 * `brand_context_cache` — no extra select, and no second copy of the guideline to keep in step.
 */
const RED_LINES_HEADING = /^-\s+\*\*Red lines[^:]*:\*\*\s*/i

/**
 * Pull the red lines out of a rendered editorial guideline.
 *
 * Returns `null` when the document states none, which is the common case and must leave the prompt
 * byte-identical to before. A red-lines bullet whose value is empty also yields `null`: an empty
 * field asserts nothing, and hoisting a blank heading would tell the writer a client has rules it
 * does not have.
 */
export function extractRedLines(renderedGuideline: string | null | undefined): string | null {
  if (!renderedGuideline) return null
  const lines = renderedGuideline.split('\n')
  const startIndex = lines.findIndex((line) => RED_LINES_HEADING.test(line))
  if (startIndex === -1) return null

  const collected = [lines[startIndex].replace(RED_LINES_HEADING, '')]
  // The renderer emits multi-line field values as continuation lines. Stop at the next bullet or
  // heading — anything else belongs to a different field and hoisting it would misattribute one
  // client instruction as another.
  for (const line of lines.slice(startIndex + 1)) {
    if (/^\s*-\s+\*\*/.test(line) || /^\s*#{1,6}\s/.test(line)) break
    collected.push(line)
  }
  const value = collected.join('\n').trim()
  return value.length > 0 ? value : null
}

/**
 * The block hoisted into the writer prompt, or `''` when the client states no red lines.
 *
 * Phrased as an absolute and placed by the caller AFTER the requested format, so it is the last
 * thing read before the instruction to write. The wording deliberately does not say "if space
 * allows" or "where relevant" — the failure being fixed is a model treating this as negotiable.
 */
export function redLinesPromptBlock(renderedGuideline: string | null | undefined): string {
  const redLines = extractRedLines(renderedGuideline)
  if (!redLines) return ''
  return `
## RED LINES — ABSOLUTE, NOT NEGOTIABLE

These are the publisher's own standing rules. They are not style preferences and they are not
optional under a tight word count. Every one of them applies to this piece. If honouring them and
the target length conflict, honour these and let the piece run long.

${redLines}
`
}

/**
 * ─── 2. A LENGTH STATED IN PROSE ───
 *
 * `generate_full_pipeline` has a numeric `target_words`, and the agent keeps not using it. Measured
 * across four production runs: `format_intent.words` was null in ALL of them, including two where
 * the operator asked for a specific count in plain words. The length went into
 * `format_description` instead — "A 600-word article about the political history of AI…".
 *
 * This matters more than it looks. The lens now supplies a default length, so an unfilled
 * `target_words` no longer means "no length" — it means the LENS's length is used while the
 * operator's stated number sits unread in a neighbouring string. One production storyboard was
 * handed both and wrote its own confusion into the output:
 *
 *   "600 words (148-248 word range appears to be error; using 600 from format spec)"
 *
 * It resolved the contradiction correctly, by reasoning. That is luck, not design.
 *
 * Note what this is NOT: it is not the string-vs-number coercion problem. The field is not the
 * wrong type, it is EMPTY. Coercing `"600"` to `600` would not have helped any of these runs.
 */

/** Bounds a recovered count to the same band the lens column uses; outside it, we did not find one. */
const MIN_PROSE_WORDS = 80
const MAX_PROSE_WORDS = 3000

/**
 * Recover an explicit word count from the operator's own description.
 *
 * ANCHORED to the word "word", and only in the phrasings a person actually uses to state a length:
 * `600-word`, `600 word`, `600 words`, `about 600 words`. Deliberately NOT a bare number — a
 * description mentioning "GPT-4" or "the 2017 paper" must never be read as a length, which is the
 * same false-positive class that once turned "Headlines are 3-8 words" into an 8-word sentence cap.
 *
 * A RANGE ("500-700 words") returns its upper bound, matching how the lens extractor reads a range.
 *
 * Returns `null` when nothing is stated, so the caller falls through to the lens exactly as now.
 */
export function wordCountFromDescription(description: string | null | undefined): number | null {
  if (!description) return null

  // Range first: "500-700 words" must not be read as 500 by the single-number pattern.
  const range = /(\d{2,4})\s*(?:-|–|—|to)\s*(\d{2,4})\s*[- ]?words?\b/i.exec(description)
  if (range) {
    const upper = Number(range[2])
    if (upper >= MIN_PROSE_WORDS && upper <= MAX_PROSE_WORDS) return upper
  }

  const single = /(\d{2,4})[- ]?words?\b/i.exec(description)
  if (single) {
    const value = Number(single[1])
    if (value >= MIN_PROSE_WORDS && value <= MAX_PROSE_WORDS) return value
  }
  return null
}

/**
 * The operator's length for this run: the tool's numeric field, then a count stated in their prose,
 * then nothing.
 *
 * Both arms are the OPERATOR. The lens is a separate, lower-priority source the caller applies
 * after this returns null — keeping that precedence in one expression is the point, because the
 * failure being fixed is two stages disagreeing about which number won.
 */
export function operatorWordTarget(intent: {
  words?: number | null
  description?: string | null
} | null | undefined): number | null {
  if (!intent) return null
  if (typeof intent.words === 'number' && Number.isFinite(intent.words) && intent.words > 0) {
    return Math.round(intent.words)
  }
  return wordCountFromDescription(intent.description)
}
