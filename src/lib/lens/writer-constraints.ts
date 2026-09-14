/**
 * The constraints block the writer receives above the lens prose.
 *
 * WHAT SHIPS: two blocks, and which one a client gets is decided by whether a PERSON confirmed its
 * four values (`src/lib/clients/lens-writer-constraints.ts`).
 *
 *   unconfirmed — house values under arm D's heading, claiming nothing about where they came from
 *   confirmed   — the confirmed values under arm E's heading, which asserts derivation
 *
 * Both headings are arm text verbatim. Arm C/D carries the only arm-generic result the spike found
 * significant — "a structured block exists at all", −1.83 violations, p=0.0002
 * (`scripts/evidence/2026-08-05-projection-delivery-spike.md`) — and the D → E heading step is the only
 * wording contrast it found significant, −1.40, t=2.44, p=0.019. Read that doc's Limits section
 * before quoting any number from it: one client, one article, one model, arm confounded with batch,
 * and absolute rates it tells you not to trust.
 *
 * The confirmed arm is the doc's own open question taken up: it says a *truthful* "derived from this
 * lens" heading being worth ~1.40 is an argument for building the thing that makes it truthful.
 * Operator confirmation is that thing, and it is the ONLY way into this branch.
 *
 * The extraction below reaches NO prompt, on either arm. It survives as the pre-fill for the
 * operator-confirmation card, where a person sees each value before it binds anything. That is why
 * its known defects are tolerable: they are operator-visible there, and silent nowhere.
 *
 * ─── Why the header used to be five sections long, and is not any more ───
 *
 * Six review rounds found a P1 in each of the previous round's fixes. The code converged; the
 * COMMENTS did not. The last round diagnosed the generator: an evidentiary narrative written into a
 * source file faster than anyone could check it, resting on figures — 140 trials, 6.10, 5.10,
 * t=4.29 — that exist in NO committed artifact. The cited doc records 120 trials over arms A–E.
 *
 * A LATER ROUND OF FIXES THEN COMMITTED THE SAME OFFENCE ONE LEVEL UP, so state this precisely:
 * `scripts/spike-projection-delivery.ts` DEFINES arms F, G and H. No committed artifact records a
 * result for any of them, and the doc says plainly that "no arm tested a heading that asserts the
 * limits bind this publication without also claiming derivation" — which is arm F's heading. So
 * whether F/G/H ever executed is NOT something this file can tell you, and the sentence that used
 * to sit here asserting they "were run but never written up" was itself the unbacked claim this
 * paragraph exists to forbid.
 *
 * So this header states only what the doc can support. If you want the F/G/H numbers, RUN them and
 * put them in the analysis doc with their n, sd and test against control — then cite the doc. Do
 * not reintroduce them here.
 */

/**
 * House defaults, used for any constraint the lens does not state — and, since the provenance work,
 * for every client nobody has confirmed constraints for (R6).
 *
 * Exported because the confirmation card seeds its inputs from them when extraction recovers
 * nothing, and a second copy of these two numbers in the UI would be a place for the writer's limits
 * and the operator's starting point to drift apart.
 */
export const HOUSE_DEFAULTS: { maxSentenceWords: number; maxParagraphSentences: number } = {
  maxSentenceWords: 20,
  maxParagraphSentences: 4,
}

/**
 * Plausibility bands. A derived value outside its band is REJECTED to the house default and does
 * NOT count as derived.
 *
 * Review found the numeric patterns matching the wrong referent — a lens saying "Headlines are 3-8
 * words" produced `max_sentence_words: 8`, capping every sentence in every piece at eight words.
 * Anchoring the patterns to `sentence` (below) is the real fix; this is the backstop, because the
 * cost of the two directions is not symmetric. A missed limit falls back to a default and the block
 * stays correct. A wrong one puts a number in front of the writer the client never asked for AND
 * flips the heading to claim the lens said it.
 *
 * Exported since the provenance work: the confirmation route rejects an out-of-band value rather
 * than storing it, and the card labels its inputs with the same bounds. A literal in either place
 * would be a second definition of "plausible" that nothing keeps in step with this one.
 */
export const PLAUSIBLE_SENTENCE_WORDS = { min: 5, max: 60 }
export const PLAUSIBLE_PARAGRAPH_SENTENCES = { min: 1, max: 10 }
export const PLAUSIBLE_PARAGRAPH_WORDS = { min: 20, max: 200 }
/**
 * Band for a whole ARTICLE, not a sentence — and the same numbers the DB CHECK enforces
 * (`20260816_lens_target_article_words.sql`), pinned equal by a test so the two cannot drift.
 *
 * The floor rejects a workspace whose "samples" were pasted fragments (three live rows average
 * 32-33 words); the ceiling rejects a test workspace that pasted whole reports (4,240). Both are
 * left NULL rather than clamped: a clamp turns "we do not know" into a confident number, which is
 * the behaviour this whole column exists to remove.
 */
export const PLAUSIBLE_ARTICLE_WORDS = { min: 80, max: 3000 }

/**
 * A target length as the writer should be TOLD it, rather than a bare average.
 *
 * A single number reads as a quota and produces stilted padding or truncation near the boundary;
 * publications write to a range. ±25% around the measured mean turns xyz-2's 198 into "about
 * 150-250 words" — which is, exactly, what that client's own deleted §5 stated for its dominant
 * format. The samples and the client's written policy independently agree, which is the strongest
 * evidence available that the band is the right shape.
 */
export function articleWordBand(target: number): { min: number; max: number } {
  const spread = Math.round(target * 0.25)
  return { min: Math.max(1, target - spread), max: target + spread }
}

/**
 * The band to SUGGEST to an operator confirming a cap, which is a different job from the ±25%
 * above and that is why two derivations coexist.
 *
 * `articleWordBand` phrases a target for a PROMPT: it is deliberately generous because a writer
 * told a narrow range near the boundary pads or truncates, and nothing counts the result. This one
 * seeds a band the length check COUNTS AGAINST, so it is tighter — ±15%, which is where the one
 * real client band sits (Daman's 600-800 around a 700 target is ±14%). Rounded to the nearest 25
 * because an operator confirms "600 to 800", never "595 to 805", and clamped to the same
 * plausibility bounds the band fields and the DB CHECK enforce so a suggestion is never a value
 * the save would refuse.
 *
 * Null for anything that is not a usable target: a workspace with no stored length gets no
 * suggestion rather than a suggestion built on a guess.
 */
