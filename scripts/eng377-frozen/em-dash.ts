/**
 * FROZEN COPY — ENG-377 measurement only. DO NOT EDIT, DO NOT IMPORT FROM `src/`.
 *
 * `src/lib/content/slop/em-dash.ts` exactly as it stood at commit 7c0d7663, before the citation-marker
 * boundary fix, with ONLY the non-splitter imports repointed at `@/`. Its `./sentences` (and, in
 * `rules.ts`, its `./em-dash` and `./lens-constraints-rules`) still resolve relatively — to the
 * frozen copies in THIS directory — which is the whole point: these modules hardwire their splitter
 * import, so the "before" arm cannot be built by copying the boundary logic alone (KTD3).
 *
 * Exists so `scripts/eng377-splitter-before-after.ts` can diff EVERY catalogue rule, not only the
 * four lens ones, under the old and new boundaries (R6). Delete with the rest of `eng377-frozen/`
 * once the recorded measurement is accepted; do not "keep it in sync".
 */
/**
 * ENG-126 — em dash classification (KTD4, R25).
 *
 * Em dashes are 48% of every flag the pilot raised, and they are the ONE rule whose repair class is
 * decided per instance rather than per pattern. That is why this is its own module and why the
 * baseline reports its sub-classes separately: the plan's second stop condition is evaluated
 * against instance counts, and a single pattern-level label here would decide that gate alone.
 *
 * THE CLASSIFICATION (KTD4 + R25)
 * -------------------------------
 * Only a SINGLE dash introducing an appositive or fragment carries an unambiguous mechanical
 * replacement — a comma. Everything else is recorded and left, or routed to the structural stage
 * when its own sentence is flagged (R25).
 *
 *   appositive          single dash, trailing fragment            → MECHANICAL, comma
 *   independent-clause  single dash joining two full clauses      → ambiguous (a comma here is a splice)
 *   colon-substitute    dash standing in for a colon              → ambiguous
 *   paired-with-comma   paired dashes, comma inside the span      → ambiguous
 *   paired-no-comma     paired dashes, no comma inside            → ambiguous
 *   numeric-range       dash between figures                      → ambiguous, and never edited
 *   cluster             three or more dashes in one sentence      → ambiguous
 *
 * WHY `paired-no-comma` IS AMBIGUOUS THOUGH KTD4 DOES NOT NAME IT
 * ---------------------------------------------------------------
 * KTD4 enumerates three cases that route; R25 states the positive rule — "ONLY a single dash
 * introducing an appositive or fragment has an unambiguous mechanical replacement". The Product
 * Contract owns that judgement, so paired dashes are ambiguous even when nothing is enclosed but a
 * clean parenthetical. Dashes are a stronger interruption than commas, and swapping them flattens
 * emphasis, which is a voice change rather than a surface change.
 *
 * The baseline still counts the sub-classes separately, so the cost of that reading is visible in
 * the report rather than buried in this comment.
 *
 * WHY THE RATE GATE SURVIVES THE PORT
 * -----------------------------------
 * A single em dash is not a tell; clusters are. The pilot gated on dashes-per-word and this keeps
 * the identical threshold, so the expanded catalogue's before-figure stays comparable with the
 * 2026-08-03 pilot's on the one rule that dominates the count.
 */

import { splitSentences, type SentenceSpan } from './sentences'

export const EM_DASH = '—'

/** Pilot thresholds, byte-identical to `scripts/slop-pilot.ts` at 661633cd. Comparability, not taste. */
export const EM_DASH_RATE_THRESHOLD = 0.004
export const EM_DASH_MIN_COUNT = 3

export type EmDashSubclass =
  | 'appositive'
  | 'independent-clause'
  | 'fragment-unresolved'
  | 'colon-substitute'
  | 'paired-with-comma'
  | 'paired-no-comma'
  | 'numeric-range'
  | 'cluster'

/** The only sub-class R25 admits as mechanically repairable. */
export const MECHANICAL_EM_DASH_SUBCLASSES: readonly EmDashSubclass[] = ['appositive']

export interface EmDashInstance {
  readonly start: number
  readonly end: number
  readonly subclass: EmDashSubclass
  /** Present only for `appositive`. */
  readonly replacement?: string
}

