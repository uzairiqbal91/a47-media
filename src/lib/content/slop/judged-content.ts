/**
 * ENG-250 (U14) — what the claim check reads, extracted as comparable sets (KTD16).
 *
 * Moved out of `scripts/claim-check-parity-stage1.ts` so the enforcement fidelity gate
 * (`furniture-parity.ts`) and the parity harness share ONE extractor instead of twins — the
 * amendment history of `scripts/evidence/2026-08-06-claim-check-parity-prereg.md` is a catalogue of
 * what twin extractors cost. The stage-1 script now imports from here.
 *
 * THE SIGN HISTORY, WHICH IS WHY THIS MODULE EXISTS (KTD16)
 * ---------------------------------------------------------
 * The first comparator never captured a leading minus, so `a loss of -RM3.1bn` and `a gain of
 * RM3.1bn` normalised to the same token and a loss becoming a gain compared EQUAL — about the
 * largest single-character fact change financial copy can carry. The #532 fix added `[-−]?` but
 * swept only one of the sites, and the widened arm read a hyphenated RANGE as a negative:
 * `2024-2026` produced `-2026`, so re-rendering a range (`2024 to 2026`) fired a false figure move
 * on 22 of 44 corpus bodies. Both defects are closed here, and both directions are pinned by
 * `judged-content.test.ts` with fixtures that FAIL against each prior form of the regex.
 *
 * The sign therefore only counts when it starts a figure: the lookbehind refuses a `-` whose
 * previous character is alphanumeric (that is a range or a hyphenated word), and ASCII hyphen and
 * U+2212 minus fold to one spelling so the same value written either way is one token.
 */

import { factDiff } from '../fact-diff'

/**
 * Figures: percentages, currency amounts, scaled numbers, bare years and plain numerals.
 *
 * Deliberately BROAD. A missed figure makes a real change invisible, which is the failure mode this
 * whole extractor exists to rule out; a spurious one only costs a false alarm the caller can gate
 * conservatively on (for the enforcement loop, "reject the pass and ship the original").
 *
 * THE MINUS SIGN IS PART OF THE FIGURE — see the module header. The lookbehind sits on the SIGN
 * ARM ONLY: a minus preceded by an alphanumeric character is a range separator or a hyphen, never
 * a sign, which is what keeps `2024-2026` from reading as `2024` + `-2026`. It must NOT sit on the
 * figure itself — an earlier revision put `(?<![A-Za-z0-9])` in front of the whole match, and a
 * LETTER-GLUED figure (`FY2026`, `AUD5m`, `MYR500m` — fiscal years and the currency codes the
 * prefix list does not carry) became invisible entirely, so `FY2026` → `FY2031` compared EQUAL: a
 * changed year the gate exists to refuse. The digit's own `(?<!\d)` only stops a match starting
 * mid-number; a preceding letter is allowed on purpose (review F1).
 */
const FIGURE_RE =
  // The currency alternation carries its own letter boundary for the same reason the sign does:
  // case-insensitive `RM` matched the tail of "firm"/"confirm", inventing a currency figure out
  // of a verb next to a number. A code glued after letters is a word tail, not a currency.
  /(?:(?<![A-Za-z0-9])[-−])?(?:(?<![A-Za-z])(?:[$£€]|RM|US\$))?\s?(?<!\d)\d[\d,.]*\s?(?:%|percent|bn|billion|m\b|million|k\b|thousand)?/gi

/**
 * IN DOCUMENT ORDER, deliberately — figures are compared as an ordered SEQUENCE, not a sorted
 * multiset (review F5). A sorted multiset is transposition-blind: a rewrite that re-pairs figures
 * with the wrong subjects (`exports rose 5%, imports fell 3%` → `exports rose 3%, imports fell
 * 5%`) preserves the multiset exactly, and a re-paired figure is a changed fact. A pure sentence
 * split preserves document order, so the sequence comparison stays quiet on the loop's legitimate
 * repair. ASYMMETRY, documented: attributions and quotations REMAIN sorted multisets — a source
 * label legitimately moves when its sentence splits, and order there is not part of the fact.
 * Over-refusal is the safe direction for the figure arm (a rejected pass ships the original).
 */
