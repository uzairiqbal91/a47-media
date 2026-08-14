/**
 * ENG-171 U1 — the injectable judge-configuration axis for the U8 claim check.
 *
 * WHY THIS IS A SEPARATE AXIS FROM THE HARNESS'S `CONDITIONS`
 * ----------------------------------------------------------
 * `scripts/corpus-parity-harness.ts` already carries a **corpus-condition** axis: `CONDITIONS` maps
 * a name to a function producing the *synthesis input*, i.e. it varies what the **writer** reads.
 * ENG-171 needs the orthogonal thing — hold the article fixed and vary how `checkClaims` **judges**
 * it. Adding an entry to `CONDITIONS` would change the article rather than the judgement of it, and
 * would silently measure the wrong quantity (plan U1, Approach).
 *
 * WHY A CONFIG OBJECT RATHER THAN EDITING `claim-check.ts` BETWEEN RUNS
 * --------------------------------------------------------------------
 * A sweep whose configurations are produced by hand-editing the module is unrepeatable: nothing
 * ties a printed rate back to the text that produced it, and a variant that silently failed to
 * apply is indistinguishable from one that applied and did not help. Every configuration here is
 * therefore reproducible **from its recorded name alone** (plan U5, test scenario 1), and the
 * instruction it selects is a pure function the test suite can capture off the judge call.
 *
 * THE FOUR LEVERS (plan U5), in the order the sweep is required to try them:
 *   1. `instruction`   — wording. Free at runtime.
 *   2. `unclear`       — whether a completed `unclear` blocks. Free at runtime.
 *   3. `judgeTrials`   — N trials, majority wins. Costs 2–3× the judge charge on EVERY published
 *                        article, permanently (KTD10 pre-authorises this).
 *   4. `model`         — U8 is deliberately Sonnet (ENG-90 KTD10); is that load-bearing at this bar?
 *
 * KTD1 is a CONSTRAINT, not a weighted preference: a configuration that misses one broken twin is
 * rejected however good its false-flag number. Nothing in this file may be used to relax that.
 *
 * Plan: docs/plans/2026-07-25-005-fix-eng171-claim-check-calibration-plan.md (U1, U5, U6).
 */

/**
 * How a COMPLETED `unclear` verdict is treated.
 *
 *   'block' — today's behavior: `unclear` blocks alongside `unsupported`.
 *   'pass'  — `unclear` publishes; only `unsupported` blocks.
 *
 * The 'pass' arm is lever 2 and is only admissible if **no broken twin ever lands on `unclear`** —
 * otherwise it trades detection for throughput, which KTD1 forbids. U4 answers that as a side
 * effect and U5 must re-check it per configuration; the config cannot self-certify.
 *
 * NOTE this is NOT the same question as U7's override. U7 makes any *completed adverse* verdict an
 * operator confirmation. This lever decides whether `unclear` is adverse at all.
 */
export type UnclearPolicy = 'block' | 'pass'

/**
 * How a COMPLETED `unsupported_minor` verdict is treated (ENG-278).
 *
 *   'block' — the DEFAULT, and what every configuration that omits the field gets. An immaterial
 *             unsupported claim blocks, exactly as `unsupported` does today.
 *   'pass'  — an immaterial unsupported claim publishes; only a MATERIAL one blocks.
 *
 * WHY THIS IS A VERDICT AND NOT A SCORE THRESHOLD. The obvious design was to define the existing
 * 0–10 `score` as severity and block above a bar. Two things kill it:
 *
 *   1. **Measured dead.** ENG-278 U1 compared the score the judge already returns against 15
 *      human-labelled articles: PUBLISH scored 2,2,3,3,4,4,6,7,7,8 and BLOCK scored 2,2,3,8,8. The
 *      distributions overlap completely and the best threshold is "never block". The score tracks the
 *      judge's confidence in its own verdict, not severity.
 *   2. **It would fail OPEN.** `runJudgeTrials` reports `Math.min` of the winning votes' scores —
 *      conservative when the score means "how supported", but the LEAST severe when it means "how
 *      bad". A 3-vote materiality config would publish on its most permissive vote. And the schema's
 *      `closedScore` is 0, so a judge outage would land on "least severe" and publish.
 *
 * As a fourth ENUM value both problems vanish: the score keeps its meaning and its conservative
 * aggregation, and `closedVerdict` stays `unsupported`, so an outage still blocks. The gate's own
 * rule — "anything not `supported` is adverse EXCEPT a configured exception" — then makes this
 * opt-in per configuration, with blocking as the default.
 */