export function suggestedArticleWordBand(
  target: number | null | undefined,
): { min: number; max: number } | null {
  if (typeof target !== 'number' || !Number.isFinite(target) || target <= 0) return null
  const rounded = Math.round(target)
  const toQuarterHundred = (value: number) => Math.round(value / 25) * 25
  const clamp = (value: number) =>
    Math.min(PLAUSIBLE_ARTICLE_WORDS.max, Math.max(PLAUSIBLE_ARTICLE_WORDS.min, value))
  return {
    min: clamp(toQuarterHundred(rounded * 0.85)),
    max: clamp(toQuarterHundred(rounded * 1.15)),
  }
}

/**
 * The seed the 2026-08-16 backfill wrote, recomputed in TypeScript.
 *
 * ONE definition, so the card's provenance line ("derived from N onboarding samples, avg X words")
 * is checked against the same arithmetic the migration used rather than a second, drifting one:
 * `round(avg_words_per_sample)`, skipped entirely when the average falls outside the plausibility
 * band. Skipped means NULL, never clamped — a clamp turns "these samples were pasted fragments"
 * into a confident number, which is the behaviour the whole column exists to remove.
 *
 * The equality this feeds is a HEURISTIC, not proof of derivation: an operator who re-types the
 * exact seeded value gets the derived label. That is accepted — the alternative is an attribution
 * column on a value that deliberately carries none.
 */
export function seedTargetFromSampleAverage(
  avgWordsPerSample: number | null | undefined,
): number | null {
  if (typeof avgWordsPerSample !== 'number' || !Number.isFinite(avgWordsPerSample)) return null
  const rounded = Math.round(avgWordsPerSample)
  if (rounded < PLAUSIBLE_ARTICLE_WORDS.min || rounded > PLAUSIBLE_ARTICLE_WORDS.max) return null
  return rounded
}

/**
 * "about 150-250 words" — the one phrasing every stage uses, so no two prompts disagree.
 *
 * When a CONFIRMED band exists it wins outright, because that band is what the finished piece is
 * judged against: instructing the writer a ±25% range while counting it against a ±15% one
 * manufactures violations the writer was never asked to avoid. The target-derived phrasing is the
 * band-less fallback only.
 */
export function articleLengthPhrase(
  target: number | null | undefined,
  confirmedBand?: { min: number | null; max: number | null } | null,
): string | null {
  const min = typeof confirmedBand?.min === 'number' ? confirmedBand.min : null
  const max = typeof confirmedBand?.max === 'number' ? confirmedBand.max : null
  if (min !== null && max !== null) return `${min}-${max} words`
  if (min !== null) return `at least ${min} words`
  if (max !== null) return `no more than ${max} words`
  if (typeof target !== 'number' || !Number.isFinite(target) || target <= 0) return null
  const band = articleWordBand(Math.round(target))
  return `about ${band.min}-${band.max} words`
}
/**
 * The writer's length line — ONE definition, for every branch that writes prose (ENG-549).
 *
 * ─── WHY THIS IS A FUNCTION AND NOT A STRING IN A BRANCH ───
 *
 * It used to be assembled inline inside `pipeline.ts`'s free-form text branch, and the second text
 * branch beside it simply had no length line at all — so a client who confirmed 600-800 words was
 * told nothing about length on 17 live articles across two real clients. Nobody removed it; it was
 * never there, and nothing compared the two branches.
 *
 * Two paths that must be kept in sync is the root cause of that whole class (ENG-548, ENG-549). A
 * shared function is the smallest thing that ends it for this constraint: a branch cannot forget a
 * line it does not write.
 *
 * ─── PRECEDENCE: the operator's number, then the lens's, then silence ───
 *
 * The operator wins because a request is a specific instruction about THIS piece and the lens is a
 * standing default. The lens comes second because its value is measured from the client's own
 * published articles.
 *
 * The third arm says NOTHING, deliberately. It used to say "No fixed length — match what the
 * requested format naturally calls for", which sounds permissive and is not: the storyboard handed
 * to the same prompt carries per-section word budgets, so "no fixed length" was overridden by an
 * outline the writer treated as the spec. Silence leaves the storyboard as the only voice on
 * length, which is honest.
 *
 * The CONFIRMED band is what the finished piece is COUNTED against at the guideline check.
 * Instructing a ±25% range and judging a ±15% one is two derivations of the same length
 * disagreeing, which manufactures violations the writer was never asked to avoid.
 */
export function buildLengthLine(args: {
  /** An operator's per-run word target, when one was set. */
  operatorWords: number | null
  targetArticleWords: number | null | undefined
  articleLength: { min: number | null; max: number | null } | null | undefined
}): string {
  const { operatorWords, targetArticleWords, articleLength } = args
  if (operatorWords) return `Target length: about ${operatorWords} words.`

  const confirmedBand = articleLength ?? null
  const phrase = articleLengthPhrase(targetArticleWords, confirmedBand)
  if (!phrase) return ''

  const hasConfirmedBand = confirmedBand?.min != null || confirmedBand?.max != null
  return hasConfirmedBand
    ? `Target length: ${phrase} — the length this publication requires, and the piece is checked against it.`
    : `Target length: ${phrase} — the length this publication actually writes.`
}

export const PLAUSIBLE_OPENING_SUMMARY_WORDS = { min: 10, max: 80 }

export type ResearchPosture = 'evergreen' | 'current_news'

export interface ArticleRequirements {
  maxParagraphWords: number
  openingSummary: {
    enabled: boolean
    bulletCount: number
    maxWordsPerBullet: number
  }
}

/**
 * The text pipeline.ts passes when a workspace has no lens at all.
 *
 * Exported so the call site and this module cannot drift: `buildLensPromptBlock` emits NO block for
 * it — see the suppression branch for why.
 */
export const NO_LENS_SENTINEL = '(No creator lens defined)'

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
}