export function judgedFigures(text: string): string[] {
  return (text.match(FIGURE_RE) ?? [])
    .map((s) => s.replace(/\s+/g, '').toLowerCase())
    // One spelling of "minus": the writer emits both ASCII hyphen and U+2212, and `-5%` vs `−5%`
    // is a rendering difference, not a fact change.
    .map((s) => s.replace(/−/g, '-'))
    // Strip TRAILING punctuation. `2024.` at the end of a sentence and `2024,` mid-sentence are the
    // same year, and splitting a long sentence necessarily moves that punctuation. Trailing marks
    // only: a LEADING sign or currency symbol is part of the figure and stays.
    .map((s) => s.replace(/[.,;:!?)\]]+$/, ''))
    .filter((s) => /\d/.test(s))
}

/**
 * Trailing punctuation a SENTENCE SPLIT moves into or out of a quotation, and nothing else
 * (ENG-270 U0).
 *
 * The figures arm already carries this rule with the rationale spelled out — "splitting a long
 * sentence necessarily moves that punctuation" — and the quotations arm never got it, so the two
 * arms disagreed about the same event: `2024.` and `2024,` are one figure, while
 * `"all sides should stand down"` and `"all sides should stand down."` were two different
 * quotations. Measured cost of that gap: 10 of 26 rejection reasons across the four ENG-262 runs
 * that shipped unrepaired, every one of them a full stop moving inside the quote marks at a split
 * boundary with NO WORD CHANGED (`scripts/evidence/2026-08-08-eng270-rejection-diagnosis.md`).
 *
 * `?` AND `!` ARE DELIBERATELY NOT IN THE SET. A comma or a full stop at a quote boundary is
 * typography — US style tucks it inside the marks, and where the sentence divides decides which
 * one appears. A question mark or an exclamation point is part of what was said: turning
 * `"will they withdraw?"` into `"will they withdraw."` changes a quoted question into a quoted
 * statement, which is a fact change and must still be refused. The fold is therefore the narrowest
 * one that covers the measured artifact, not the widest one the figures arm would license.
 */
/**
 * EXACTLY ONE trailing mark, never a run (ENG-270 review F2).
 *
 * `[.,;:\s]+$` was the first spelling and it ate an ELLIPSIS: `"we will not comply..."` folded to
 * `we will not comply`, so deleting the elision marker — which turns a partial quotation into the
 * speaker's complete sentence — compared EQUAL. Worse, it depended on the character: the same edit
 * written with `…` still fired, because `…` is not in the class. One spelling of an edit visible
 * and the other invisible is the shape this whole diagnosis was about.
 *
 * A sentence split moves ONE mark across the quote boundary, so one is all that may fold.
 */
const QUOTE_BOUNDARY_PUNCTUATION = /\s*[.,;:]\s*$/

/** Below this many characters a "quotation" is punctuation noise rather than quoted speech. */
const MIN_QUOTATION_CHARS = 4

/**
 * Quoted spans — straight and curly, the shapes the corpus actually uses.
 *
 * Compared with boundary punctuation folded (see {@link QUOTE_BOUNDARY_PUNCTUATION}). Every word
 * inside the quote is still compared exactly, so a changed, dropped or added word fires as before.
 *
 * The length floor is applied AFTER the fold (review F9): capturing `{4,}` first made membership
 * depend on the very punctuation the fold exists to ignore, so a 3-character quotation that gained
 * a full stop was captured on one side and absent on the other — a false alarm manufactured by the
 * threshold rather than by the text.
 */
export function judgedQuotations(text: string): string[] {
  const out: string[] = []
  for (const re of [/"([^"]+)"/g, /“([^”]+)”/g]) {
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      const folded = m[1]!.trim().toLowerCase().replace(QUOTE_BOUNDARY_PUNCTUATION, '')
      if (folded.length >= MIN_QUOTATION_CHARS) out.push(folded)
    }
  }
  return out.sort()
}

