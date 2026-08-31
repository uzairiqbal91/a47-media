/**
 * ENG-126 U1 — the anti-slop catalogue.
 *
 * 31 patterns — 27 documented mechanical AI tells plus ENG-245's 4 lens-derived measurements —
 * each classified on TWO INDEPENDENT AXES (R3), plus the lexicons that decide which individual
 * *instances* carry a context-free repair (R25).
 *
 * THE TWO AXES ARE ORTHOGONAL AND NEITHER IS DERIVED FROM THE OTHER (R3)
 * ---------------------------------------------------------------------
 *   repair   — `mechanical`  a deterministic span edit removes the tell while preserving meaning.
 *              `structural`  removal requires restating the sentence.
 *   audience — `reader_only`       the tell cannot reach a listener (typography, markdown, casing).
 *              `audience_agnostic` a listener hears it too.
 *
 * The ported pilot scanner (`scripts/slop-pilot.ts` at 661633cd) had ONE axis — a `category` of
 * vocabulary/structural/formatting — and typed em dashes `structural` on it. Collapsed onto a
 * single axis, em dashes would land in the spoken rule set, where a dash is inaudible and the
 * only thing a repair can do is churn the script. That collision is the reason the axes are two.
 *
 * WHAT `repair` MEANS AT THE PATTERN LEVEL vs THE INSTANCE LEVEL (R3 vs R25)
 * -------------------------------------------------------------------------
 * R3 classifies the PATTERN. R25 governs the INSTANCE: "a pattern instance whose safe replacement
 * is ambiguous is never guessed at." So a `mechanical` pattern is one for which this catalogue
 * carries context-free replacements for at least some of its instances — an instance that has no
 * entry in the table is `ambiguous` and is never edited deterministically. A `structural` pattern
 * never carries a replacement at all, which `catalogue.test.ts` asserts as an invariant.
 *
 * That is why the lexicons live HERE rather than in `rules.ts`: R25 says a word is mechanical only
 * when "the catalogue carries a context-free replacement for it", which makes the replacement table
 * part of the classification, not part of the matcher.
 *
 * WHY SOME OBVIOUSLY-AI WORDS CARRY NO REPLACEMENT
 * ------------------------------------------------
 * Because a wrong "mechanical" is a meaning change that ships with nobody watching. `leverage` is a
 * noun in finance copy; `showcase` is a noun in events copy; `delve into` swaps register, not just
 * words. Those are recorded, not repaired. The honest split is small, exactly as R25 predicted.
 *
 * Plan: docs/plans/2026-08-03-003-feat-anti-slop-output-filter-plan.md (U1, R1–R3, R25).
 */

// ── axes ────────────────────────────────────────────────────────────────────────────────────────

/** R3, axis 1. */
export type RepairClass = 'mechanical' | 'structural'

/** R3, axis 2. */
export type AudienceClass = 'reader_only' | 'audience_agnostic'

/**
 * A region no House Lens declaration can reach (R10 over R13). Named here rather than in the
 * protected-range module so the catalogue itself records which patterns carry one — a declaration
 * loader that never imports the range module still cannot exempt hedging inside a disclaimer.
 */
export type UnconditionalProtection = 'compliance-disclaimer'

/** Where the pattern is documented. Recorded so a rule can be traced back to its source (R1). */
export type PatternSource = 'wikipedia' | 'no-ai-slop' | 'humanizer'

export type PatternId =
  // ── the 12 the pilot scanner already implemented ──
  | 'banned-vocabulary'
  | 'em-dash'
  | 'negative-parallelism'
  | 'superficial-ing'
  | 'vague-attribution'
  | 'copula-avoidance'
  | 'filler-phrases'
  | 'generic-conclusion'
  | 'curly-quotes'
  | 'emoji-in-heading'
  | 'title-case-heading'
  | 'mid-sentence-bold'
  // ── the 15 R2 names as never implemented ──
  | 'rhetorical-trope-opener'
  | 'faux-insight-setup'
  | 'colon-reveal'
  | 'dramatic-fragmentation'
  | 'fake-profound-kicker'
  | 'rule-of-three'
  | 'often-empty-adverbs'
  | 'false-ranges'
  | 'inline-header-vertical-list'
  | 'synonym-cycling'
  | 'excessive-hedging'
  | 'sycophantic-tone'
  | 'chatbot-artifacts'
  | 'knowledge-cutoff-disclaimer'
  | 'challenges-future-prospects'
  // ── ENG-245: the four lens-derived constraints. Measurements, not learned classifications,
  //    which is why they are the enforcement candidate — but they ship detect-only alongside the
  //    other 27. See the KNOWN GAPS block in `lens-constraints-rules.ts`.
  | 'lens-sentence-too-long'
  | 'lens-paragraph-too-long'
  | 'lens-body-question'
  | 'lens-body-exclamation'
  // ── ENG-447: emoji anywhere, not just in a heading. Its own id rather than a widening of
  //    `emoji-in-heading` because the two differ on the axis that decides whether a NARRATION line
  //    is scanned at all: a heading emoji is `reader_only`, and an emoji in a spoken line is not.
  | 'emoji-anywhere'