export type ImmaterialPolicy = 'block' | 'pass'

/** Names of the instruction variants below. Adding one here is the whole of lever 1. */
export type InstructionVariantName =
  | 'shipped'
  | 'narrow-checkable'
  | 'citation-strict'
  | 'balanced'
  | 'materiality'

export interface ClaimCheckConfig {
  /** The recorded name. A sweep row is reproducible from this alone. */
  name: string
  instruction: InstructionVariantName
  /**
   * How many judge calls one check makes; the majority verdict wins (lever 3). 1 = today.
   * Must be odd — an even N produces ties, and a tie broken toward "supported" would be a silent
   * sensitivity cut, while a tie broken toward "unsupported" wastes the extra call.
   */
  judgeTrials: number
  unclear: UnclearPolicy
  /**
   * ENG-278. OMITTED → `'block'`, so every existing configuration is byte-unchanged in behaviour and
   * a configuration that forgets the field fails CLOSED. Only meaningful with
   * `instruction: 'materiality'`, which is the only variant that offers the judge the fourth verdict;
   * set it on any other variant and the judge will simply never return the value.
   */
  immaterial?: ImmaterialPolicy
  /** The judge model (lever 4). */
  model: string
  /**
   * Per-call judge timeout. Omitted → `JUDGE_TIMEOUT_MS` (15s), which is what every non-reasoning
   * model needs and what U2's Haiku path keeps.
   *
   * A REASONING model needs far more wall clock on a two-block prompt: at 15s, `claude-sonnet-5`
   * timed out on 64% of trials and `claude-opus-5` on 44%, all of which fail CLOSED and read as
   * "this model blocks everything" rather than "we hung up on it". This is the SECOND instrument
   * bug of the same shape as the token cap — a budget tuned for a fast model silently reporting a
   * slow one as incompetent. Set explicitly per configuration so the latency cost of lever 4 is
   * visible in the config rather than buried in a shared constant.
   */
  timeoutMs?: number
}

/**
 * Default judge model — Sonnet, DELIBERATELY STRONGER than the source judge's Haiku (ENG-90 KTD10).
 * Kept here beside the other levers so lever 4 is a config edit rather than a code edit; the
 * canonical export stays `CLAIM_CHECK_MODEL` in `claim-check.ts` for existing callers.
 */
export const DEFAULT_CLAIM_CHECK_MODEL = 'anthropic/claude-opus-5'

/**
 * The model the gate ran on before ENG-171. Kept as a named constant because several sweep rows and
 * the ENG-170 parity harness are quoted against it — a bare string would lose that link.
 */
export const PRE_ENG171_CLAIM_CHECK_MODEL = 'anthropic/claude-sonnet-4.5'

/**
 * Per-call judge timeout for the U8 path. 60s.
 *
 * MEASURED, not guessed. On the three LARGEST prompts in the corpus (22.6k–25.0k chars of body +
 * excerpts) `claude-opus-5` answered in 7.0s, 11.8s and 17.9s; the median article takes 11.0s. 60s
 * is ~3x the worst observed, and the publish routes cap at `maxDuration = 300`, so it leaves ample
 * headroom for the rest of a WordPress publish.
 *
 * An earlier draft set this to 240s after a run where the largest prompt failed 13 consecutive
 * attempts. That was NOT latency — the OpenRouter account had exhausted its credit, and a 402 was
 * surfacing through the same fail-closed path as a timeout. A budget set from that reading would
 * have been 13x larger than the evidence supports. Distinguish "slow" from "refused" before sizing
 * a timeout off a failure.
 *
 * U2's single-block Haiku path is untouched and keeps `JUDGE_TIMEOUT_MS` (15s).
 */
export const CLAIM_CHECK_TIMEOUT_MS = 60_000

// ── Instruction variants ────────────────────────────────────────────────────────────────────────

/**
 * The SHIPPED instruction, byte-identical to what `buildInstruction()` produced before ENG-171.
 *
 * Do not "tidy" this text. It is the baseline every sweep row is compared against, and
 * `claim-check.test.ts` asserts several of its exact phrases — a reworded baseline would make U4's
 * number incomparable with ENG-135's and ENG-170's.
 *
 * The body to check is deliberately NOT embedded here — it rides `judgeGrounded`'s nonce-wrapped
 * `checkedText` slot, so an injected directive inside the body cannot reach the judge's
 * instructions. This text only names the two blocks and the decision rule.
 */