/**
 * Attributions: the phrases that assign a claim to a source, AND the bracketed source labels.
 *
 * `[KITCO]` / `[CNBC]` are how the ENG-171 corpus actually attributes, and the shipped claim check
 * judges with `considerSourceLabels: true`, so they are precisely what it reads. The prose arm
 * alone left 24 of 44 bodies with an EMPTY attribution set, where `[] === []` compares equal for
 * any rewrite whatsoever.
 *
 * A NAME, not the five words that follow the verb: each captured token must contain an uppercase
 * letter — leading (`Reuters`) or internal (`theEdge`). A permissive arm swallowed the words after
 * the name, so splitting the sentence changed the capture with the outlet untouched — a false
 * alarm, and on a gate whose job is to refuse a damaged rewrite a false alarm is a rejected good
 * pass, not the harmless direction. A period may appear INSIDE a token (`U.S.`) only when a letter
 * follows it, so `Fund.` cannot swallow its own full stop and run across the sentence boundary.
 *
 * The prereg's defect 2 (a passive→active rewrite — `…, according to Reuters.` → `Reuters
 * reported that …` — dropping the token with the outlet intact) is CLOSED for the common active
 * verbs by the speaker-before-verb arm below (review F3); an active verb outside that list is the
 * residual bound, and it errs toward over-reporting — the fail-SAFE direction for both consumers.
 * The linked-citation blind spot (`[KITCO](url)` swaps behind the `(?!\()` lookahead) is closed
 * one level up: `furniture-parity.ts` compares the LINK SET, anchor text and URL included.
 */
const ATTRIBUTION_TOKEN = String.raw`(?:[A-Z][\w'&-]*(?:\.[A-Za-z][\w'&-]*)*|[a-z]+[A-Z][\w'&-]*)`
// The cue alternation is case-insensitive BY CHARACTER CLASS, never by the `i` flag: the flag
// would also relax ATTRIBUTION_TOKEN's uppercase-letter requirement, which is what keeps a name
// a name. Sentence-splitting — the loop's signature repair for `lens-sentence-too-long` — turns
// `…, according to Reuters.` into sentence-initial `According to Reuters, …`; a lowercase-only
// cue made the token vanish from the after-set, so the gate rejected exactly the repair it
// exists to license (a rejected good pass, the not-harmless false-alarm direction).
/**
 * The cues that make the following name a SOURCE, unambiguously (ENG-270 review F0/F1).
 *
 * `said`/`says`/`told` are NOT here, and their absence is the fix for two opposite defects that a
 * lexicon of following-words could not solve at once:
 *
 *   - `He said Netanyahu will …` credits the SUBJECT OF THE REPORTED CLAUSE, not the speaker. The
 *     sentence split that produces that adjacency is this loop's signature repair, so the cue arm
 *     manufactured an attribution out of a rewrite that moved nothing.
 *   - `told X` is worse than ambiguous: in `Trump told Reuters that …` the name is the LISTENER.
 *
 * The first attempt skipped a `said`-captured name when the FOLLOWING word was a verb or modal.
 * That was wrong in both directions and both were reproduced: a skipped name was compared by
 * nothing at all (a swapped head of state passed every gate), and membership keyed on a word the
 * rewriter controls made `He said Reuters obtained` / `He said Reuters has obtained` asymmetric —
 * a brand-new false alarm of exactly the kind this work exists to remove.
 *
 * So the positional multiset now carries only names whose ROLE is unambiguous, and every other
 * name a cue touches is held to a weaker but symmetric rule — see {@link attributionCandidateNames}
 * and the presence guard in {@link judgedContentMoved}.
 */
const SOURCE_CUE = String.raw`[Aa]ccording to|[Rr]eported by|[Pp]er`
/** Ambiguous speech cues: they feed the PRESENCE guard only, never the positional multiset. */
const SPEECH_CUE = String.raw`[Ss]aid|[Ss]ays|[Tt]old`

const ATTRIBUTION_RE = new RegExp(
  String.raw`(?:${SOURCE_CUE})\s+(?:[Tt]he\s+)?(${ATTRIBUTION_TOKEN}(?:\s+${ATTRIBUTION_TOKEN}){0,4})` +
    // `(?!\()` so a markdown link's ANCHOR TEXT is not read as a source label — `[the quarterly
    // report](https://…)` is a link, not an attribution. `protected-ranges.ts` uses the same
    // lookahead for the same construct.
    String.raw`|\[([A-Za-z][\w &.'-]{1,40})\](?!\()`,
  'g',
)