export interface CataloguePattern {
  readonly id: PatternId
  readonly title: string
  /** R3 axis 1. */
  readonly repair: RepairClass
  /** R3 axis 2. */
  readonly audience: AudienceClass
  readonly sources: readonly PatternSource[]
  /**
   * R13: every pattern is declarable as house style. R10 carves out one region for one pattern,
   * and that carve-out is unconditional — no declaration, and no absence of one, reaches it.
   */
  readonly unconditionalProtections?: readonly UnconditionalProtection[]
  /** One line on why the repair class is what it is. Read by nobody; written for the next reader. */
  readonly repairNote: string
}

/**
 * The 12 patterns the pilot scanner implemented, by id. Kept as a named set so the port from
 * `scripts/slop-pilot.ts` is checkable rather than asserted — `catalogue.test.ts` requires the
 * catalogue to be exactly this set plus R2's 15.
 */
export const PILOT_PATTERN_IDS = [
  'banned-vocabulary',
  'em-dash',
  'negative-parallelism',
  'superficial-ing',
  'vague-attribution',
  'copula-avoidance',
  'filler-phrases',
  'generic-conclusion',
  'curly-quotes',
  'emoji-in-heading',
  'title-case-heading',
  'mid-sentence-bold',
] as const satisfies readonly PatternId[]

/** The 15 R2 enumerates as uncovered by the pilot scanner. */
export const R2_NEW_PATTERN_IDS = [
  'rhetorical-trope-opener',
  'faux-insight-setup',
  'colon-reveal',
  'dramatic-fragmentation',
  'fake-profound-kicker',
  'rule-of-three',
  'often-empty-adverbs',
  'false-ranges',
  'inline-header-vertical-list',
  'synonym-cycling',
  'excessive-hedging',
  'sycophantic-tone',
  'chatbot-artifacts',
  'knowledge-cutoff-disclaimer',
  'challenges-future-prospects',
] as const satisfies readonly PatternId[]

/** ENG-447's addition. Named so the catalogue's cohorts stay countable one by one. */
export const ENG447_PATTERN_IDS = ['emoji-anywhere'] as const satisfies readonly PatternId[]