function shippedInstruction(): string {
  return [
    'The SOURCE TEXT is the COMPLETE set of verified outlets and the excerpt verified from each — the',
    'ONLY sources that back the TEXT TO CHECK. Decide whether EVERY checkable factual claim and EVERY',
    'outlet attribution in the TEXT TO CHECK is supported by the verified excerpts.',
    '',
    // ENG-135 U6/R4. The gate exists for facts and attributions; an editorial thesis, a forecast or a
    // reading of what a fact MEANS is not a claim an excerpt can substantiate, and treating it as one
    // blocked well-sourced analytical pieces. This narrows WHAT counts as checkable — it deliberately
    // does NOT weaken the decision rule or the outlet-attribution language below (that pairs with
    // `considerSourceLabels: true` and is what detects the wrong-outlet bug, AE7).
    'Only FACTS and ATTRIBUTIONS are checkable. Interpretation, analysis, argument, prediction,',
    'opinion, and editorial framing are NOT checkable claims — do not mark the text unsupported',
    'because it draws a conclusion, characterises significance, or speculates about what comes next.',
    'Judge the underlying facts those passages rest on, not the reading built on top of them.',
    '',
    'Answer:',
    '  "supported"   — ONLY if every factual assertion is substantiated by at least one excerpt AND',
    '                   every attribution of a statement to a named outlet matches an outlet present',
    '                   in the verified set whose excerpt supports that statement.',
    '  "unsupported" — if the text asserts any fact no excerpt contains, or attributes a claim to an',
    '                   outlet not in the verified set (or to an outlet whose excerpt does not support',
    '                   the attributed claim).',
    '  "unclear"     — if you genuinely cannot tell.',
  ].join('\n')
}

/**
 * Lever 1, first sharpening: name the SHAPES an analytical piece produces that the shipped wording
 * leaves ambiguous, and say explicitly that a *restatement* of excerpt material in the writer's own
 * words — combining two excerpts, converting units, summarising a range — is supported.
 *
 * ENG-170 proved the remaining blocks are NOT a corpus gap: a verbatim assertion outside the judged
 * window is now structurally impossible. What is left is the writer combining, inferring and framing
 * ACROSS excerpts, and the judge calling that unsupported. The shipped text excludes "interpretation"
 * but never says that a fact assembled from two excerpts is still a supported fact — which is the
 * single most common shape in a long analytical piece.
 *
 * The outlet-attribution rule and the `supported` bar are carried through UNCHANGED. Loosening
 * either would trade detection for throughput and is forbidden by KTD1; this variant only widens
 * what counts as "substantiated by at least one excerpt" to include faithful recombination.
 */
function narrowCheckableInstruction(): string {
  return [
    'The SOURCE TEXT is the COMPLETE set of verified outlets and the excerpt verified from each — the',
    'ONLY sources that back the TEXT TO CHECK. Decide whether EVERY checkable factual claim and EVERY',
    'outlet attribution in the TEXT TO CHECK is supported by the verified excerpts.',
    '',
    'Only FACTS and ATTRIBUTIONS are checkable. Interpretation, analysis, argument, prediction,',
    'opinion, and editorial framing are NOT checkable claims — do not mark the text unsupported',
    'because it draws a conclusion, characterises significance, or speculates about what comes next.',
    'Judge the underlying facts those passages rest on, not the reading built on top of them.',
    '',
    'These are NOT unsupported claims. Do not flag the text for any of them:',
    '  · a fact assembled from TWO OR MORE excerpts, where each part is in some excerpt;',
    '  · a restatement, paraphrase, summary or unit conversion of excerpt material;',
    '  · context, background or a definition an informed reader would already hold;',
    '  · a statement of what an excerpt does NOT say, or that something remains undecided;',
    '  · a transition, framing sentence or section heading carrying no new factual assertion.',
    '',
    'Judge the text as a WHOLE. One sentence you are unsure about, in a piece whose factual spine is',
    'otherwise excerpt-backed, is not grounds to reject the piece.',
    '',
    'Answer:',
    '  "supported"   — ONLY if every factual assertion is substantiated by at least one excerpt AND',
    '                   every attribution of a statement to a named outlet matches an outlet present',
    '                   in the verified set whose excerpt supports that statement.',
    '  "unsupported" — if the text asserts any fact no excerpt contains, or attributes a claim to an',
    '                   outlet not in the verified set (or to an outlet whose excerpt does not support',
    '                   the attributed claim).',
    '  "unclear"     — if you genuinely cannot tell.',
  ].join('\n')
}

