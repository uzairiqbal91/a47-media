/**
 * ENG-126 U3 — the structural stage: one flagged sentence in, one sentence out
 * (R5, R6, R8, R9, R10, R24, R26; KTD9, KTD10, KTD11, KTD12).
 *
 * SPAN-SCOPED, NEVER WHOLE-DRAFT (R5)
 * -----------------------------------
 * The rewriter receives ONE flagged sentence and its immediate context, and returns one sentence.
 * It never receives or returns the whole piece. That is not a performance choice: ENG-126's
 * eight-draft trial rewrote all 350 words at once and cut approved drafts 20.7% against 6.4% for
 * rejected ones, pushing half of them under the format floor. Blast radius is the untested
 * variable, so this stage bounds it by construction.
 *
 * NO OVERRIDE — NOT IN A SIGNATURE, NOT IN A RESULT TYPE, NOT BEHIND A FLAG (KTD9)
 * -------------------------------------------------------------------------------
 * The ENG-227 selection-rewrite route has an operator override and is justified in having one:
 * every caller there is a human at the keyboard who can read the sentence. This runs inside
 * generation with nobody watching. Because the filter is a library rather than a route, R24 is
 * enforced at the TYPE boundary — there is no request to inspect and no argument to reject.
 *
 * THE WRAPPER IS NONCE-SUFFIXED AND ITS BASE TAG IS STRIP-LIST REGISTERED (KTD10)
 * ------------------------------------------------------------------------------
 * Both halves, because either alone fails when the other drifts. The flagged sentence is
 * model-authored and, on the pasted-URL path, externally influenced.
 */

import { randomBytes } from 'node:crypto'

import { callOpenRouter, HAIKU_MODEL } from '../../ai/openrouter'
import { sanitizeForPrompt, wrapUserContent } from '../../ai/prompt-safety'
import {
  combineVerdicts,
  factGuard,
  linkGuard,
  protectedRangeGuard,
  sanitisationParityGuard,
  sentenceFloorGuard,
  type GuardRefusal,
} from './guards'
import type { ProtectedRange } from './protected-ranges'

/**
 * Base name of the wrapper tag. Registered in `STRIPPED_TAG_NAMES` so `<slop_sentence…>` in any
 * form — including a guessed nonce — is stripped from the content before the real wrapper is
 * appended. `rewrite-span.test.ts` asserts the registration directly, so the strip-list half cannot
 * drift away from the nonce half.
 */
export const SLOP_SENTENCE_BASE_TAG = 'slop_sentence'

/**
 * OQ5, resolved. Model and cap are chosen TOGETHER, because the cap is a function of the model's
 * per-call latency and the smallest residual budget across R14's six seams.
 *
 * Haiku 4.5: this is a surface-form restatement of one sentence with the meaning held fixed, which
 * is the classifier-shaped end of the workload, not the judge-shaped end. The claim check needs
 * Opus because it decides whether to publish; this decides whether a sentence reads mechanically,
 * and every one of its outputs passes through guards that a stronger model would not relax.
 */
export const REWRITE_MODEL = HAIKU_MODEL

/**
 * Per-ATTEMPT ceiling, which is the only thing `callOpenRouter`'s `timeout` bounds.
 *
 * This was the arithmetic bug: `callOpenRouter` defaults to `MAX_RETRIES = 3` with a
 * `RETRY_DELAY * (attempt + 1)` backoff, so an 8s "per-call" timeout is really 3×8s + 1s + 2s ≈ 27s
 * per rewrite, and the R26 sum was understated ~3×. `callRewriter` now pins `maxRetries: 1` — a
 * surface-form restatement is not worth a retry inside a hard budget — so per-attempt and per-call
 * coincide and `REWRITE_WORST_CASE_MS` is the honest number to reserve.
 */
export const REWRITE_TIMEOUT_MS = 8_000

/** Attempts `callRewriter` allows. Pinned so the per-call cost cannot silently become per-attempt. */
export const REWRITE_MAX_ATTEMPTS = 1

/**
 * What ONE `rewriteSentence` can actually cost, derived rather than restated.
 *
 * The deadline pre-check must reserve this, not `REWRITE_TIMEOUT_MS`: reserving the per-attempt
 * figure is what let the filter start a call with 9s left that could burn far more.
 */
export const REWRITE_WORST_CASE_MS = REWRITE_TIMEOUT_MS * REWRITE_MAX_ATTEMPTS

/**
 * R26 — structural rewrites per piece.
 *
 * 5 × 8s = 40s, inside the 45s tightest residual in `SEAM_CEILINGS` (the three seams with no
 * declared route ceiling, which carry an in-filter deadline instead). The arithmetic is asserted in
 * `rewrite-span.test.ts` against independently named constants rather than against the expression
 * that derives either.
 *
 * The cap is per PIECE, and a multi-field seam must thread ONE `SlopFilterBudget` through every
 * field to keep it so — see `createFilterBudget`.
 */
export const MAX_STRUCTURAL_REWRITES = 5