export const CATALOGUE: readonly CataloguePattern[] = [
  {
    id: 'banned-vocabulary',
    title: 'Overused AI vocabulary',
    repair: 'mechanical',
    audience: 'audience_agnostic',
    sources: ['wikipedia', 'no-ai-slop', 'humanizer'],
    repairNote:
      'Per-word, per R25: only words with a context-free swap in BANNED_VOCABULARY carry one; the rest are recorded.',
  },
  {
    id: 'em-dash',
    title: 'Em dash overuse',
    repair: 'mechanical',
    audience: 'reader_only',
    sources: ['wikipedia', 'humanizer'],
    repairNote:
      'Per instance, per KTD4: only a single dash introducing an appositive or fragment has an unambiguous comma.',
  },
  {
    id: 'negative-parallelism',
    title: 'Negative parallelism ("not just X, it\'s Y")',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['wikipedia', 'humanizer'],
    repairNote: 'The construction IS the sentence; removing it means writing the claim a different way.',
  },
  {
    id: 'superficial-ing',
    title: 'Superficial -ing analysis',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['wikipedia', 'humanizer'],
    repairNote: 'The trailing participial clause carries the (empty) analysis; deleting it drops a clause.',
  },
  {
    id: 'vague-attribution',
    title: 'Vague attribution and weasel words',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['wikipedia', 'humanizer'],
    repairNote: 'Fixing it means naming a source or dropping the claim — both restate the sentence.',
  },
  {
    id: 'copula-avoidance',
    title: 'Copula avoidance ("serves as", "boasts")',
    repair: 'mechanical',
    audience: 'audience_agnostic',
    sources: ['wikipedia', 'humanizer'],
    repairNote: 'Per phrase: the closed COPULA_SUBSTITUTES table restores "is"/"has"; the rest are recorded.',
  },
  {
    id: 'filler-phrases',
    title: 'Filler phrases',
    repair: 'mechanical',
    audience: 'audience_agnostic',
    sources: ['no-ai-slop', 'humanizer'],
    repairNote: 'Each entry is a documented before→after swap; the match span carries the following letter so the splice can recase it.',
  },
  {
    id: 'generic-conclusion',
    title: 'Generic positive conclusion',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['wikipedia', 'humanizer'],
    repairNote: 'The sentence is the tell; a replacement has to say something instead.',
  },
  {
    id: 'curly-quotes',
    title: 'Curly quotation marks',
    repair: 'mechanical',
    audience: 'reader_only',
    sources: ['wikipedia', 'humanizer'],
    repairNote: 'Straight equivalents are exact; a listener hears nothing either way.',
  },
  {
    id: 'emoji-in-heading',
    title: 'Emoji decoration in headings',
    repair: 'mechanical',
    audience: 'reader_only',
    sources: ['wikipedia', 'humanizer'],
    repairNote: 'The emoji run and its trailing space are the whole tell; deleting them changes no words.',
  },
  {
    id: 'emoji-anywhere',
    title: 'Emoji outside a heading',
    repair: 'mechanical',
    /**
     * ENG-447 (KTD7) — AUDIENCE-AGNOSTIC, unlike its heading sibling.
     *
     * A voice engine either reads an emoji aloud ("rocket") or garbles it, so it reaches a LISTENER
     * as well as a reader. Classing it agnostic keeps the catalogue's two axes intact with no
     * per-pattern surface override: the spoken rule set is still "every audience-agnostic pattern",
     * derived rather than enumerated, and this rule is simply in it.
     */
    audience: 'audience_agnostic',
    sources: ['wikipedia', 'humanizer'],
    repairNote:
      'The emoji run and its trailing space are the whole tell; deleting them changes no words. Headings belong to emoji-in-heading — the two ids partition the text so one emoji is never counted twice.',
  },
  {
    id: 'title-case-heading',
    title: 'Title Case In Headings',
    repair: 'mechanical',
    audience: 'reader_only',
    sources: ['wikipedia', 'humanizer'],
    repairNote:
      'Down-casing is safe only for words the body itself uses lowercase elsewhere; a heading with no such word is recorded, not guessed at.',
  },
  {
    id: 'mid-sentence-bold',
    title: 'Boldface mid-sentence',
    repair: 'mechanical',
    audience: 'reader_only',
    sources: ['wikipedia', 'humanizer'],
    repairNote: 'Dropping the ** markers leaves every word identical.',
  },
  {
    id: 'rhetorical-trope-opener',
    title: 'Rhetorical / trope opener',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['no-ai-slop'],
    repairNote: 'The opener has to be replaced by an actual first sentence.',
  },
  {
    id: 'faux-insight-setup',
    title: 'Faux-insight setup',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['no-ai-slop'],
    repairNote: 'The setup promises an insight the next clause has to deliver on its own.',
  },
  {
    id: 'colon-reveal',
    title: 'Colon reveal',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['no-ai-slop'],
    repairNote: 'Noun phrase + colon + dramatic reveal has to become a sentence; a listener hears the beat too.',
  },
  {
    id: 'dramatic-fragmentation',
    title: 'Dramatic fragmentation',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['no-ai-slop'],
    repairNote: 'Joining the fragments is a rewrite, and the staccato is audible.',
  },
  {
    id: 'fake-profound-kicker',
    title: 'Fake-profound kicker',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['no-ai-slop'],
    repairNote: 'The closing aphorism has to be replaced with a fact or dropped by an editor, not a regex.',
  },
  {
    id: 'rule-of-three',
    title: 'Rule of three overuse',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['wikipedia', 'humanizer'],
    repairNote: 'Collapsing a forced triad means deciding which item was padding — a judgement, not a swap.',
  },
  {
    id: 'often-empty-adverbs',
    title: 'Often-empty adverbs',
    repair: 'mechanical',
    audience: 'audience_agnostic',
    sources: ['no-ai-slop'],
    repairNote:
      'Per word: only adverbs that carry no propositional content in any position are deleted; "just", "simply" and "actually" can be load-bearing and are recorded.',
  },
  {
    id: 'false-ranges',
    title: 'False ranges ("everything from X to Y")',
    repair: 'mechanical',
    audience: 'audience_agnostic',
    sources: ['wikipedia', 'humanizer'],
    repairNote:
      'The "everything/ranging from A to B" frame drops to "A and B" with both sides verbatim — which is why this rule can edit numeric text and why the deterministic stage carries the fact-diff guard.',
  },
  {
    id: 'inline-header-vertical-list',
    title: 'Inline-header vertical lists',
    repair: 'structural',
    audience: 'reader_only',
    sources: ['wikipedia', 'humanizer'],
    repairNote: 'Turning bolded-header bullets into prose is a rewrite; the bullets are invisible to a listener.',
  },
  {
    id: 'synonym-cycling',
    title: 'Elegant variation (synonym cycling)',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['wikipedia', 'humanizer'],
    repairNote: 'Choosing one referring expression and rewiring the sentences around it is a rewrite.',
  },
  {
    id: 'excessive-hedging',
    title: 'Excessive hedging',
    repair: 'mechanical',
    audience: 'audience_agnostic',
    sources: ['no-ai-slop', 'humanizer'],
    repairNote:
      'The tell is STACKING, not hedging: the redundant hedge in a cluster is deleted and the first one kept, so the claim keeps its qualification.',
    unconditionalProtections: ['compliance-disclaimer'],
  },
  {
    id: 'sycophantic-tone',
    title: 'Sycophantic / servile tone',
    repair: 'mechanical',
    audience: 'audience_agnostic',
    sources: ['wikipedia', 'humanizer'],
    repairNote: 'Standalone pleasantries ("Great question!") delete cleanly; anything carrying a claim is recorded.',
  },
  {
    id: 'chatbot-artifacts',
    title: 'Chatbot correspondence artifacts',
    repair: 'mechanical',
    audience: 'audience_agnostic',
    sources: ['wikipedia', 'humanizer'],
    repairNote: 'The artifact sentence is not editorial content; deleting it removes no claim.',
  },
  {
    id: 'knowledge-cutoff-disclaimer',
    title: 'Knowledge-cutoff disclaimer',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['wikipedia', 'humanizer'],
    repairNote: 'The hedge is welded into the claim it qualifies; separating them is a rewrite.',
  },
  {
    id: 'challenges-future-prospects',
    title: 'Formulaic "challenges and future prospects" section',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['wikipedia', 'humanizer'],
    repairNote: 'The section is a shape, not a span; replacing it means writing what actually happened.',
  },
  // ── ENG-245: the lens-derived constraints ────────────────────────────────────────────────────
  // All four are `structural`: there is no deterministic replacement for a 27-word sentence, and
  // both `makeFlag` and this module's own `constraintFlag` refuse a structural pattern that
  // produces one. `audience_agnostic` because a sentence-length limit is a stated writing rule, not
  // a reader-vs-listener distinction — but see KNOWN GAP 9 in `lens-constraints-rules.ts`: that
  // classification also puts the exclamation and paragraph rules into spoken rule sets.
  //
  // TITLES CLAIM NO PROVENANCE. `filter.ts` passes `title` verbatim into the rewriter prompt, and
  // nothing in production resolves a client lens yet — these run at house defaults. Saying "the
  // lens allows" would assert a derivation no operator confirmed, which is the exact line ENG-242
  // drew and #526 shipped.
  {
    id: 'lens-sentence-too-long',
    title: 'Sentence over the configured length limit',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['no-ai-slop'],
    repairNote: 'Shortening means splitting or restating — no span substitution can do it.',
  },
  {
    id: 'lens-paragraph-too-long',
    title: 'Paragraph over the configured sentence-count limit',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['no-ai-slop'],
    repairNote: 'The paragraph is the unit; fixing it means re-dividing the prose.',
  },
  {
    id: 'lens-body-question',
    title: 'Rhetorical question in body copy, where questions are disallowed',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['no-ai-slop'],
    repairNote: 'A question has to become a statement, which is a rewrite of the sentence.',
  },
  {
    id: 'lens-body-exclamation',
    title: 'Exclamation point in body copy, where exclamations are disallowed',
    repair: 'structural',
    audience: 'audience_agnostic',
    sources: ['no-ai-slop'],
    repairNote: 'Dropping the mark alone leaves a sentence written to carry it.',
  },
]