/** Every name a SPEECH cue touches, whatever its role — the presence guard's input. */
const SPEECH_CUE_RE = new RegExp(
  String.raw`(?:${SPEECH_CUE})\s+(?:[Tt]he\s+)?(${ATTRIBUTION_TOKEN}(?:\s+${ATTRIBUTION_TOKEN}){0,4})`,
  'g',
)

/**
 * Review F3 — the SPEAKER-BEFORE-VERB arm: `Ahmad said …`, `Bank Negara reported …`, `Reuters
 * noted …`. The cue-first arm above only sees `<cue> <Name>` shapes, so an active-voice
 * attribution was invisible — including the prereg's defect-2 rewrite, where `…, according to
 * Reuters.` becomes `Reuters reported that …` and the outlet silently left the comparable set.
 * Name shape is ATTRIBUTION_TOKEN's own; up to four tokens, same as the cue-first arm.
 */
const PRE_VERB_ATTRIBUTION_RE = new RegExp(
  String.raw`(${ATTRIBUTION_TOKEN}(?:\s+${ATTRIBUTION_TOKEN}){0,3})\s+(?:said|says|told|reported|added|noted)\b`,
  'g',
)

/**
 * Why a stop set, and why its misses are safe: the loop's signature repair (a sentence split)
 * promotes `…, he said.` to `… He said.`, and a capitalized pronoun or collective would enter the
 * after-set as a "name" the before-set (lowercase, not name-shaped) never carried — a false fire
 * on a pure split, the rejected-good-pass direction the F1 cue fix just closed. So single-token
 * captures that are common speaker words are dropped. The lexicon is finite and leaky BY
 * ACCEPTED DESIGN: a miss over-fires, which rejects a pass and ships the original — never a
 * damaged piece. Multi-token names (`John Smith`, `Bank Negara`) bypass it, and a leading `The`
 * is stripped, which also neutralizes the `…, the fed said.` → `… The fed said.` promotion (the
 * lowercase remainder is not name-shaped, so the capture collapses to `The` alone and empties).
 */
const PRE_VERB_STOP = new Set([
  'he', 'she', 'it', 'they', 'we', 'i', 'you', 'who', 'one', 'both', 'some', 'many', 'all',
  'others', 'officials', 'analysts', 'sources', 'traders', 'experts', 'economists', 'researchers',
  'investors', 'regulators', 'critics', 'dealers', 'markets', 'authorities', 'police',
  'witnesses', 'residents', 'observers', 'insiders', 'executives',
])

export function judgedAttributions(text: string): string[] {
  const out: string[] = []
  const re = new RegExp(ATTRIBUTION_RE.source, 'gm')
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const name = (m[1] ?? m[2] ?? '').trim().toLowerCase()
    if (name) out.push(name)
  }
  const preVerb = new RegExp(PRE_VERB_ATTRIBUTION_RE.source, 'gm')
  while ((m = preVerb.exec(text)) !== null) {
    const name = (m[1] ?? '').trim().toLowerCase().replace(/^the\s+/, '').replace(/^the$/, '')
    if (!name) continue
    if (!name.includes(' ') && PRE_VERB_STOP.has(name)) continue
    out.push(name)
  }
  return out.sort()
}

/**
 * Every name any attribution cue touches, whatever role it plays — the PRESENCE guard's input
 * (ENG-270 review F0).
 *
 * Narrowing the positional multiset to unambiguous cues fixes the false alarms, but on its own it
 * would LOSE something real: with `said X` no longer compared by position, a rewrite that swapped
 * `He said Netanyahu will …` to `He said Erdogan will …` moved no compared token, and no other arm
 * of `furnitureRegressions` looks at entities (`entitySignal` is deliberately non-gating, because a
 * sentence split manufactures sentence-initial capitals). Reproduced against `origin/main`: the
 * swap fired `attributions` there and nothing here.
 *
 * So the names the positional arms decline to place are still held to a weaker rule that a split
 * cannot break: **the name must still EXIST in the other text.** Position may move freely; the noun
 * may not appear from nowhere or vanish.
 *
 * That asymmetry is the whole point. `He said Netanyahu will …` and `…that Netanyahu will …` differ
 * in where the name sits, and `Netanyahu` is in both — quiet. `Erdogan` is in one — fires.
 */
