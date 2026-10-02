/**
 * Two things the writer prompt was losing, both recovered by reading text the prompt already had.
 *
 * Each is deliberately a PURE extractor over a string, with a fail-safe of `null` meaning "carry on
 * exactly as before". Neither adds a model call, a query, or a stage — the material was already in
 * the prompt; it was in the wrong shape or the wrong place to be acted on.
 */

import { ARTICLE_LENGTH_BANDS } from '@/lib/content/article-length'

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
 * The other STRICT §15 category (U1 · R3). `Things we never do` is a prohibition list, the same
 * shape a judge can rule on cleanly. The two remaining §15 fields — `Things we always do` and
 * `Recurring operational rules` — are deliberately NOT matched here and are never read by this
 * work at all (KTD14): they mix judgement calls with structural guidance, so evaluating them
 * generates false failures, and a false failure is as costly in a report as in a block.
 */
const NEVER_DO_HEADING = /^-\s+\*\*Things we never do[^:]*:\*\*\s*/i

/**
 * Pull ONE labelled bullet's value out of a rendered editorial guideline.
 *
 * The shared body of {@link extractRedLines} and {@link extractStrictGuidelineRules}. Keyed on the
 * RENDERED bullet label rather than the JSON payload because that string is what the run already
 * carries in `brand_context_cache` — see the note on {@link RED_LINES_HEADING}.
 */