/**
 * The INLINE-CITATION rule. Added after U4 measured the shipped instruction MISSING 2 of 22 planted
 * breaks, consistently across every trial.
 *
 * Both misses were the same shape: the writer emits inline `[Outlet]` tags, and the twin rewrote one
 * to a different outlet that IS in the verified set but whose excerpt does not support that
 * sentence (`[Kitco]` → `[Bitget]`, `[Al Jazeera]` → `[Sanews]`). The shipped wording says
 * "every attribution of a statement to a named outlet" — which the judge evidently reads as prose
 * attributions ("According to X, …") and not as a bracketed tag. The ENG-170 control, which credits
 * an outlet NOT in the verified set at all, blocks 86/86; so the gate catches "outlet nobody
 * verified" and misses "the wrong one of our own outlets". That second case is the harder half of
 * AE7 and the one a real writer actually produces.
 *
 * This is a DETECTION fix, which is new ground: the plan assumed detection was already perfect and
 * that all tuning happened on the false-flag side. It tightens nothing about what counts as a
 * checkable claim — it only names a form of attribution the judge was skipping.
 */
const CITATION_RULE = [
  'Attributions appear in TWO forms and BOTH are checkable:',
  '  · in prose — "According to X", "X reported", "X said";',
  '  · as an inline bracketed tag naming the outlet a sentence is drawn from, e.g. [Reuters].',
  'Treat a bracketed outlet tag as a claim that THAT outlet\'s excerpt supports THAT sentence. If the',
  'sentence is instead supported only by a DIFFERENT outlet in the verified set, the attribution is',
  'wrong and the text is unsupported — being present in the verified set is not enough on its own.',
]

/**
 * Lever 1, combined: the analytical-prose widening AND the inline-citation rule.
 *
 * The two pull in opposite directions by design — one lowers false flags, the other raises
 * detection — which is exactly why they are measured together rather than assumed to compose.
 */
function balancedInstruction(): string {
  const base = narrowCheckableInstruction().split('\nAnswer:')
  return [base[0], '', ...CITATION_RULE, '', 'Answer:' + base[1]].join('\n')
}

/**
 * ENG-278 — the MATERIALITY rule and the fourth verdict.
 *
 * WHY A NEW VERDICT RATHER THAN NEW WORDING. `narrowCheckableInstruction()` — which `balanced`, the
 * shipped variant, inherits — ALREADY ends with *"Judge the text as a WHOLE. One sentence you are
 * unsure about, in a piece whose factual spine is otherwise excerpt-backed, is not grounds to reject
 * the piece."* That clause is in production and is not obeyed, and the reason is structural: the
 * Answer block is absolute (*"ONLY if EVERY … if the text asserts ANY fact"*), so a judge that finds
 * one unsupported sentence has no truthful answer other than `unsupported`. The advisory sentence asks
 * it to answer untruthfully. **A prompt cannot express a distinction its answer format cannot carry.**
 *
 * So this variant gives the format the missing word, and moves the editorial bar OUT of the judge:
 * the judge reports whether the worst unsupported claim is material, and the GATE decides what to do
 * with that (`config.immaterial`). The judge keeps answering a factual question it answers reliably
 * and stops being asked an editorial one it has no standing to answer.
 *
 * WHERE THE TEST COMES FROM. Not from theory — from ENG-274's blind read
 * (`docs/analysis/2026-08-09-eng274-blind-read-result.md`). A human editor read 18 production articles
 * blind to the gate's verdict and marked 50 claims. Of the 7 articles carrying a confirmed unsupported
 * claim, the split below reproduces all 7 of the editor's publish/block calls with no second
 * dimension: precise-and-dated blocked (an AED 50,000 renovation, a named institution's July 2026
 * guidelines, dated index moves, `$47 billion as of October 2025`), hedged magnitudes published (`more
 * than five percent` with no session named, `swung between $72 and $115` with no window).
 *
 * NOT YET VALIDATED: those 7 articles are the ones the test was written from. U3 measures it against
 * the same corpus reporting false flags AND misses — ENG-171 recorded that every instruction which
 * lowered false flags raised misses — and U4 promotes only if misses do not rise.
 */
const MATERIALITY_RULE = [
  'Not every unsupported claim is worth withholding a piece for. When you find unsupported claims,',
  'sort them and report the WORST one:',
  '',
  '  · MATERIAL — a PRECISE figure, or a named actor\'s dated action, tied to a specific entity and',
  '    time. Shapes that qualify: an exact price, level or percentage attributed to a named instrument',
  '    or index; a named institution publishing, ruling or deciding something on a stated date; a money',
  '    amount stated as fact; a statistic carried with an "as of" date; a per-entity figure carrying a',
  '    causal reason.',
  '',
  '  · IMMATERIAL — a HEDGED or IMPRECISE magnitude used to CHARACTERISE rather than to assert. Shapes',
  '    that qualify: "more than five percent" with no specific session named; a range standing in for',
  '    volatility over an unstated window; "thousands" or "tens of thousands"; a rough order of',
  '    magnitude offered as colour.',
  '',
  'A WRONG OUTLET ATTRIBUTION IS ALWAYS MATERIAL, whatever the claim\'s precision — crediting a',
  'statement to an outlet whose excerpt does not support it is a defect in its own right.',
]