export const PATTERN_IDS: readonly PatternId[] = CATALOGUE.map((p) => p.id)

/**
 * ENG-245's four lens-derived MEASUREMENTS. Declared here, beside the ids themselves, so the one
 * place that knows which patterns are measurements is the one place that defines them.
 */
export const LENS_CONSTRAINT_PATTERN_IDS = [
  'lens-sentence-too-long',
  'lens-paragraph-too-long',
  'lens-body-question',
  'lens-body-exclamation',
] as const satisfies readonly PatternId[]

/**
 * The documented AI tells — everything ENG-126's baseline instrument is about.
 *
 * The four lens constraints are not tells: a 27-word sentence is a house-style violation, not
 * evidence a machine wrote the piece. Folding them into a residual or a human-vs-generated
 * comparison would move a pre-registered gate, so the baseline scorer defaults to THIS list and
 * the count in its report is derived from it rather than written out.
 */
export const CLASSIFYING_PATTERN_IDS: readonly PatternId[] = PATTERN_IDS.filter(
  (id) => !(LENS_CONSTRAINT_PATTERN_IDS as readonly PatternId[]).includes(id),
)

const BY_ID = new Map<PatternId, CataloguePattern>(CATALOGUE.map((p) => [p.id, p]))

/** Throws on an unknown id — a declaration naming a pattern the catalogue does not carry is a bug, not a no-op (U4). */
export function patternById(id: PatternId): CataloguePattern {
  const found = BY_ID.get(id)
  if (!found) throw new Error(`unknown slop pattern id: ${id}`)
  return found
}