/**
 * Clauses that REJECT a rule rather than state one.
 *
 * Scoped to a rule REFERENCE, not to a bare negation. The first version of this cue list was a flat
 * lexicon (`avoid`, `do not`, `don't`, `never use`, …) tested against the WHOLE LINE, and it was
 * wrong in both directions:
 *
 *   - False negatives, the worse half. `Avoid long, winding sentences; keep sentences to no more
 *     than 18 words.` dropped the entire line, so the client's stated 18 vanished and the block
 *     printed the house default of 20 — LOOSER than their own rule — under a heading claiming it was
 *     derived from their lens. `Do not exceed 15 words per sentence.` and `Never use more than 20
 *     words in a sentence.` are rules, not rejections of rules, and were discarded outright.
 *   - False positives it never caught. `We don’t use rigid rules like "no more than 15 words"` with
 *     a TYPOGRAPHIC apostrophe (U+2019) missed the ASCII `don't` in the list and derived 15 anyway.
 *
 * A rejection names the thing it rejects: a rule, a formula, a prescription — usually quoting it. So
 * the cue requires a negation AND a rule-noun near it, apostrophes are normalised, and a number
 * sitting inside quotation marks is never read as a limit whatever the surrounding words say.
 *
 * This is still a lexicon and therefore still fail-open at the edges (`It is a myth that…` is
 * covered; some unseen phrasing will not be). The band, the noun anchors and the quote guard are
 * what keep that from mattering much.
 */
const REJECTION_CUE =
  /\b(?:avoid|avoids|avoiding|do not|don't|does not|doesn't|never|reject|rejects|resist|forget|instead of|rather than|as opposed to|myth|misconception)\b[^.]{0,60}?\b(?:rules?|formula(?:s|e)?|prescriptions?|guidelines?|templates?|checklists?|word ?counts?|word ?limits?|limits?|caps?|ceilings?|quotas?|arbitrary numbers?)\b/i

/** Straight and curly quotation marks, so a quoted example reads the same either way. */
function normalizeQuotes(s: string): string {
  return s.replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"')
}