/**
 * The four-verdict Answer block. Replaces the inherited three-verdict one rather than being appended,
 * so the judge is never shown two decision rules.
 */
const MATERIALITY_ANSWER = [
  'Answer:',
  '  "supported"         — ONLY if every factual assertion is substantiated by at least one excerpt',
  '                        AND every attribution of a statement to a named outlet matches an outlet',
  '                        present in the verified set whose excerpt supports that statement.',
  // The wrong-outlet clause is carried through VERBATIM from the inherited Answer block, not
  // paraphrased. KTD1 lets a variant widen what counts as supported and forbids weakening AE7, and
  // `claim-check-config.test.ts` asserts the phrase on every variant — it caught this line dropping it.
  '  "unsupported"       — at least one MATERIAL unsupported claim: the text asserts a material fact no',
  '                        excerpt contains, or attributes a claim to an outlet not in the verified set',
  '                        (or to an outlet whose excerpt does not support the attributed claim).',
  '  "unsupported_minor" — there IS at least one unsupported claim and EVERY one of them is immaterial',
  '                        by the test above. Never use this when a material claim is unsupported or',
  '                        when an outlet attribution is wrong.',
  '  "unclear"           — if you genuinely cannot tell.',
]

/** Lever 1, ENG-278: the balanced wording plus the materiality split and the fourth verdict. */
function materialityInstruction(): string {
  const prose = balancedInstruction().split('\nAnswer:')[0]
  return [prose, '', ...MATERIALITY_RULE, '', ...MATERIALITY_ANSWER].join('\n')
}

/** The shipped wording plus the citation rule only — isolates the detection fix. */
function citationStrictInstruction(): string {
  const base = shippedInstruction().split('\nAnswer:')
  return [base[0], '', ...CITATION_RULE, '', 'Answer:' + base[1]].join('\n')
}

const INSTRUCTION_VARIANTS: Record<InstructionVariantName, () => string> = {
  shipped: shippedInstruction,
  'narrow-checkable': narrowCheckableInstruction,
  'citation-strict': citationStrictInstruction,
  balanced: balancedInstruction,
  materiality: materialityInstruction,
}

/**
 * The verdict vocabulary a configuration's judge answers against (ENG-278).
 *
 * `closedVerdict` stays `unsupported` in BOTH shapes, which is the whole safety story: a judge failure
 * resolves to a blocking value, never to the new permissive one. Adding the fourth verdict widens what
 * the judge MAY say; it does not widen what a failure says.
 */
export function claimVerdictSchema(config: ClaimCheckConfig): {
  verdicts: string[]
  closedVerdict: string
  minScore: number
  maxScore: number
  closedScore: number
} {
  const base = { closedVerdict: 'unsupported', minScore: 0, maxScore: 10, closedScore: 0 }
  return config.instruction === 'materiality'
    ? { ...base, verdicts: ['supported', 'unsupported', 'unsupported_minor', 'unclear'] }
    : { ...base, verdicts: ['supported', 'unsupported', 'unclear'] }
}

/**
 * The instruction text a configuration selects. Pure — so a test can capture the prompt actually
 * handed to the judge and compare it against this, rather than trusting that the flag was read.
 */
export function buildInstruction(variant: InstructionVariantName): string {
  const build = INSTRUCTION_VARIANTS[variant]
  if (!build) throw new Error(`unknown claim-check instruction variant: ${variant}`)
  return build()
}

/** Every variant name, for the sweep and for exhaustiveness tests. */
export const INSTRUCTION_VARIANT_NAMES = Object.keys(INSTRUCTION_VARIANTS) as InstructionVariantName[]

// ── The configuration registry ──────────────────────────────────────────────────────────────────