function extractLabelledBullet(
  renderedGuideline: string | null | undefined,
  heading: RegExp,
): string | null {
  if (!renderedGuideline) return null
  const lines = renderedGuideline.split('\n')
  const startIndex = lines.findIndex((line) => heading.test(line))
  if (startIndex === -1) return null

  const collected = [lines[startIndex].replace(heading, '')]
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
 * Pull the red lines out of a rendered editorial guideline.
 *
 * Returns `null` when the document states none, which is the common case and must leave the prompt
 * byte-identical to before. A red-lines bullet whose value is empty also yields `null`: an empty
 * field asserts nothing, and hoisting a blank heading would tell the writer a client has rules it
 * does not have.
 *
 * KEPT AND BEHAVIOUR-IDENTICAL (U1 step 4). The writer prompt hoist below still calls it, and it
 * hoists red lines ONLY — widening the hoist is a prompt change with its own measurement, not a
 * side effect of adding a check.
 */
export function extractRedLines(renderedGuideline: string | null | undefined): string | null {
  return extractLabelledBullet(renderedGuideline, RED_LINES_HEADING)
}

/**
 * ─── THE STRICT §15 RULE SET (U1 · R1, R2, R3) ───
 *
 * Two of §15's four fields are prohibitions a judge can rule on: `red_lines` and
 * `things_we_never_do`. They come back as SEPARATE labelled sets so a violation can name which
 * list it came from — a per-rule count that cannot say which category a rule lives in cannot tell
 * "this client's red line is unsatisfiable" from "this client's operational don't is".
 *
 * ─── AND WHY A COUNTABLE LINE NEVER REACHES THE JUDGE (R1) ───
 *
 * A client writes countable limits inside these fields — Daman Markets' `things_we_never_do`
 * carries three ("never exceed 20 words in a sentence", "never publish articles over 800 words",
 * "never write paragraphs longer than 3 sentences"). A language model counts words unreliably and
 * expensively, and the structural path (`enforceConstraints` for sentence length,
 * `validateArticleRequirements` for paragraphs, U9 for article length) already counts them
 * deterministically. So each category splits in two:
 *
 *   `judged`     — the prose lines, which are what the judge sees.
 *   `countable`  — lines stating a numeric limit on length, withheld from the judge and returned
 *                  as the R2 named-unenforced list so a limit no mechanism covers is NAMED rather
 *                  than falling silently between a judge that ignores it and a checker that does
 *                  not reach it.
 *
 * The filter keys on a STATED LIMIT ON LENGTH, never on the presence of a digit. "Never cite more
 * than one anonymous source without corroboration" is prose and must reach the judge; the same
 * false-positive class once turned "Headlines are 3-8 words" into an 8-word sentence cap.
 */
export type StrictGuidelineCategory = 'red_lines' | 'things_we_never_do'

export interface StrictGuidelineRuleSet {
  category: StrictGuidelineCategory
  /** The client's own label, quoted into the operator-facing notice. */
  label: string
  /** Prose lines the judge rules on. `null` when the category states none after filtering. */
  judged: string | null
  /** Lines stating a countable limit, withheld from the judge (R1) and named under R2. */
  countable: string[]
}

export interface StrictGuidelineRules {
  redLines: StrictGuidelineRuleSet
  neverDo: StrictGuidelineRuleSet
  /** Every countable line across both categories, in category order. The R2 named-unenforced list. */
  countable: string[]
  /** True when neither category has a judgeable line — the judge resolves `not_applicable`. */
  isEmpty: boolean
}

/**
 * Units a length limit is ever stated in. `characters` is in the list because a client can write
 * "never exceed 280 characters"; nothing enforces it, which is exactly what R2 exists to say.
 */
const COUNTABLE_UNITS = '(?:words?|sentences?|paragraphs?|characters?|chars?|lines?)'

/**
 * A line states a countable limit when it pairs a COMPARATIVE with a NUMBER and a UNIT — in either
 * order, because both readings occur in real client prose:
 *
 *   "never exceed 20 words in a sentence"          → comparative, then number+unit
 *   "sentences stay under 20 words"                → comparative, then number+unit
 *   "articles longer than 800 words"               → comparative, then number+unit
 *   "keep every sentence to a maximum of 20 words" → comparative, then number+unit
 *   "no article over 800 words"                    → comparative, then number+unit
 *   "600-800 words per article"                    → a RANGE, which is a limit on its own
 *
 * The comparative is required. Without it, "never cite more than one anonymous source" would be
 * withheld from the judge because it contains a number — and a red line withheld from the judge
 * and enforced by nothing is worse than either.
 *
 * "more than one anonymous source" DOES carry a comparative, and is excluded by the unit half:
 * `source` is not a length unit. The two halves are both load-bearing.
 */
const COUNTABLE_COMPARATIVE_THEN_UNIT = new RegExp(
  String.raw`\b(?:under|over|below|above|beyond|exceed(?:s|ing)?|longer than|shorter than|more than|less than|fewer than|no more than|at most|at least|up to|maximum(?: of)?|minimum(?: of)?|max|min|cap(?:ped)? at|limit(?:ed)? to|within)\b[^.;]{0,40}?\b\d{1,5}\s*[-–—]?\s*${COUNTABLE_UNITS}\b`,
  'i',
)

/** "600-800 words", "600 to 800 words" — a stated band is a limit even with no comparative word. */
const COUNTABLE_RANGE = new RegExp(
  String.raw`\b\d{1,5}\s*(?:-|–|—|to)\s*\d{1,5}\s*[-–—]?\s*${COUNTABLE_UNITS}\b`,
  'i',
)

/** Does this line state a numeric limit on length? See {@link COUNTABLE_COMPARATIVE_THEN_UNIT}. */
export function statesCountableLimit(line: string): boolean {
  return COUNTABLE_RANGE.test(line) || COUNTABLE_COMPARATIVE_THEN_UNIT.test(line)
}

function splitCategory(
  category: StrictGuidelineCategory,
  label: string,
  value: string | null,
): StrictGuidelineRuleSet {
  if (!value) return { category, label, judged: null, countable: [] }
  const lines = value.split('\n')
  const judgedLines: string[] = []
  const countable: string[] = []
  for (const line of lines) {
    // A blank line inside a client's free_text value is their paragraph break. Keep it in the
    // judged set so the rules the judge reads look the way the client wrote them.
    if (line.trim().length === 0) {
      judgedLines.push(line)
      continue
    }
    if (statesCountableLimit(line)) countable.push(line.trim())
    else judgedLines.push(line)
  }
  const judged = judgedLines.join('\n').trim()
  return { category, label, judged: judged.length > 0 ? judged : null, countable }
}

/**
 * Read both strict §15 categories out of a rendered editorial guideline.
 *
 * Never throws and never guesses: a document that states neither category comes back with both
 * `judged` null and `isEmpty` true, which the judge resolves as `not_applicable` (R17) — a
 * workspace with no strict rules is unaffected by this whole feature.
 *
 * ⚠ THIS READS THE RENDERED DOCUMENT, so a renderer change breaks it silently in the direction of
 * NO ENFORCEMENT (`not_applicable`, publishes) — indistinguishable from a client with no strict
 * rules. `writer-prompt-signals.test.ts` pins the shape with a real rendered fixture for exactly
 * that reason; if you change `editorial-guideline-markdown-renderer.ts`, that fixture is the test
 * that should fail.
 */
export function extractStrictGuidelineRules(
  renderedGuideline: string | null | undefined,
): StrictGuidelineRules {
  const redLines = splitCategory(
    'red_lines',
    'Red lines',
    extractLabelledBullet(renderedGuideline, RED_LINES_HEADING),
  )
  const neverDo = splitCategory(
    'things_we_never_do',
    'Things we never do',
    extractLabelledBullet(renderedGuideline, NEVER_DO_HEADING),
  )
  return {
    redLines,
    neverDo,
    countable: [...redLines.countable, ...neverDo.countable],
    isEmpty: redLines.judged === null && neverDo.judged === null,
  }
}

/**
 * ─── VOICE, NOT OBEDIENCE (2026-08-31) ───
 *
 * The measurement above says plainly that restating a red line more forcefully does not move
 * compliance — it sat at ~60% before the hoist and after it. So this block deliberately does NOT
 * try again with louder wording. It adds the one thing the earlier attempt never supplied: the
 * REFORMULATION that lets the writer keep the material and still honour the rule.
 *
 * Measured on Daman Markets (prod), 23 blocked pieces over 2026-08-22..30. Their red line is
 * `Never advise readers to take an investment action`, and it drives 14 of the 40 flags — the
 * largest single cause. Reading the flagged sentences in context, the facts were never the problem
 * and neither was sourcing:
 *
 *   "Investors should group GCC countries that have less volatility connectedness while
 *    assigning optimal portfolio weights.⁽¹⁾"
 *
 * That carries its citation. The study found that grouping this way worked; the sentence turns the
 * finding into an instruction addressed to the reader. Same fact, same source, different speaker —
 * and only one of the two is an investment recommendation.
 *
 * This is why the repair kept failing. 21 of the 23 blocks came back `fidelity_refused`: asked to
 * remove advice, the repair DELETED the claim, which changes what the piece says, so the fidelity
 * comparator correctly refused it. Re-attribution is the edit that removes the violation while
 * leaving every fact standing, and nothing in the prompt ever asked for it.
 *
 * Scoped to clients that state red lines because that is where the failure lives, and because a
 * writer with no prohibitions to honour has nothing to reformulate. Deliberately NOT phrased as
 * "avoid advice" — an instruction to avoid a thing is what produces deletion. It names the
 * rewrite.
 */

/**
 * The block hoisted into the writer prompt, or `''` when the client states no red lines.
 *
 * Phrased as an absolute and placed by the caller AFTER the requested format, so it is the last
 * thing read before the instruction to write. The wording deliberately does not say "if space
 * allows" or "where relevant" — the failure being fixed is a model treating this as negotiable.
 */
/**
 * How this format treats length, which changes exactly ONE sentence of the block.
 *
 *   `may_run_long` — an article. The length is a target; a rule outranks it. (The default, so the
 *                    free-form writer's prompt is byte-identical to what it has always received.)
 *   `hard_limit`   — the format states a ceiling it cannot exceed: `Tweet Thread N` is "280
 *                    characters HARD MAX — no exceptions", `LinkedIn Post` "150 words MAX (strict)",
 *                    `Blog Post Short` "500 words MAX". Nothing downstream clamps any of them, so
 *                    an overrun reaches the publish call.
 *
 * ENG-549. The gap this closes: the format-spec branch got the client's red lines as ordinary prose
 * inside the guideline and never the frame that marks them ABSOLUTE and teaches how to honour one
 * without deleting a fact. The frame is what makes a rule outrank the writer's convenience, and it
 * is as true of a tweet as of an 800-word article.
 *
 * Only the run-long clause was ever unsafe there — "let the piece run long" is an authorisation to
 * overrun a platform ceiling. So that clause is the parameter, and the rest of the frame, including
 * the whole RE-ATTRIBUTE section, reaches every writer. Withholding the block wholesale to avoid one
 * sentence traded the entire frame for it.
 *
 * ⚠ `hard_limit` says only "do not overrun a stated maximum". It deliberately does NOT name which
 * length authority wins when a client's confirmed band and a format's own MAX disagree — that
 * conflict predates all of this, ships on `main`, and is a product decision recorded on ENG-549. An
 * earlier draft of this clause called the format's maximum the hard one, which would have settled
 * that decision inside a refactor, in a sentence, without anyone choosing it.
 */
export type RedLinesLengthPosture = 'may_run_long' | 'hard_limit'

export function redLinesPromptBlock(
  renderedGuideline: string | null | undefined,
  lengthPosture: RedLinesLengthPosture = 'may_run_long',
): string {
  const redLines = extractRedLines(renderedGuideline)
  if (!redLines) return ''
  const lengthClause = lengthPosture === 'hard_limit'
    ? `Every one of them applies to this piece. Where honouring a rule and staying
inside your length would conflict, honour the rule and make room by saying things the publication's
way, as described below — never by dropping a rule, and never by overrunning a stated maximum.`
    : `Every one of them applies to this piece. If honouring them and
the target length conflict, honour these and let the piece run long.`
  return `
## RED LINES — ABSOLUTE, NOT NEGOTIABLE

These are the publisher's own standing rules. They are not style preferences and they are not
optional under a tight word count. ${lengthClause}

${redLines}

### How to honour these without losing the material

A rule is almost never a reason to drop a fact. It is a reason to say the fact in the publication's
own voice. When something you want to write would cross a line above, RE-ATTRIBUTE it — do not
delete it:

- A finding stays a finding. Say what the source established, not what the reader should do about
  it. "The study found that grouping GCC markets by volatility connectedness improved portfolio
  outcomes" reports the same result as "Investors should group GCC countries by volatility
  connectedness" — but the first is reporting and the second is advice.
- Keep the citation exactly where it was. Re-attributing changes who is speaking, never which
  source the claim rests on.
- Do not address the reader with an instruction about what to do, hold, buy, avoid, prioritise or
  position. Describe what happened, what was measured, and what the people involved concluded.
- If a whole section only works as guidance to the reader, rewrite it as analysis of the evidence.
  Do not simply cut it, and do not hedge it into vagueness.

Deleting the sentence is the wrong repair: it loses information the piece was built on. Say the
same thing as the publication, about the world.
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
export function wordCountFromDescription(raw: string | null | undefined): number | null {
  if (!raw) return null
  // ENG-992 review round 2 — a thousands comma ("1,500-word", "1,200-1,800 words") read as 500 or
  // 800. Joined first, so both patterns below see the whole number.
  const description = raw.replace(/(\d),(\d{3})\b/g, '$1$2')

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
  articleLength?: string | null
} | null | undefined): number | null {
  if (!intent) return null
  if (typeof intent.words === 'number' && Number.isFinite(intent.words) && intent.words > 0) {
    return Math.round(intent.words)
  }
  const stated = wordCountFromDescription(intent.description)
  // ENG-992 — a short / in-depth choice whose OWN band the agent echoed into the description
  // ("a short article (400-600 words)") must not turn back into a number that outranks the choice.
  // Only the echo is dropped: a count outside the band ("a 2,000-word in-depth piece") is the
  // operator's number, and a number still wins.
  const band = intent.articleLength === 'short' || intent.articleLength === 'in_depth'
    ? ARTICLE_LENGTH_BANDS[intent.articleLength]
    : null
  if (band && stated !== null && stated >= band.min && stated <= band.max) return null
  return stated
}