/** Character ranges inside quotation marks — a quoted rule is an EXAMPLE, never this lens's limit. */
function quotedSpans(clause: string): Array<[number, number]> {
  const spans: Array<[number, number]> = []
  for (const m of clause.matchAll(/(['"])(.*?)\1/g)) {
    if (m.index !== undefined) spans.push([m.index, m.index + m[0].length])
  }
  return spans
}

function isInsideQuotes(clause: string, index: number): boolean {
  return quotedSpans(clause).some(([start, end]) => index >= start && index < end)
}

function toNumber(raw: string): number | null {
  if (!Object.prototype.hasOwnProperty.call(NUMBER_WORDS, raw.toLowerCase())) {
    const n = Number.parseInt(raw, 10)
    return Number.isFinite(n) && n > 0 ? n : null
  }
  return NUMBER_WORDS[raw.toLowerCase()]
}

function inBand(n: number, band: { min: number; max: number }): boolean {
  return n >= band.min && n <= band.max
}

/**
 * Candidate LINES: one entry per source line, horizontal whitespace collapsed within each.
 *
 * NOT THE DOCUMENT: the original flattened everything (`replace(/\s+/g, ' ')`) before matching. The
 * flattening was not itself the defect — `[^.]` already spans newlines — but it hid the real one:
 * the prohibition windows are bounded by a PERIOD, and markdown bullets do not end in one. So
 *
 *     - Rhetorical questions are welcome and keep the piece conversational
 *     - Exclamation points appear only in emoji-prefixed headlines
 *
 * matched `rhetorical questions` … `only in` ACROSS the two bullets, and a lens that explicitly
 * welcomes rhetorical questions had them rendered as forbidden.
 *
 * NOT SPLIT INTO CLAUSES EITHER, any more. A previous round split at `;` and dashes so a rejection
 * cue could not discard a rule beside it; that split cut `10–20` mid-token and destroyed every
 * en/em-dash range. `rejectsARule` is what saves the "Avoid long, winding sentences; keep sentences
 * to no more than 18 words." case now — by requiring the cue to name a RULE, not by cutting the
 * string. Nothing here is cut.
 *
 * KNOWN LIMIT, stated because a comment that implies otherwise is how the last three defects
 * survived: a line is not a scope. A markdown paragraph is one line and can carry several
 * sentences, so a cue in one sentence still reaches a number in the next, and a `sentences … N
 * words` window still walks across a `;` into a different unit's rule. Review round 4 has both
 * directions on record. Do not read per-line matching as per-rule matching.
 */
function candidateLines(lensText: string): string[] {
  return normalizeQuotes(lensText)
    .split('\n')
    .map((line) => line.replace(/[^\S\n]+/g, ' ').trim())
    .filter((line) => line.length > 0)
}

/**
 * Does a rejection on this line govern a limit stated on it?
 *
 * Applied to the LINE and to NUMERIC extraction only, and that scoping is the whole design.
 *
 * A previous round split lines into clauses so a cue could not discard a rule beside it. That
 * split then (a) severed `10–20` mid-token, losing every en/em-dash range and silently shipping
 * the looser house default, (b) severed a rejection from the number it rejected, so
 * "We reject rigid formulas — sentences of no more than 15 words — and write to the ear" derived
 * 15 and claimed the lens asked for it, and (c) severed a subject from its own limit across a
 * parenthetical. The two halves pull in opposite directions, so no split position fixes both.
 *
 * The cue does not need splitting; it needs an OBJECT. A rejection names the thing it rejects — a
 * rule, a formula, a word count, a cap. "Avoid long, winding sentences; keep sentences to no more
 * than 18 words." rejects a STYLE and states a limit: no rule-noun, no veto, 18 derived. "We
 * reject rigid formulas — … 15 words — …" rejects a RULE: veto. One line-level test, and ranges
 * and parentheticals stay intact because nothing is cut.
 *
 * Prohibitions never consult this. `never` is both a rejection word and the module's own
 * prohibition verb, so vetoing on it turned "Exclamation points never appear in body text, per
 * house rules." into `allowed` — a false PERMISSION, the mirror of the false limit this all exists
 * to prevent. Prohibitions are guarded by the quote check instead.
 */
function rejectsARule(line: string): boolean {
  return REJECTION_CUE.test(line)
}

export interface DerivedConstraints {
  maxSentenceWords: number
  maxParagraphSentences: number
  forbidBodyQuestions: boolean
  forbidBodyExclamations: boolean
  /** The carve-out the lens actually stated, e.g. "the closing engagement prompt". */
  questionExemption: string | null
  /** The carve-out the lens actually stated, e.g. "emoji-prefixed headlines". */
  exclamationExemption: string | null
  /**
   * Which fields came from the lens rather than from a house default.
   *
   * It drives the CONFIRMATION CARD's pre-fill — which values an operator should look hardest at —
   * and NOTHING the writer sees. It used to decide whether the block claimed derivation; a regex
   * cannot decide whether a cue governs a particular number, so the claim is keyed on
   * {@link ResolvedWriterConstraints.provenance} instead.
   */
  derivedFields: string[]
}

/**
 * Where a resolved set of constraints came from — and therefore what the block may claim (R7, KD5).
 *
 * `confirmed` means a person looked at these four values for THIS publication and accepted them.
 * `house` means nobody has. There is deliberately no third value for "extraction matched":
 * extraction is a pre-fill and never reaches a consumer (R5), so there is no state in which the
 * writer sees a derived-but-unconfirmed number.
 */
export type ConstraintsProvenance = 'confirmed' | 'house'

/**
 * The one shape both consumers receive (KTD4, R8).
 *
 * `constraints` is an unchanged {@link DerivedConstraints}, so the enforcement plan's
 * `makeLensConstraintRules` factory takes it as-is whatever the source. `provenance` rides ALONGSIDE
 * it rather than inside it for the same reason: a factory that only wants thresholds should not have
 * to know this field exists, and the heading branch should not be reachable from a value.
 */
export interface ResolvedWriterConstraints {
  constraints: DerivedConstraints
  provenance: ConstraintsProvenance
  /** Which schema generation a person reviewed; null when the values are house defaults. */
  confirmationCoverage: 'complete' | 'legacy' | null
  /**
   * The `lens_versions.id` the confirmation was written against, or null when nobody confirmed.
   *
   * Present so a caller can say WHICH version's confirmation it is running on. It is never used to
   * go and fetch anything: the row a resolution came from is the version, which is what makes KTD5
   * ("reads are pinned to the version, never the lens") a property of the data rather than of a
   * query someone has to remember to write correctly.
   */
  confirmedForVersionId: string | null
  /** Present only for a person-confirmed lens version; house defaults make no article-structure claim. */
  articleRequirements?: ArticleRequirements
  /** The approved research style bound to that same confirmed version. */
  researchPosture?: ResearchPosture
  /**
   * Target article length in words, or null when the lens states none.
   *
   * DELIBERATELY OUTSIDE {@link DerivedConstraints}. That object is the four voice rules the
   * enforcement loop consumes and rewrites prose against; length is guidance for the WRITER and the
   * storyboard, never something a post-processing gate should chop a finished piece to fit. Putting
   * it in `constraints` is all it would take for a future caller to enforce it by accident.
   *
   * Also read INDEPENDENTLY of confirmation, unlike the four. Those default to house values until a
   * person confirms them, because a wrong sentence cap rewrites a client's prose. This is seeded
   * from the client's own measured samples and merely shapes a prompt line, so gating it on a
   * confirmation click would leave every workspace null and change nothing on day one.
   *
   * Optional, like `articleRequirements` and `researchPosture` beside it, so a caller building a
   * constraints object for the prompt BLOCK (which makes no length claim) need not supply one.
   * Absent and null mean the same thing to every reader — {@link articleLengthPhrase} maps both to
   * "state no length" — so there is no third state to get wrong.
   */
  targetArticleWords?: number | null
  /**
   * The CONFIRMED article word band (§15 U9), or null when this publication confirmed none.
   *
   * Distinct from {@link targetArticleWords} beside it, and the distinction is the whole point: a
   * target is what the writer is ASKED for and nothing reads back; a band is what the finished
   * piece is COUNTED against. Run `3d522cf0` asked for 700 and shipped ~1,100, which is why
   * correcting a client's stored target could never on its own honour their stated cap.
   *
   * Gated on a confirmation, unlike the target: a band REFUSES a client's article at publish, and
   * refusing on a number nobody agreed to is the thing `HOUSE_DEFAULT_CONSTRAINTS` exists to
   * prevent. Absent and null mean the same thing — check nothing.
   */
  articleLength?: { min: number | null; max: number | null } | null
}

/**
 * Read the lens document for the limits it states.
 *
 * Deliberately CONSERVATIVE. A missed limit falls back to a house default and the block is still
 * correct; a wrongly-parsed one puts a number in front of the writer that the client never asked
 * for. Since the measurement says the values do not move the outcome, there is no upside to
 * aggressive parsing and a real downside — so every pattern here matches phrasing the synthesiser
 * actually produces, and anything ambiguous is left to the default.
 *
 * Real examples this is written against (xyz-2's approved lens):
 *   "Sentences are short and direct, typically 10-20 words."
 *   "No paragraph exceeds four sentences."
 *   "Rhetorical questions appear only in the closing engagement prompt, never in body text."
 *   "Exclamation points appear only in emoji-prefixed headlines."
 */
export function deriveConstraintsFromLens(lensText: string): DerivedConstraints {
  const derived: string[] = []
  const lines = candidateLines(lensText)

  // Every numeric pattern is ANCHORED TO ITS OWN NOUN. The originals matched a bare `words` /
  // `sentences` anywhere in the flattened document and took the first hit, so a headline, caption
  // or post-length rule became the writer's sentence cap — and since the first match anywhere won,
  // the headline rule beat the sentence rule sitting two lines below it.
  /**
   * Pattern PRECEDENCE is document-wide, and line matching is per line. Those are two different
   * axes and collapsing them is a bug: scanning line-by-line and taking whichever pattern hits
   * first lets an earlier line's weaker form beat a later line's explicit ceiling. Live example —
   * "Paragraphs are 1-3 sentences." on one line and "No paragraph exceeds four sentences." on the
   * next: the stated ceiling is four, and a line-first scan silently tightened it to three.
   */
  const firstInBand = (
    patterns: Array<(line: string) => RegExpExecArray | null>,
    group: number,
    band: { min: number; max: number },
  ): number | null => {
    for (const pattern of patterns) {
      for (const line of lines) {
        // A line that rejects a rule cannot also state one for our purposes.
        if (rejectsARule(line)) continue
        const m = pattern(line)
        // Fall through on a failed PARSE, not only on a failed match — `\w+` captures match
        // "several" and then parse to null, and the old `else if` chain treated that as handled,
        // discarding a usable value stated elsewhere in the same document.
        const n = m ? toNumber(m[group]) : null
        if (n === null || !inBand(n, band)) continue
        // A quoted number is an EXAMPLE. This check was written two rounds ago and never called;
        // the source comment and the commit message both claimed the protection existed, so
        // `Consider "keep sentences under 7 words" as one option.` derived 7 and claimed the lens
        // asked for it. Wiring it is the difference between the claim and the guarantee.
        if (isInsideQuotes(line, m!.index + m![0].indexOf(m![group]))) continue
        return n
      }
    }
    return null
  }

  const sentenceWords = firstInBand(
    [
      // "Sentences are short and direct, typically 10-20 words." → the UPPER bound is the limit.
      (l) => /sentences?\b[^.]{0,60}?(\d{1,3})\s*(?:-|–|—|to)\s*(\d{1,3})\s*words/i.exec(l),
      (l) => /(\d{1,3})\s*(?:-|–|—|to)\s*(\d{1,3})\s*words\b[^.]{0,30}?\bper sentence/i.exec(l),
    ],
    2,
    PLAUSIBLE_SENTENCE_WORDS,
  ) ?? firstInBand(
    [
      // "Keep sentences to no more than 25 words." / "Do not exceed 15 words per sentence." —
      // either order.
      //
      // POLARITY MATTERS. Bare `over` and `more than` were briefly in this list and inverted a
      // stated PERMISSION into a cap: "Sentences of more than 30 words are welcome when the
      // rhythm calls for it." derived `max_sentence_words: 30` — a limit the lens did not state,
      // LOOSER than the house default, under a heading claiming the lens stated it. Only cues
      // that carry a bound survive; `exceed` is admitted with or without its negation because
      // "sentences exceed 20 words" is not idiomatic English for a permission.
      (l) => /sentences?\b[^.]{0,60}?(?:(?:no|never(?: use)?|not)\s+more than|no longer than|under|at most|up to|(?:do(?:es)? not |don't |never )?exceed(?:ing|s)?|max(?:imum)?(?: of)?|fewer than|(?:no|never|not)\s+over)\s*(\d{1,3})\s*words/i.exec(l),
      // The anchor may follow the number: "…22 words in a sentence." `per sentence` alone missed
      // the commonest phrasings ("in a sentence", "in any sentence", "per sentence").
      (l) => /(?:(?:no|never(?: use)?|not)\s+more than|no longer than|under|at most|up to|(?:do(?:es)? not |don't |never )?exceed(?:ing|s)?|max(?:imum)?(?: of)?|fewer than|(?:no|never|not)\s+over)\s*(\d{1,3})\s*words\b[^.]{0,30}?\b(?:per|in|within)\s+(?:a|any|each|one)?\s*sentence/i.exec(l),
    ],
    1,
    PLAUSIBLE_SENTENCE_WORDS,
  )

  let maxSentenceWords = HOUSE_DEFAULTS.maxSentenceWords
  if (sentenceWords !== null) {
    maxSentenceWords = sentenceWords
    derived.push('max_sentence_words')
  }

  // An explicit ceiling ("No paragraph exceeds four sentences") outranks a typical range
  // ("Paragraphs are 1-3 sentences") wherever each appears — the ceiling is what the client stated
  // as the limit, and the range's upper bound is usually tighter than it.
  // ANCHORED, like the sentence axis. Two of these alternatives (`no more than`, `nothing over`)
  // carried no `paragraph` anchor at all, so any nearby unit's rule became the paragraph cap:
  // "Each carousel slide body is no more than 2 sentences." derived 2, and
  // "The intro is no more than two sentences. No paragraph exceeds four sentences." derived 2 —
  // the intro rule beating the client's stated ceiling of four, which is the SAME defect as
  // "Headlines are 3-8 words" beating the sentence rule, surviving on the other axis.
  const paragraphSentences = firstInBand(
    [
      (l) => /no paragraph exceeds\s*(\w+)\s*sentences/i.exec(l),
      (l) => /paragraphs?\b[^.;]{0,40}?(?:no more than|nothing over|up to|max(?:imum)?(?: of)?)\s*(\w+)\s*sentences/i.exec(l),
      (l) => /(?:no more than|nothing over|up to|max(?:imum)?(?: of)?)\s*(\w+)\s*sentences\b[^.;]{0,30}?\bper paragraph/i.exec(l),
    ],
    1,
    PLAUSIBLE_PARAGRAPH_SENTENCES,
  ) ?? firstInBand(
    [(l) => /paragraphs? are\s*(\d{1,2})\s*(?:-|–|—|to)\s*(\d{1,2})\s*sentences/i.exec(l)],
    2,
    PLAUSIBLE_PARAGRAPH_SENTENCES,
  )

  let maxParagraphSentences = HOUSE_DEFAULTS.maxParagraphSentences
  if (paragraphSentences !== null) {
    maxParagraphSentences = paragraphSentences
    derived.push('max_paragraph_sentences')
  }

  // Prohibitions, matched PER LINE. Both are stated as "only in X" / "never in body", so require
  // the body/only shape rather than the bare noun — "rhetorical questions" alone appears in lenses
  // that permit them. The carve-out is CAPTURED rather than assumed: rendering a hardcoded "allowed
  // only in headlines" for a lens that said "only in pull-quotes" is the same provenance lie the
  // heading condition exists to prevent, just one line lower.
  const prohibition = (subject: RegExp): { forbidden: boolean; exemption: string | null } => {
    // TWO STAGES, composed once each rather than per line.
    //
    // Detection and extraction are separate because they fail differently. Folding the exemption
    // capture into the detector made an over-long carve-out kill the whole PROHIBITION — the lens
    // plainly said "only in …" and the block came back `allowed`. Detection must not depend on
    // whether the carve-out is quotable.
    const detect = new RegExp(
      `${subject.source}[^.]{0,80}?(?:never (?:in|appear in) (?:the )?body|only in )`,
      'i',
    )
    // The carve-out allows commas but stops before a trailing `never …` clause: "only in the
    // closing engagement prompt, never in body text" is ONE rule whose carve-out ends at the
    // comma, while "only in headlines, pull-quotes and captions" is a three-part carve-out that a
    // comma-stop silently truncated to "headlines" — telling the writer two of the client's own
    // permissions were forbidden.
    const extract = new RegExp(`${subject.source}[^.]{0,80}?only in\\s+([^.;]{1,80})`, 'i')

    for (const line of lines) {
      const d = detect.exec(line)
      if (!d) continue
      // A prohibition quoted as an example of what this lens does NOT do is not this lens's rule.
      // Prohibitions deliberately do NOT consult the rejection cue — `never` is their own verb —
      // so the quote check is the guard they get.
      if (isInsideQuotes(line, d.index)) continue

      const m = extract.exec(line)
      let exemption: string | null = null
      if (m) {
        const raw = m[1].split(/,?\s*never\b/i)[0].trim().replace(/[,;]$/, '')
        // The ceiling test applies to `raw` — what will actually be PRINTED — not to the greedy
        // capture. Testing `m[1]` threw away a clean 29-character carve-out because the capture
        // had swallowed an 81-character `never …` tail that `raw` then stripped: the writer was
        // told "forbidden in body" for a lens that plainly stated where it was allowed.
        exemption = raw.length > 0 && raw.length <= 60 ? raw : null
      }
      return { forbidden: true, exemption }
    }
    return { forbidden: false, exemption: null }
  }

  const questions = prohibition(/rhetorical questions?/)
  if (questions.forbidden) derived.push('rhetorical_questions_in_body')

  const exclamations = prohibition(/exclamation (?:points?|marks?)/)
  if (exclamations.forbidden) derived.push('exclamation_points_in_body')

  return {
    maxSentenceWords,
    maxParagraphSentences,
    forbidBodyQuestions: questions.forbidden,
    forbidBodyExclamations: exclamations.forbidden,
    questionExemption: questions.exemption,
    exclamationExemption: exclamations.exemption,
    derivedFields: derived,
  }
}

/**
 * The heading a CONFIRMED client gets — arm E of the spike, byte-for-byte.
 *
 * Reproduced rather than reworded because the measurement is of THIS wording. Arm E scored 4.25
 * violations per piece (n=20, sd 1.89) against arm D's 5.65 under the same values, and the D → E
 * step is the only heading contrast the spike found significant.
 *
 * EXPORTED for the same reason {@link CONSTRAINTS_HEADING} is: a needle spelled twice can go stale.
 * The suite imports this rather than re-spelling it, so a rename moves every guard with it.
 */
export const CONFIRMED_HEADING = '### STRUCTURED CONSTRAINTS (derived from this lens — these are hard limits)'

/**
 * Render the block.
 *
 * THE PROVENANCE CLAIM IS BACK, ON A DIFFERENT KEY. The heading used to claim the client's own lens
 * whenever the EXTRACTION matched — and the extraction is wrong on 24 of 45 realistic lens lines, so
 * the claim was withdrawn. It now keys on `resolved.provenance`, which is `confirmed` only when a
 * person confirmed these four values for this publication and a row carries that record (R7, KD5).
 * Extraction cannot reach this branch: it is a pre-fill and never reaches a consumer (R5). "The
 * extraction matched every field" therefore still produces the HOUSE heading, and a test fails if
 * that stops being true.
 *
 * This is the question the spike left open, now answerable. Its D → E step measured the heading
 * LINE at −1.40 violations, 39% of the control-to-projection gap, t=2.44, p=0.019 — the only wording
 * contrast it found significant — and the doc says plainly that a *truthful* "derived from this
 * lens" heading being worth that is an argument for building the thing that makes it truthful. This
 * is that thing. Read the doc's Limits section before quoting any of those numbers: one client, one
 * article, one model, arm confounded with batch.
 *
 * Both headings are arm text VERBATIM (D for house, E for confirmed). A reworded heading would be an
 * unmeasured arm wearing a measured number.
 *
 * A not-forbidden prohibition emits NO LINE. It used to emit `allowed`, which under house values
 * asserted a permission contradicting the lens printed directly beneath it — the mirror of the false
 * limit this module exists to prevent. This block states LIMITS; "not forbidden" is the absence of
 * one, and silence leaves the prose below uncontradicted.
 *
 * The carve-out is the lens's own or none — an earlier version printed one client's exemptions for
 * every client.
 */
/**
 * Arm C/D's heading, byte-for-byte. It is the wording the spike measured AND the only one that is
 * TRUE of a house value: this block does apply to every publication, because it is the same block
 * for all of them. "hard limits for this publication" has NO committed result — the doc states that
 * no arm tested a heading claiming the limits bind THIS publication — and it asserts a per-client
 * standard the block cannot back, worse for a client whose lens states a different number, which
 * the block would then contradict in the channel the spike showed actually works.
 *
 * EXPORTED SO THE TESTS CANNOT RE-SPELL IT. It was a local const, and the suite wrote the string
 * out by hand in seven places. Renaming the heading in round 7 therefore desynced them, and the
 * ordering guard's `indexOf(<old spelling>)` returned -1 — making `-1 < 232` a tautology that
 * passed even with the block emitted AFTER the prose. Three MORE guards were found in the same
 * state afterwards, all `.not.toContain(<old spelling>)`: rename the heading and the needle is
 * absent from every output, so they hold whether or not a block was emitted. All four were proven
 * green under a rename before this export existed.
 *
 * A needle spelled twice can go stale. One imported from here moves when the heading moves, so the
 * failure mode stops existing rather than being caught by the next reviewer.
 */
export const CONSTRAINTS_HEADING =
  '### HOUSE STYLE CONSTRAINTS (apply to every publication — these are hard limits)'

export function renderConstraintsBlock(resolved: ResolvedWriterConstraints): string {
  const c = resolved.constraints
  // THE ONE BRANCH, and it reads `provenance` — set by whether a row carries a confirmation, and
  // reachable from nothing else. Branching on `c.derivedFields.length` is what this line used to do;
  // the suite makes that mutation go red.
  //
  // House arm: arm D's heading byte-for-byte. It is the only wording TRUE of a house value — this
  // block does apply to every publication, because it is the same block for all of them.
  // Confirmed arm: arm E's heading byte-for-byte, which asserts derivation. It is true exactly when
  // a person confirmed these values for this publication, and unreachable otherwise.
  //
  // "hard limits for this publication" is deliberately absent from BOTH. It has no committed result
  // and asserts a per-client standard neither branch can back: under house values it is false, and
  // under confirmed values arm E's wording is the one with evidence.
  //
  // BOTH arms read an exported const, for the reason round 8 exported the house one: a heading
  // spelled a second time can go stale against the first. The tests import these rather than
  // re-spelling them, so a rename moves every needle with it.
  const heading = resolved.provenance === 'confirmed' ? CONFIRMED_HEADING : CONSTRAINTS_HEADING

  // The carve-out is the lens's own, or none. An earlier version printed one client's exemptions
  // ("a closing prompt to the reader", "headlines") for EVERY client, so a lens permitting
  // exclamations only in pull-quotes was told they were fine in headlines.
  //
  // A NOT-forbidden prohibition emits NO LINE. It used to emit `allowed`, and under house defaults —
  // where both booleans are false — that printed "rhetorical_questions_in_body: allowed" and
  // "exclamation_points_in_body: allowed" beneath "hard limits for this publication", directly above
  // a lens whose own prose says they never appear in body text. That is a false PERMISSION: the
  // mirror of the false limit this module exists to prevent, and it was NEW — no such line reaches
  // the writer without this block.
  //
  // It was also unmeasured. Every arm in the spike carries `forbidden (...)` on both lines, and both
  // are scored violation categories, so a block asserting `allowed` differs from the nearest
  // measured arm on half its value lines, in the violation-increasing direction.
  //
  // Silence is the honest shape. This block states LIMITS; "not forbidden" is the absence of a
  // limit, not a limit permitting something, and omitting the line leaves the lens prose below
  // uncontradicted instead of overriding it.
  const prohibition = (key: string, forbidden: boolean, exemption: string | null) => {
    if (!forbidden) return []
    return [`- ${key}: ${exemption ? `forbidden (allowed only in ${exemption})` : 'forbidden in body'}`]
  }

  const lines = [
    `- max_sentence_words: ${c.maxSentenceWords}`,
    `- max_paragraph_sentences: ${c.maxParagraphSentences}`,
    ...prohibition('rhetorical_questions_in_body', c.forbidBodyQuestions, c.questionExemption),
    ...prohibition('exclamation_points_in_body', c.forbidBodyExclamations, c.exclamationExemption),
  ]

  const articleRequirements =
    resolved.provenance === 'confirmed' && resolved.articleRequirements
      ? [
          '## CONFIRMED ARTICLE REQUIREMENTS',
          `- Each prose paragraph is at most ${resolved.articleRequirements.maxParagraphWords} words.`,
          ...(resolved.articleRequirements.openingSummary.enabled
            ? [
                `- Begin with exactly ${resolved.articleRequirements.openingSummary.bulletCount} top-level summary bullets before the first prose paragraph.`,
                `- Each opening-summary bullet is at most ${resolved.articleRequirements.openingSummary.maxWordsPerBullet} words.`,
              ]
            : []),
        ].join('\n')
      : null

  return `${heading}

${lines.join('\n')}${articleRequirements ? `\n\n${articleRequirements}` : ''}

Every sentence and paragraph you write must satisfy these before you consider the piece done.
`
}

/**
 * The writer's brand-voice block: constraints first, lens prose below (R11).
 *
 * FOR PROSE-GENERATING SITES ONLY. The spike scored "violations per piece" on the
 * free-form TEXT writer branch and nowhere else. Review found concrete harm from the other six:
 *
 *   - The ANGLE stage emits a `key_quote` the schema requires to be VERBATIM from the article. A
 *     20-word sentence cap over a verbatim quote is an instruction to corrupt it.
 *   - The AUDIO stages emit spoken broadcast scripts. `max_paragraph_sentences` is a category error
 *     there, and rhetorical questions are ordinary broadcast device, not a defect.
 *   - The STORYBOARD and CAROUSEL stages emit structured JSON against their own length schemas;
 *     "Every sentence and paragraph you write must satisfy these" contradicts those schemas rather
 *     than adding to them. Infographic is the exception: those section headlines are the on-image
 *     copy, with no second writer pass, so {@link graphicStoryboardLensPrompt} prepends the
 *     confirmed block. Enforcement stays off that seam.
 *
 * So `pipeline.ts` picks per site, and {@link lensPromptWithoutConstraints} exists so that choice is
 * NAMED rather than expressed as a bare interpolation. KTD10's argument survives: the transformation
 * still lives in one place, and a guard test pins that every `## CREATOR LENS` site calls one of the
 * two — a ninth site added with a raw `${lensMarkdown}` fails the suite instead of silently
 * diverging.
 *
 * Constraints ABOVE the prose. The measurement placed the block at the head of the lens section and
 * that is the only position it has evidence for.
 *
 * ─── `resolved` is a PARAMETER, and that is the design (KTD4, KTD5) ───
 *
 * This function does not read a database, resolve a workspace, or derive anything from `lensText`.
 * The caller resolves once per artifact from the version row it is already holding and passes the
 * answer in, so the writer and the enforcement filter cannot end up on different values — and so
 * "which version were these confirmed against" is decided by the row the caller loaded rather than
 * by a query somebody has to remember to pin correctly.
 *
 * It defaults to house limits, which is the SAFE arm: a caller that forgets the argument makes no
 * provenance claim rather than the strongest one available.
 */
export function buildLensPromptBlock(
  lensText: string,
  resolved: ResolvedWriterConstraints = HOUSE_RESOLVED_CONSTRAINTS,
): string {
  // A workspace with no lens has stated no publication standard, so there is none to assert. The
  // block would otherwise print numeric limits above the literal words "(No creator lens defined)",
  // which reads as a standard for a client who has set none. NOTE the tension, since the file argues
  // the other way below: no block at all is the worst measured arm. Suppression is kept because a
  // lens-less workspace has no prose for the limits to sit above, not because the heading claims
  // anything — it no longer does.
  if (statesNoGuidance(lensText)) return lensText
  return `${renderConstraintsBlock(resolved)}\n${lensText}`
}

/**
 * What an UNCONFIRMED client's writer receives: the house numbers, under the house heading.
 *
 * The extraction's values are not here and were never the alternative. They were not the lever — the
 * arm carrying correct values and the arm carrying looser ones were statistically indistinguishable
 * (C → D, 3%, p=0.79) — so printing house defaults costs nothing that was ever measured, and it
 * removes every wrong-number path from a production prompt. That is also what the spike's own
 * recommendation said to ship: "a constant constraints block … carrying house-default values".
 *
 * The provenance work does NOT put extraction back. The confirmed path carries values a PERSON
 * accepted; this path carries these. There is no third path in which a regex's output reaches a
 * writer, which is what makes the paragraph below a permanent property rather than a temporary one.
 *
 * Why this is not merely tidier. Review reproduced a live extraction defect on the shipped code:
 * `Sentences carry the rhythm; subheads use no more than 6 words.` yields `max_sentence_words: 6`,
 * and the block prints it followed by "Every sentence and paragraph you write must satisfy these".
 * The measurement CANNOT clear that. Its null result compared LOOSER values (25/5) against correct
 * ones (20/4); it never tested a wrong-TIGHTER value, which is the direction the surviving defects
 * produce. And the scorer counts violations of the true ceiling, so a model obeying a wrong cap of
 * six emits only short sentences and scores ZERO — the instrument would rate the defect as better
 * than correct. The harm it does is to voice, and the analysis doc states plainly that nothing there
 * measures voice fidelity.
 *
 * So the harmlessness of the open extraction defects is a structural fact — no consumer in the
 * shipped tree reads a derived value — rather than an extrapolation from a measurement that cannot
 * see the failure mode.
 *
 * `deriveConstraintsFromLens` stays exported and tested. Its job is to PRE-FILL the operator's
 * confirmation card, where a person sees each value before it binds anything. Wrong there costs a
 * correction, not a silently mis-instructed writer.
 */
export const HOUSE_DEFAULT_CONSTRAINTS: DerivedConstraints = {
  maxSentenceWords: HOUSE_DEFAULTS.maxSentenceWords,
  maxParagraphSentences: HOUSE_DEFAULTS.maxParagraphSentences,
  forbidBodyQuestions: false,
  forbidBodyExclamations: false,
  questionExemption: null,
  exclamationExemption: null,
  derivedFields: [],
}

/**
 * What every unconfirmed client resolves to (R6, R9).
 *
 * A real answer, not an error state — that is R6 stated as a value. The workspaces already holding a
 * Definitive lens run on exactly this until someone confirms for them, which is why shipping does
 * not wait on a backfill.
 */
export const HOUSE_RESOLVED_CONSTRAINTS: ResolvedWriterConstraints = {
  constraints: HOUSE_DEFAULT_CONSTRAINTS,
  provenance: 'house',
  confirmationCoverage: null,
  confirmedForVersionId: null,
  // There is no house default length, and there must not be one. The four voice rules can fall back
  // because a sentence cap is a floor of craft every publication shares; "how long is an article" is
  // pure editorial identity, and a house number would be this system inventing the same figure the
  // storyboard was inventing — just earlier, and with more authority.
  targetArticleWords: null,
}

/**
 * A lens with nothing in it — by EITHER of the two routes a lens can be absent.
 *
 * Checking `=== NO_LENS_SENTINEL` alone guarded one spelling of absence, not absence.
 * `assembleLens` returns the sentinel only when `json_payload` is falsy; a row whose payload is
 * `{}` (or whose `master_lens_md` is whitespace, which `readLensDocument` explicitly treats as
 * absent) is truthy and falls to `lensDataToMarkdown`, which reconstructs six headings each reading
 * "(Not yet defined)". That document is just as empty and used to receive the full block.
 */
function statesNoGuidance(lensText: string): boolean {
  const trimmed = lensText.trim()
  if (trimmed === NO_LENS_SENTINEL) return true
  // Strip markdown headings and the reconstruction's own not-defined markers; if nothing else is
  // left, the document carries no guidance to derive from or to sit beneath.
  // Judge the BODIES, not the whole document.
  //
  // Deleting whole heading lines made a lens whose guidance lives in its section titles
  // ("# Sentences: never over 18 words") read as empty — and empty here means NO BLOCK AT ALL,
  // the measured worst arm (7.60, against the block arms which all scored lower). A guard that fails toward the worst outcome is the
  // wrong way round. But keeping the titles made the reconstruction — whose six titles are FIXED
  // scaffolding and whose every body is "(Not yet defined)" — read as full.
  //
  // The two are told apart by what sits UNDER the headings. A document with no body lines at all
  // is one whose headings carry the content, so it gets a block.
  const contentLines = trimmed
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
  const bodyLines = contentLines.filter((l) => !/^#{1,6}\s/.test(l))
  if (bodyLines.length === 0) return false
  return bodyLines.every((l) => /^\(not yet defined\)$/i.test(l))
}

/**
 * The lens with NO constraints block — for the sites whose output the limits do not govern.
 *
 * Deliberately a named function that returns its argument. A bare `${lensMarkdown}` is
 * indistinguishable from a site that simply forgot; this is a site that decided. The guard test
 * enumerates both helpers, so the decision is visible at review time and a new site cannot skip it.
 */
export function lensPromptWithoutConstraints(lensText: string): string {
  return lensText
}

/**
 * The lens block for `generateStoryboardForRun`.
 *
 * Infographic headlines are written once here and lettered onto the image. When the workspace
 * has confirmed writer constraints, the same block the text writer already gets must sit above
 * the lens. Other storyboards (carousel, video, audio, text) keep {@link lensPromptWithoutConstraints}.
 *
 * `applyConfirmedConstraints` is that gate. The rewrite/enforcement loop stays off this seam.
 *
 * When questions are forbidden, a short graphic note follows the block. Infographic headlines
 * are the lettered publication, and `rhetorical_questions_in_body: forbidden in body` does not
 * by itself stop What/Where/Who openers or a Question Cascade framework.
 */
export const INFOGRAPHIC_QUESTION_COPY_RULE =
  'INFOGRAPHIC COPY — headlines and body_text are lettered onto the image; they are the publication, not notes for a later writer. The question rule above applies to every headline and every body_text line. Write statements. No question marks. Do not open a line with What, Where, Who, Whose, Whom, Why, When, or How. Do not use a question-cascade narrative.'

export function graphicStoryboardLensPrompt(
  lensText: string,
  resolved: ResolvedWriterConstraints,
  applyConfirmedConstraints: boolean,
): string {
  if (applyConfirmedConstraints && resolved.provenance === 'confirmed') {
    const block = buildLensPromptBlock(lensText, resolved)
    if (!resolved.constraints.forbidBodyQuestions || block === lensText) {
      return block
    }
    return `${block}\n${INFOGRAPHIC_QUESTION_COPY_RULE}`
  }
  return lensPromptWithoutConstraints(lensText)
}