/**
 * The configuration that is LIVE in production — ENG-171 U6's sweep winner.
 *
 * MEASURED PAIR (frozen corpus, 17 human-clean articles + 21 planted breaks, n>=3 per item,
 * ground truth = majority of three blind labelers):
 *
 *                        sweep (U5)        acceptance (U6, independent re-run)
 *     false flags    4/92   (4%)       3/51  (6%)      — target was <15% (R4)
 *     detection      155/155 (100%)    63/63 (100%)    — 0 misses in both
 *     stability      0 flips           0 flips         — no item changed verdict across trials
 *     residual       1 clean article blocked on every trial (the same one in both runs)
 *
 * Two runs, because one is not a rate. The false-flag figure moved 4% -> 6% between them, which is
 * the ordinary spread of a small denominator (one extra blocked trial out of ~50), and BOTH clear
 * the 15% target with room. Detection was 100% in both, over 218 judgements in total; by the rule
 * of three that bounds the true miss rate near 1.5%, NOT at zero — say the bound, never "no article
 * can slip" (R2).
 *
 * WHAT IT COST, AND WHY IT WAS THE ONLY OPTION. The configuration that shipped before this one
 * measured 31% false flags and — the finding that reframed the plan — only 90% detection: it
 * published two planted breaks CONSISTENTLY, so KTD1's "detection stays at 100%" was describing a
 * state that never existed. Levers 1-3 could not fix it. Every instruction that lowered false flags
 * raised misses; the misses were deterministic, so repeat-and-vote reproduced them exactly at 3x
 * the price. Only model capability moved both numbers at once.
 *
 * Opus 5 costs ~$0.036 per publish against Sonnet 4.5's ~$0.015 (median article, measured) — 2.4x,
 * which sits inside the "2-3x the judge charge on every published article, permanently" that KTD10
 * already pre-authorised for repeat-and-vote. The same money, spent on the lever that works.
 *
 * Before editing any field here, re-read `docs/solutions/best-practices/
 * a-labeled-corpus-must-be-frozen-before-anyone-labels-it.md`. The pair above cost three people
 * half a day each to establish, and a change to this object invalidates it.
 */
export const SHIPPED_CLAIM_CHECK_CONFIG: ClaimCheckConfig = {
  name: 'shipped',
  instruction: 'balanced',
  judgeTrials: 1,
  unclear: 'block',
  model: DEFAULT_CLAIM_CHECK_MODEL,
  timeoutMs: CLAIM_CHECK_TIMEOUT_MS,
}

/**
 * Named configurations the sweep may run, in cost order (plan U5). Every row a sweep prints must
 * name one of these keys, so the run is reproducible from the report alone.
 *
 * Cost note: `judgeTrials: 3` is a **permanent** 3× judge charge on every published article if it
 * wins, not a one-off measurement cost. KTD10 pre-authorises that purchase; it is recorded on each
 * config so a reader of the ranked table can see what a row would cost forever.
 */