const SYSTEM_PROMPT = `You restate ONE sentence to remove a mechanical sign of AI writing. You are not an editor and you are not improving the writing.

RULES, in priority order:
1. Preserve meaning exactly. Every fact, figure, date, name, quotation and attribution in the input must appear in the output, unchanged.
2. Preserve voice. Keep the register, the vocabulary level and the sentence's relationship to the ones around it. Do not add opinion, personality, or first-person perspective.
3. Change only what the named pattern requires. Make the minimum effective edit. If a phrase is already fine, leave it.
4. Return ONE sentence of similar length. Never shorter than roughly three-quarters of the input.
5. Never introduce a URL, a domain, a citation, or a figure the input did not carry.

Return ONLY the rewritten sentence. No preamble, no quotes around it, no explanation.`

export interface RewriteRequest {
  /** The exact sentence to restate, sliced from the ORIGINAL text by offset. */
  readonly sentence: string
  /** Offsets of `sentence` in the piece, for the protected-range guard. */
  readonly start: number
  readonly end: number
  /** Immediate context — the sentences either side. Never the whole piece (R5). */
  readonly context: string
  /** Human-readable name of the pattern that fired, e.g. "negative parallelism". */
  readonly patternTitle: string
  readonly protectedRanges: readonly ProtectedRange[]
}

export type RewriteOutcome =
  | { readonly status: 'rewritten'; readonly sentence: string }
  | { readonly status: 'refused'; readonly refusals: readonly GuardRefusal[] }
  | { readonly status: 'failed'; readonly detail: string }

export interface RewriteResult {
  readonly outcome: RewriteOutcome
  /** Advisory observations that gated nothing (R8's entity drift, non-Latin numerals). */
  readonly recorded: readonly GuardRefusal[]
}

/**
 * The model call. Isolated so the guard path can be tested without a provider, and so a caller
 * cannot reach the model without going through `rewriteSentence`.
 */
async function callRewriter(request: RewriteRequest): Promise<string> {
  // Nonce built at the CALL SITE, as grounded-judge.ts does. The base tag is strip-list registered,
  // so a `<slop_sentence…>` the sentence itself embeds is stripped by wrapUserContent's inner
  // sanitisation BEFORE this real wrapper is appended.
  const nonce = randomBytes(6).toString('hex')
  const tag = `${SLOP_SENTENCE_BASE_TAG}_${nonce}`
  const userPrompt = [
    `Pattern to remove: ${request.patternTitle}`,
    '',
    'Surrounding context, for reference only. Do not rewrite it and do not return it:',
    wrapUserContent(`${tag}_context`, request.context),
    '',
    'The sentence to restate:',
    wrapUserContent(tag, request.sentence),
  ].join('\n')

  const raw = await callOpenRouter(SYSTEM_PROMPT, userPrompt, {
    model: REWRITE_MODEL,
    temperature: 0.3,
    maxTokens: 600,
    timeout: REWRITE_TIMEOUT_MS,
    // Pinned. `timeout` is PER ATTEMPT, so the default 3 attempts plus backoff turns an 8s budget
    // into ~27s and silently multiplies R26's sum by three.
    maxRetries: REWRITE_MAX_ATTEMPTS,
    tag: 'writer.rewrite-span',
  })
  return raw.trim()
}

/**
 * Rewrite one flagged sentence, or refuse.
 *
 * The signature accepts a request and an optional injected caller for tests. It accepts NOTHING
 * that could relax a guard — every guard below runs on the ORIGINAL sentence and its verdict is
 * final (R24). On any refusal the original sentence stands and the refusal is recorded (R6).
 */
export async function rewriteSentence(
  request: RewriteRequest,
  callModel: (r: RewriteRequest) => Promise<string> = callRewriter,
): Promise<RewriteResult> {
  // R7 — a sentence overlapping a protected region is never sent at all. Checked BEFORE the model
  // call, so a protected span never reaches a provider.
  const preflight = protectedRangeGuard(request.start, request.end, request.protectedRanges)
  if (!preflight.ok) return { outcome: { status: 'refused', refusals: preflight.refusals }, recorded: [] }

  // KTD12 — the model sees the SANITISED sentence; the splice replaces the ORIGINAL. If those
  // differ, every guard below would be comparing operands the model never worked from.
  const parity = sanitisationParityGuard(request.sentence, sanitizeForPrompt(request.sentence))
  if (!parity.ok) return { outcome: { status: 'refused', refusals: parity.refusals }, recorded: [] }

  let candidate: string
  try {
    candidate = await callModel(request)
  } catch (e) {
    return { outcome: { status: 'failed', detail: (e as Error).message ?? 'rewriter call failed' }, recorded: [] }
  }
  if (!candidate) {
    return { outcome: { status: 'failed', detail: 'rewriter returned an empty sentence' }, recorded: [] }
  }

  const verdict = combineVerdicts(
    factGuard(request.sentence, candidate),
    linkGuard(request.sentence, candidate),
    sentenceFloorGuard(request.sentence, candidate),
  )
  if (!verdict.ok) {
    return { outcome: { status: 'refused', refusals: verdict.refusals }, recorded: verdict.recorded }
  }
  return { outcome: { status: 'rewritten', sentence: candidate }, recorded: verdict.recorded }
}