export function isPatternId(value: unknown): value is PatternId {
  return typeof value === 'string' && BY_ID.has(value as PatternId)
}

/**
 * R15/R16 — the patterns a surface's rule set may contain. A spoken surface receives ONLY
 * `audience_agnostic` patterns, so no reader-only rule is present to fire (absent, not skipped).
 */
export type Surface = 'written' | 'spoken'

export function patternIdsForSurface(surface: Surface): readonly PatternId[] {
  return CATALOGUE.filter((p) => surface === 'written' || p.audience === 'audience_agnostic').map((p) => p.id)
}

// ── lexicons (R25: the replacement table IS part of the classification) ─────────────────────────

export interface LexiconEntry {
  /** Matched case-insensitively on word boundaries. May contain spaces. */
  readonly term: string
  /**
   * Present ⇒ this instance is MECHANICAL. Absent ⇒ ambiguous: recorded, and routed to the
   * structural stage only when its own sentence is flagged (R25).
   *
   * Case is transplanted from the matched text at splice time, so entries are written lowercase.
   */
  readonly replacement?: string
}

/**
 * R2 / R25 — overused AI vocabulary, per word.
 *
 * The list is the union of the pilot's 34 words, `no-ai-slop`'s banned list and the `humanizer`
 * high-frequency list, MINUS the generic high-frequency English that appears on the humanizer list
 * (`key`, `valuable`, `highlight`, `additionally`, `enhance`, `align with`). Those fire constantly
 * on human editorial copy, and R28's threshold is per RULE, not per word: leaving them in would
 * take the whole vocabulary rule detect-only and lose the members that actually discriminate.
 * Recorded here rather than silently dropped — Liang et al. is the risk this exclusion answers.
 */