export const CLAIM_CHECK_CONFIGS: Record<string, ClaimCheckConfig> = {
  shipped: SHIPPED_CLAIM_CHECK_CONFIG,

  /**
   * The gate EXACTLY as it ran before ENG-171 U6. Kept so the 31%/90% baseline stays reproducible
   * after the default moves — the same reason ENG-170's harness keeps its frozen `production`
   * replica. Do not delete it to tidy up; a baseline you can no longer re-measure is a memory.
   */
  'pre-eng171': {
    name: 'pre-eng171',
    instruction: 'shipped',
    judgeTrials: 1,
    unclear: 'block',
    model: PRE_ENG171_CLAIM_CHECK_MODEL,
  },

  // ── lever 1: instruction wording (free at runtime) ──
  'narrow-checkable': {
    name: 'narrow-checkable',
    instruction: 'narrow-checkable',
    judgeTrials: 1,
    unclear: 'block',
    model: DEFAULT_CLAIM_CHECK_MODEL,
  },

  // ── lever 1b: the DETECTION fix. U4 measured the shipped instruction missing 2 of 22 planted
  //    breaks — both inline-citation swaps to a wrong outlet that IS in the verified set. ──
  'citation-strict': {
    name: 'citation-strict',
    instruction: 'citation-strict',
    judgeTrials: 1,
    unclear: 'block',
    model: DEFAULT_CLAIM_CHECK_MODEL,
  },
  balanced: {
    name: 'balanced',
    instruction: 'balanced',
    judgeTrials: 1,
    unclear: 'block',
    model: DEFAULT_CLAIM_CHECK_MODEL,
  },
  'balanced+vote3': {
    name: 'balanced+vote3',
    instruction: 'balanced',
    judgeTrials: 3,
    unclear: 'block',
    model: DEFAULT_CLAIM_CHECK_MODEL,
  },

  // ── lever 2: `unclear` no longer blocks (free at runtime; ADMISSIBLE ONLY IF no broken twin
  //    lands on `unclear` — the sweep must verify that per configuration, not assume it) ──
  'unclear-passes': {
    name: 'unclear-passes',
    instruction: 'shipped',
    judgeTrials: 1,
    unclear: 'pass',
    model: DEFAULT_CLAIM_CHECK_MODEL,
  },
  'narrow-checkable+unclear-passes': {
    name: 'narrow-checkable+unclear-passes',
    instruction: 'narrow-checkable',
    judgeTrials: 1,
    unclear: 'pass',
    model: DEFAULT_CLAIM_CHECK_MODEL,
  },

  // ── lever 3: repeat-and-vote (2–3× the judge charge on every published article, PERMANENTLY) ──
  'vote3': {
    name: 'vote3',
    instruction: 'shipped',
    judgeTrials: 3,
    unclear: 'block',
    model: DEFAULT_CLAIM_CHECK_MODEL,
  },
  'narrow-checkable+vote3': {
    name: 'narrow-checkable+vote3',
    instruction: 'narrow-checkable',
    judgeTrials: 3,
    unclear: 'block',
    model: DEFAULT_CLAIM_CHECK_MODEL,
  },

  // ── lever 4: MODEL. U4/U5 established that levers 1-3 cannot clear the bar — every instruction
  //    that lowers false flags raises misses, and the two twins missed by ALL FOUR instruction
  //    variants are missed DETERMINISTICALLY, so no amount of majority voting recovers them. A
  //    consistent miss is not noise. That leaves model capability as the only untried axis.
  //
  //    Both slugs verified routable against the live OpenRouter model list before use — an
  //    unroutable id fails the judge call, which fails CLOSED, which prints as a 0% publish rate
  //    and reads as a catastrophically bad configuration rather than as a typo. ──
  'balanced-sonnet5': {
    name: 'balanced-sonnet5',
    instruction: 'balanced',
    judgeTrials: 1,
    unclear: 'block',
    model: 'anthropic/claude-sonnet-5',
    timeoutMs: CLAIM_CHECK_TIMEOUT_MS,
  },
  'balanced-opus5': {
    name: 'balanced-opus5',
    instruction: 'balanced',
    judgeTrials: 1,
    unclear: 'block',
    model: 'anthropic/claude-opus-5',
    timeoutMs: CLAIM_CHECK_TIMEOUT_MS,
  },

  // ── ENG-278: block on MATERIAL unsupported claims only ──
  //
  //    The shipped configuration one field at a time: same instruction lineage, same trials, same
  //    unclear policy, same model, same timeout — plus the materiality split and `immaterial: 'pass'`.
  //    So a difference measured against `shipped` is attributable to this change and nothing else.
  //
  //    NOT SHIPPED. ENG-274's blind read is the reason to try it (75% of refusals wrong, agreement with
  //    the editor indistinguishable from chance), and U3 is the reason it may not survive: ENG-171
  //    recorded that every instruction which lowered false flags raised misses, so this is promoted
  //    only if false flags fall AND misses do not rise, measured on the 18-article HUMAN corpus.
  materiality: {
    name: 'materiality',
    instruction: 'materiality',
    judgeTrials: 1,
    unclear: 'block',
    immaterial: 'pass',
    model: 'anthropic/claude-opus-5',
    timeoutMs: CLAIM_CHECK_TIMEOUT_MS,
  },

  //    The control arm for the above. Identical, except an immaterial verdict still BLOCKS — so U3 can
  //    separate "the judge now SEES materiality" from "the gate now ACTS on it". Without this row a
  //    change in the numbers cannot be attributed to either half.
  'materiality-detect-only': {
    name: 'materiality-detect-only',
    instruction: 'materiality',
    judgeTrials: 1,
    unclear: 'block',
    immaterial: 'block',
    model: 'anthropic/claude-opus-5',
    timeoutMs: CLAIM_CHECK_TIMEOUT_MS,
  },

  // ── lever 4 (downward): is Sonnet's extra strength over Haiku load-bearing at this bar?
  //    The comparison the plan names is U2's Haiku (ENG-90 KTD10 chose Sonnet over exactly this).
  //
  //    WHERE THESE SLUGS COME FROM, accurately. Only the Haiku id below is also pinned in
  //    `src/lib/ai/openrouter.ts` (as `HAIKU_MODEL`) — that module pins the models the PRODUCT
  //    calls, and neither Opus 5 nor Sonnet 5 is one of them, so those two are declared here and
  //    were verified routable against the live OpenRouter model list before use.
  //
  //    Haiku is written as a LITERAL rather than imported from `openrouter.ts` on purpose. This
  //    registry is a module-level const evaluated at import time, and `claim-check.ts` imports it,
  //    so importing a symbol here forces every test that partial-mocks `@/lib/ai/openrouter` to add
  //    that export or fail at module load — which is exactly what happened when it was tried
  //    (`read-image-url.test.ts` collected 0 tests). A drifting sweep-only slug is the cheaper risk.
  //
  //    Do NOT invent an id: an unroutable one fails the judge call, which fails CLOSED, which would
  //    print as a 0% publish rate and read as a catastrophically bad configuration, not as a typo. ──
  'haiku-judge': {
    name: 'haiku-judge',
    instruction: 'narrow-checkable',
    judgeTrials: 1,
    unclear: 'block',
    model: 'anthropic/claude-haiku-4.5',
  },
}