/**
 * Auxiliaries, modals and copulas.
 */
const AUXILIARIES =
  /\b(is|are|was|were|be|been|being|has|have|had|will|would|shall|should|can|could|may|might|must|does|do|did|isn't|aren't|wasn't|weren't|won't|didn't|doesn't|hasn't|haven't)\b/i

/** Contractions that carry a finite verb: "there's", "they're", "we've", "doesn't". */
const CONTRACTED_VERB = /\w['’](s|re|ve|ll|d|t)\b/i

/**
 * High-frequency finite lexical verbs, present-3rd-singular and past.
 *
 * An explicit list rather than a suffix rule: `-s` and `-ed` are indistinguishable from plural
 * nouns and participles ("markets", "matches", "marked", "tested" all appear as non-verbs in this
 * corpus), and a suffix rule mislabels in BOTH directions. This list only ever pushes an instance
 * from `appositive` to `independent-clause`, so a missing verb costs precision, never safety.
 */
const LEXICAL_VERBS = new Set(
  (
    'says said shows showed suggests suggested produce produces produced maintained maintains sustained sustains ' +
    'reported reports added adds rose fell grew launched announced expects expect plans plan aims aim means meant ' +
    'makes make made takes take took gives give gave comes come came goes go went remains remain remained ' +
    'continues continue continued includes include included faces face faced leads lead led holds hold held ' +
    'sets set puts put gets get got knows know knew thinks think thought wants want wanted needs need needed ' +
    'works work worked moves move moved calls call called allows allow allowed requires require required ' +
    'offers offer offered brings bring brought keeps keep kept leaves leave left begins begin began ends end ended ' +
    'starts start started stops stop stopped wins win won loses lose lost raises raise raised cuts cut ' +
    'signals signal signalled signaled marks mark marked reflects reflect reflected drives drive drove ' +
    'creates create created builds build built opens open opened closes close closed sells sell sold buys buy bought ' +
    'pays pay paid costs cost saw see sees seen struck strike strikes hits hit runs run ran ' +
    'reaches reach reached follows follow followed becomes become became appears appear appeared ' +
    'proves prove proved escalate escalates escalated prioritized prioritised prioritizes'
  ).split(/\s+/),
)

/** Subject pronouns that start a clause. */
const SUBJECT_PRONOUNS = /^(it|he|she|they|we|you|i|there|these|those)\b/i

/** Coordinating and subordinating conjunctions. Grammatical with a comma, but not an appositive. */
const LEADING_CONJUNCTION = /^(and|but|or|so|yet|nor|because|although|though|while|since|unless|if|when)\b/i

/**
 * Words after which a verb-shaped token is a NOUN, not a verb: "a signal", "to markets", "of
 * costs". Without this guard every appositive containing a noun/verb homograph reads as a clause,
 * and "— a signal to markets" — a correct repair — gets refused.
 */
const NOUN_LICENSING_PREFIXES = new Set(
  (
    'a an the this that these those its his her their our my your no any some each every another ' +
    'to of in on for from by with at into across over under about after before between through during'
  ).split(/\s+/),
)

/**
 * A relative pronoun or subordinator licenses a verb INSIDE a noun phrase: "a penalty **that** hit
 * Forest" is still an appositive.
 *
 * It licenses ONE verb — the licensed clause's own — not everything after it. Treating a licenser as
 * "stop scanning" discarded the main verb whenever a relative clause preceded it, so
 * "demand for chips **that** firms *stockpiled* **outpaced** supply" read as having no finite verb
 * and was repaired to a comma splice. See `hasFiniteVerb`.
 */
const CLAUSE_LICENSERS = new Set('that which who whom whose where when while because since if'.split(/\s+/))

/**
 * Irregular past-tense forms — the closed tail the `-ed`/`-s` shape test cannot see.
 *
 * The shape test was adopted precisely because a general verb LEXICON has an unbounded tail. This
 * set is different in kind: English irregular preterites are a closed class of a few hundred, and
 * omitting them is not a conservative error — it makes an independent clause read as an appositive
 * and ships a comma splice, which is the one outcome the classifier exists to prevent.
 * Measured before this set existed: "Talks collapsed — the company **withdrew**." and
 * "Growth stalled — sentiment **sank**." both classified `appositive`.
 */
const IRREGULAR_PAST = new Set(
  (
    'went came saw took gave made found told became left felt brought began kept held wrote stood ' +
    'heard let meant set met ran paid sat spoke lay led grew lost fell sent built understood drew ' +
    'broke spent cut rose driven drove bought wore chose sought caught taught fought thought sold ' +
    'shot sank sang drank swam rang began withdrew withheld undertook overtook oversaw underwent ' +
    'arose awoke bore beat bent bid bound bit bled blew broke bred burnt burst cast clung crept ' +
    'dealt dug dove drank fed fled flew forbade forgot forgave froze ground hung hid hit hurt knelt ' +
    'knew laid lent lit made mistook mowed outgrew overcame paid proved quit read rid rode rung ' +
    'sawed shed shone shook shed shrank shut slid slung slit smelt sowed sped spilt spun spat split ' +
    'spread sprang stole stuck stung stank strode struck strung strove swore swept swelled swung ' +
    'threw thrust trod woke wove wept wound wrung'
  ).split(/\s+/),
)

/**
 * Is this token shaped like a finite verb?
 *
 * SHAPE, not lexicon. The first two attempts used a word list and both shipped comma splices on the
 * real sample — "the lesson **applies** across sports", "biological materials **receive** minimal
 * attention", "the goalkeeper no longer **commanded** his area". A list has an unbounded tail; the
 * `-ed` / `-s` shape plus the noun-licensing guard has a bounded one, and it errs toward calling a
 * plural noun a verb, which refuses a repair rather than breaking a sentence.
 */
function isVerbShaped(word: string, previous: string | undefined): boolean {
  if (previous !== undefined) {
    if (NOUN_LICENSING_PREFIXES.has(previous)) return false
    if (previous.endsWith("'s") || previous.endsWith('’s')) return false
  }
  if (LEXICAL_VERBS.has(word)) return true
  if (IRREGULAR_PAST.has(word)) return true
  if (word.length > 3 && /^[a-z][a-z-]*ed$/.test(word)) return true
  if (word.length > 3 && /^[a-z][a-z-]*e?s$/.test(word)) return true
  return false
}

function hasFiniteVerb(segment: string): boolean {
  if (AUXILIARIES.test(segment)) return true
  if (CONTRACTED_VERB.test(segment)) return true
  const tokens = segment.toLowerCase().split(/[^a-z'’-]+/).filter(Boolean)
  // A licenser consumes exactly ONE verb — the clause it opens — rather than the whole tail.
  //
  // `return false` here meant a relative clause anywhere in the segment suppressed the main verb
  // after it, so an independent clause read as an appositive and was repaired to a comma splice.
  // Counting instead: "…chips [that] firms [stockpiled] [outpaced] supply" spends the licence on
  // `stockpiled` and still sees `outpaced`, while "a penalty [that] [hit] Forest" spends it on
  // `hit` and correctly finds nothing left.
  let licensed = 0
  for (let i = 0; i < tokens.length; i++) {
    const word = tokens[i]!
    if (CLAUSE_LICENSERS.has(word)) {
      licensed += 1
      continue
    }
    if (isVerbShaped(word, tokens[i - 1])) {
      if (licensed > 0) {
        licensed -= 1
        continue
      }
      return true
    }
  }
  return false
}

/**
 * The appositive test, and it is a HIGH-PRECISION one on purpose.
 *
 * The first audit of this classifier over the frozen sample found roughly one in four "appositives"
 * was an independent clause, so the shipped repair would have been a comma splice — a grammar
 * change, which the surface-form-only decision forbids. KTD4 says outright that no published
 * programmatic heuristic exists, so the resolution is to demand an unambiguously nominal tail and
 * record everything else. That costs mechanical count, which is the safe direction: an instance
 * wrongly called ambiguous is left alone, an instance wrongly called an appositive ships broken.
 */
const APPOSITIVE_MAX_WORDS = 12

function classifySingle(segment: string): 'appositive' | 'independent-clause' | 'fragment-unresolved' {
  const trimmed = segment.trim().replace(/[.!?]+$/, '')
  if (!trimmed) return 'fragment-unresolved'
  if (hasFiniteVerb(trimmed)) return 'independent-clause'
  if (SUBJECT_PRONOUNS.test(trimmed) && trimmed.split(/\s+/).length >= 3) return 'independent-clause'
  if (LEADING_CONJUNCTION.test(trimmed)) return 'fragment-unresolved'
  if (trimmed.includes(',')) return 'fragment-unresolved'
  if (trimmed.split(/\s+/).length > APPOSITIVE_MAX_WORDS) return 'fragment-unresolved'
  return 'appositive'
}

/** A dash standing in for a colon: what follows is an enumeration or a definition list. */
function looksLikeColonSubstitute(segment: string): boolean {
  return (segment.match(/,/g) ?? []).length >= 2
}

function isNumericRange(text: string, index: number): boolean {
  const before = text.slice(Math.max(0, index - 12), index)
  const after = text.slice(index + 1, index + 13)
  return /\d\s?$/.test(before) && /^\s?\d/.test(after)
}

/**
 * True when the piece's dash density crosses the pilot's threshold. Below it no instance is
 * reported at all: an em dash is legitimate punctuation and this rule is about clusters.
 */
export function emDashRuleFires(text: string): boolean {
  const dashes = (text.match(/—/g) ?? []).length
  const words = text.trim().split(/\s+/).filter(Boolean).length || 1
  return dashes >= EM_DASH_MIN_COUNT && dashes / words > EM_DASH_RATE_THRESHOLD
}

/**
 * Classify every em dash in `text`. Returns [] when the rate gate does not fire.
 *
 * Offsets are into `text`; each instance spans exactly the dash character, plus any single space
 * on either side so the comma substitution does not leave " , " behind.
 */
export function classifyEmDashes(text: string): EmDashInstance[] {
  if (!emDashRuleFires(text)) return []
  const sentences = splitSentences(text)
  const out: EmDashInstance[] = []
  for (const sentence of sentences) out.push(...classifyWithinSentence(text, sentence))
  return out.sort((a, b) => a.start - b.start)
}

/**
 * Classification for one sentence, exported so the baseline can classify a hand-built fixture
 * without tripping the rate gate.
 */
export function classifyWithinSentence(text: string, sentence: SentenceSpan): EmDashInstance[] {
  const body = text.slice(sentence.start, sentence.end)
  const positions: number[] = []
  for (let i = 0; i < body.length; i++) if (body[i] === EM_DASH) positions.push(i)
  if (positions.length === 0) return []

  const span = (localIndex: number, subclass: EmDashSubclass, replacement?: string): EmDashInstance => {
    // Absorb one surrounding space on each side so " — " collapses to ", " rather than " , ".
    let start = sentence.start + localIndex
    let end = start + 1
    if (body[localIndex - 1] === ' ') start -= 1
    if (body[localIndex + 1] === ' ') end += 1
    return replacement === undefined ? { start, end, subclass } : { start, end, subclass, replacement }
  }

  if (positions.length >= 3) {
    return positions.map((p) => span(p, 'cluster'))
  }

  if (positions.length === 2) {
    const [a, b] = positions as [number, number]
    if (isNumericRange(body, a) || isNumericRange(body, b)) {
      return [span(a, 'numeric-range'), span(b, 'numeric-range')]
    }
    const enclosed = body.slice(a + 1, b)
    const subclass: EmDashSubclass = enclosed.includes(',') ? 'paired-with-comma' : 'paired-no-comma'
    return [span(a, subclass), span(b, subclass)]
  }

  const only = positions[0]!
  if (isNumericRange(body, only)) return [span(only, 'numeric-range')]

  const after = body.slice(only + 1)
  if (looksLikeColonSubstitute(after)) return [span(only, 'colon-substitute')]
  const subclass = classifySingle(after)
  if (subclass !== 'appositive') return [span(only, subclass)]
  // The one case with an unambiguous comma (KTD4). The span may have absorbed the surrounding
  // spaces, so the replacement restores exactly one.
  const bare = span(only, 'appositive')
  const followedByWhitespace = /\s/.test(text[bare.end] ?? '')
  return [{ ...bare, replacement: followedByWhitespace ? ',' : ', ' }]
}