export function attributionCandidateNames(text: string): string[] {
  const out: string[] = [...judgedAttributions(text)]
  const re = new RegExp(SPEECH_CUE_RE.source, 'gm')
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const name = (m[1] ?? '').trim().toLowerCase().replace(/^the\s+/, '')
    // Same stop set as the speaker-before-verb arm, for the same reason: a split promotes `…, he
    // said.` to `He said …`, and a capitalized pronoun is not a name in either text.
    if (!name || (!name.includes(' ') && PRE_VERB_STOP.has(name))) continue
    out.push(name)
  }
  return Array.from(new Set(out))
}

/**
 * Is `name` present anywhere in `text`? Whitespace-normalized, case-insensitive, and bounded by
 * non-alphanumerics so `Israel` matches inside `Israel's` (the name IS there) but not inside a
 * longer word. The name comes from a capture, so it can carry `.`/`&`/`-`/`'` and must be escaped.
 */
function nameAppearsIn(text: string, name: string): boolean {
  const haystack = text.replace(/\s+/g, ' ').toLowerCase()
  const needle = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[^a-z0-9])${needle}(?:[^a-z0-9]|$)`).test(haystack)
}

export interface JudgedContent {
  figures: string[]
  quotations: string[]
  attributions: string[]
}

export function judgedContent(text: string): JudgedContent {
  return {
    figures: judgedFigures(text),
    quotations: judgedQuotations(text),
    attributions: judgedAttributions(text),
  }
}

/**
 * Index-wise equality. For the SORTED arms (quotations, attributions) this is multiset equality;
 * for figures — deliberately unsorted since review F5 — it is ORDERED-SEQUENCE equality, which is
 * what catches a transposition. See {@link judgedFigures}'s doc for the asymmetry.
 */
function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/**
 * Which judged dimensions moved between two texts. Empty array = nothing the claim check reads
 * changed, as far as this extractor can see.
 *
 * The `factDiff:numbers` arm is the pre-registered leg the first harness never imported: `factDiff`
 * keys figures by magnitude+unit (sign included — its `([-+])?` capture), which no re-rendering can
 * fake, so it catches `3.2 million` → `4.7 million` even where the surface arm's breadth would.
 *
 * The ENTITY arm is deliberately NOT a dimension here: `entitiesIn` is a capitalised-token
 * heuristic, so splitting a sentence manufactures a sentence-initial capital and reports it as an
 * added entity — and splitting sentences is the signature operation of the very rules the
 * enforcement loop repairs. It stays available via {@link entitySignal} for triage, never gating.
 */
export function judgedContentMoved(before: string, after: string): string[] {
  const a = judgedContent(before)
  const b = judgedContent(after)
  const moved: string[] = []
  if (!sameList(a.figures, b.figures)) moved.push('figures')
  if (!sameList(a.quotations, b.quotations)) moved.push('quotations')
  // Two rules, one dimension (review F0). The multiset pins names whose ROLE is unambiguous; the
  // presence guard pins every other cue-touched name to merely still existing. A name that appears
  // from nowhere or vanishes fires either way; a name that only MOVES fires under neither.
  const attributionsMoved =
    !sameList(a.attributions, b.attributions) ||
    attributionCandidateNames(after).some((n) => !nameAppearsIn(before, n)) ||
    attributionCandidateNames(before).some((n) => !nameAppearsIn(after, n))
  if (attributionsMoved) moved.push('attributions')
  const fd = factDiff(before, after)
  if (fd.inventedNumbers.length || fd.droppedNumbers.length) moved.push('factDiff:numbers')
  return moved
}

/** Non-gating, recorded for triage. See the entity-arm note on {@link judgedContentMoved}. */
export function entitySignal(before: string, after: string): string[] {
  const fd = factDiff(before, after)
  return [...fd.addedEntities.map((e) => `+${e}`), ...fd.droppedEntities.map((e) => `-${e}`)]
}