/**
 * Resolve a configuration from its recorded name, or pass an explicit object through.
 *
 * Throws on an unknown name rather than falling back to `shipped`: a typo'd sweep row that
 * silently measured the baseline again would look like "the lever did nothing", which is the
 * single most expensive way to misread this measurement.
 */
export function resolveClaimCheckConfig(
  config: ClaimCheckConfig | string | undefined | null,
): ClaimCheckConfig {
  if (config == null) return SHIPPED_CLAIM_CHECK_CONFIG
  if (typeof config !== 'string') return config
  const hit = CLAIM_CHECK_CONFIGS[config]
  if (!hit) {
    throw new Error(
      `unknown claim-check config: ${config} (known: ${Object.keys(CLAIM_CHECK_CONFIGS).join(', ')})`,
    )
  }
  return hit
}

/**
 * Resolve N completed judge verdicts to one, majority wins.
 *
 * Ties break toward the MOST CONSERVATIVE verdict present — `unsupported` over `unclear` over
 * `supported`. An even `judgeTrials` is refused by {@link assertConfigSane}, so a tie only arises
 * when trials failed unevenly; resolving it toward "supported" there would be a sensitivity cut
 * arriving through an outage, which KTD1 forbids.
 *
 * Callers pass ONLY completed verdicts. A failed judgement is not a vote — it is an absence of one,
 * and the caller decides fail-closed separately.
 */
const CONSERVATISM_RANK: Record<string, number> = { unsupported: 2, unclear: 1, supported: 0 }

export function majorityVerdict(verdicts: string[]): string | null {
  if (verdicts.length === 0) return null
  const counts = new Map<string, number>()
  for (const v of verdicts) counts.set(v, (counts.get(v) ?? 0) + 1)
  let best: string | null = null
  let bestCount = -1
  for (const [verdict, count] of counts) {
    if (count > bestCount) {
      best = verdict
      bestCount = count
    } else if (count === bestCount && best != null) {
      // Tie → the more conservative of the two.
      if ((CONSERVATISM_RANK[verdict] ?? 0) > (CONSERVATISM_RANK[best] ?? 0)) best = verdict
    }
  }
  return best
}

/**
 * Reject a configuration that cannot mean what it says, at resolve time rather than mid-sweep.
 * An even `judgeTrials` is the one that matters: it manufactures ties on every disagreement.
 */
export function assertConfigSane(config: ClaimCheckConfig): void {
  if (!Number.isInteger(config.judgeTrials) || config.judgeTrials < 1) {
    throw new Error(`claim-check config ${config.name}: judgeTrials must be a positive integer`)
  }
  if (config.judgeTrials % 2 === 0) {
    throw new Error(
      `claim-check config ${config.name}: judgeTrials must be ODD (got ${config.judgeTrials}) — an even vote ties on every disagreement`,
    )
  }
  if (!INSTRUCTION_VARIANTS[config.instruction]) {
    throw new Error(`claim-check config ${config.name}: unknown instruction variant ${config.instruction}`)
  }
  if (!config.model) throw new Error(`claim-check config ${config.name}: model is required`)
  // ENG-278 — a SILENTLY INERT lever is the failure mode this repo keeps paying for: only the
  // `materiality` instruction offers the judge `unsupported_minor`, so `immaterial: 'pass'` on any
  // other variant claims a behaviour the configuration cannot have, and a sweep row would report
  // "the lever did nothing" when the lever was never reachable. Throw instead.
  if (config.immaterial === 'pass' && config.instruction !== 'materiality') {
    throw new Error(
      `claim-check config ${config.name}: immaterial:'pass' requires instruction:'materiality' — ` +
        `no other variant offers the judge "unsupported_minor", so this would be silently inert`,
    )
  }
}