export const BANNED_VOCABULARY: readonly LexiconEntry[] = [
  // — context-free swaps: same part of speech, same meaning, no surrounding text needed —
  { term: 'utilize', replacement: 'use' },
  { term: 'utilizes', replacement: 'uses' },
  { term: 'utilized', replacement: 'used' },
  { term: 'utilizing', replacement: 'using' },
  { term: 'utilise', replacement: 'use' },
  { term: 'utilises', replacement: 'uses' },
  { term: 'utilised', replacement: 'used' },
  { term: 'utilising', replacement: 'using' },
  // Inflected `showcase` is unambiguously the verb; the bare form is a noun in events copy.
  { term: 'showcases', replacement: 'shows' },
  { term: 'showcased', replacement: 'showed' },
  { term: 'showcasing', replacement: 'showing' },
  { term: 'garners', replacement: 'earns' },
  { term: 'garnered', replacement: 'earned' },
  { term: 'a myriad of', replacement: 'many' },
  { term: 'a plethora of', replacement: 'many' },

  // — recorded only: no context-free replacement exists (R25) —
  { term: 'delve' },
  { term: 'delves' },
  { term: 'delving' },
  { term: 'tapestry' },
  { term: 'pivotal' },
  { term: 'crucial' },
  { term: 'testament' },
  { term: 'underscore' },
  { term: 'underscores' },
  { term: 'underscored' },
  { term: 'foster' },
  { term: 'fostering' },
  { term: 'garner' },
  { term: 'vibrant' },
  { term: 'nestled' },
  { term: 'groundbreaking' },
  { term: 'renowned' },
  { term: 'showcase' },
  { term: 'interplay' },
  { term: 'intricate' },
  { term: 'intricacies' },
  { term: 'leverage' },
  { term: 'facilitate' },
  { term: 'empower' },
  { term: 'streamline' },
  { term: 'robust' },
  { term: 'cutting-edge' },
  { term: 'paradigm shift' },
  { term: 'game changer' },
  { term: 'transformative' },
  { term: 'supercharge' },
  { term: 'harness' },
  { term: 'realm' },
  { term: 'landscape' },
  { term: 'myriad' },
  { term: 'plethora' },
  { term: 'navigate' },
  { term: 'beacon' },
  { term: 'multifaceted' },
  { term: 'meticulous' },
  { term: 'paramount' },
  { term: 'elevate' },
  { term: 'embark' },
  { term: 'ever-evolving' },
  { term: 'enduring' },
  { term: 'emphasizing' },
  { term: 'emphasising' },
  { term: 'this is huge' },
  { term: 'this changes everything' },
]

/**
 * R2 / R25 — `no-ai-slop`'s often-empty adverbs, per word.
 *
 * Deleted only where the word carries no propositional content in ANY position. `just` ("just two
 * survived" = only), `simply` ("simply because"), `actually` (contrastive), `inherently` (inherent
 * vs circumstantial) and `inevitably` all can be load-bearing, so they are recorded and left.
 */
export const OFTEN_EMPTY_ADVERBS: readonly LexiconEntry[] = [
  { term: 'literally', replacement: '' },
  { term: 'honestly', replacement: '' },
  { term: 'truly', replacement: '' },
  { term: 'fundamentally', replacement: '' },
  { term: 'crucially', replacement: '' },
  { term: 'just' },
  { term: 'simply' },
  { term: 'actually' },
  { term: 'importantly' },
  { term: 'inherently' },
  { term: 'inevitably' },
]

/** R2 — copula avoidance. The substitutes are closed and agreement-safe; everything else is recorded. */
export const COPULA_SUBSTITUTES: readonly LexiconEntry[] = [
  { term: 'serves as', replacement: 'is' },
  { term: 'serve as', replacement: 'are' },
  { term: 'served as', replacement: 'was' },
  { term: 'stands as', replacement: 'is' },
  { term: 'stand as', replacement: 'are' },
  { term: 'represents a', replacement: 'is a' },
  { term: 'represents an', replacement: 'is an' },
  { term: 'boasts', replacement: 'has' },
  { term: 'boast', replacement: 'have' },
  { term: 'emerges as' },
  { term: 'emerged as' },
  { term: 'positions itself as' },
]

/**
 * R2 — hedge terms. The tell is a CLUSTER; a single hedge is legitimate qualification and is left
 * alone. `rules.ts` deletes the redundant members of a cluster and keeps the first.
 */
export const HEDGE_TERMS: readonly string[] = [
  'possibly',
  'potentially',
  'perhaps',
  'arguably',
  'seemingly',
  'apparently',
  'somewhat',
  'relatively',
  'fairly',
  'generally',
  'typically',
  'presumably',
  'conceivably',
  'may',
  'might',
  'could',
]

/**
 * R2 — synonym cycling. Detected as three or more members of one cluster inside a paragraph, which
 * is what "elegant variation" actually looks like in generated copy. A curated cluster list keeps
 * the false-positive rate answerable; an open-ended synonym model would not.
 */
export const SYNONYM_CLUSTERS: readonly (readonly string[])[] = [
  ['protagonist', 'main character', 'central figure', 'the hero', 'the lead'],
  ['company', 'firm', 'organisation', 'organization', 'the business', 'the group'],
  ['report', 'study', 'paper', 'the research', 'the findings'],
  ['minister', 'the official', 'the politician', 'the lawmaker'],
  ['country', 'the nation', 'the state', 'the kingdom'],
  ['deal', 'the agreement', 'the pact', 'the accord'],
]
