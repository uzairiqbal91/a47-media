/**
 * ENG-276 U1 — the source quality gate's judgement primitives.
 *
 * ── What this answers, and why it is a SECOND question rather than a wider one ──
 * Every searched source already passes `verifySources`' substantiation judge: "Does the SOURCE TEXT
 * substantiate this topic?" That question is honest and calibrated (ENG-171), and it is NOT the
 * question this module asks. A ten-story local-news roundup with one on-topic paragraph substantiates
 * truthfully, and `selectRelevantExcerpt` then keeps the 4,000-character window with maximum topic
 * overlap — so the persisted evidence looks clean while the page is 95% about something else. That is
 * the audited Panama City failure. Nothing anywhere asked "is this page ABOUT the topic?".
 *
 * So the aboutness question rides a SECOND `judgeGrounded` call (KTD1). The verify call stays
 * byte-identical: that pair is the calibrated substrate of the whole gate stack, and rewording it
 * would owe a full ENG-171-style recalibration nobody has budgeted. The two compose as a conjunction
 * — verify gates EXISTENCE and fails closed, relevance gates QUALITY and fails OPEN (KTD5) — so there
 * is no disagreement case to arbitrate.
 *
 * ── Why relevance fails OPEN when verify fails CLOSED (KTD5) ──
 * The codebase default is fail-closed, and it is right for verify: admitting a page nobody could read
 * is admitting unverified evidence. Here the adverse action is the opposite — DELETING evidence that
 * already cleared the fail-closed gate. An OpenRouter outage that silently thinned every corpus by
 * half would look exactly like a run that found little, and no operator would ever be told. A failed
 * relevance judgement therefore KEEPS the source, exempts it from blocking, contributes no relevance
 * term to its rank, and is recorded as `judge_failed` in the audit.
 *
 * ── Why the paid scan is deterministic (KTD3) ──
 * "Does this page carry a paid-placement disclosure" is not a judgement, it is a string match: the
 * audited APME FX page opens with the words "This is a paid press release". Teaching a model to
 * detect what is computable is the same mistake ENG-335 declined when it refused to teach the judge
 * recency. The scan runs over a bounded HEAD SLICE of the cleaned page text, captured during
 * verification while the full body still exists — NOT the excerpt, whose topic-matched window can
 * legitimately start below a top-of-page notice, which would make the audited case undetectable.
 *
 * Historical plan: ENG-276 in Linear and git history (U1).
 * Prototype: scripts/eng276-angle-dilution.ts (the 2026-08-09 measurement's judge).
 */

import { judgeGrounded, type GroundedVerdict, type VerdictSchema } from '@/lib/ai/grounded-judge'
// The enums live in a dependency-free module so the workflow bundle can import them without pulling
// `node:crypto` in through the judge. Re-exported here so a server-side caller has one import.
import {
  RELEVANCE_JUDGE_FAILED,
  RELEVANCE_VERDICTS,
  type RelevanceOutcome,
  type RelevanceVerdict,
  type SourceDropReason,
} from '@/lib/ai/source-quality-types'
export {
  RELEVANCE_JUDGE_FAILED,
  RELEVANCE_VERDICTS,
  SOURCE_DROP_REASONS,
  type DroppedSourceRecord,
  type RelevanceOutcome,
  type RelevanceVerdict,
  type SourceDropReason,
} from '@/lib/ai/source-quality-types'
import {
  PRESS_RELEASE_HOSTS,
  PRESS_RELEASE_PATH_HINTS,
} from '@/lib/ai/research-ranking-config'
// The enum itself lives with `Source` (client-reachable, pure); only the DERIVATION is here, because
// it reads the ranking config and this module reaches `node:crypto` through the judge.
import type { SourceClass } from '@/lib/content/sources'

/**
 * The relevance judge's model. The VALUE and its measurement live in `text-models.ts`.
 *
 * NOT HAIKU (KTD2), and that argument is unchanged by ENG-571. Aboutness is a subtler question than
 * substantiation: "this page is mostly about something else" needs the topic's actual claim held in
 * mind while reading a body that mentions it in passing. The 2026-08-09 study made the same call
 * before its first judge call, on the method ground that a judge too weak for the question returns
 * noise, and noise biases toward the null — a gate built on a noisy verdict blocks good sources and
 * clears junk at roughly the same rate, which is the failure mode the retired article-level topic
 * gate died of.
 *
 * ENG-571 moved this off Sonnet 4.5 to `openai/gpt-5.6-terra`, which is a stronger reader than
 * Haiku, not a weaker one, so KTD2 still holds. It was chosen on STRICTNESS rather than price: on 30
 * real sources it agreed with Sonnet 87% of the time and on the four disagreements it was never the
 * stricter one. This gate drops a source when it is unsure, so a harsher model loses research
 * silently — that column, not the agreement rate, is why it was safe to move.
 */
// ENG-571 — the value now lives in `text-models.ts` with the measurement that chose it. Imported as
// well as re-exported: `export { X } from` does NOT bind the name in this module's own scope, and
// the only local reader is the `model:` field below.
import { RELEVANCE_JUDGE_MODEL } from './text-models'

export { RELEVANCE_JUDGE_MODEL }

/**
 * Per-call timeout for the relevance judge.
 *
 * NOT `JUDGE_TIMEOUT_MS` (15s). That constant is tuned for the U2 verify path's NON-reasoning Haiku,
 * which stops at ~22 tokens. A reasoning-capable judge spends tokens before it writes JSON — Sonnet
 * 4.5 measured 78–188 in ENG-171's calibration — so a 15s budget would convert ordinary thinking
 * into a timeout, and under KTD5's keep-and-mark semantics a timeout is not a rejection but a
 * SILENTLY UNGATED source. A gate that degrades to "off" under load is worse than no gate, because
 * nothing distinguishes the two.
 *
 * ENG-571 kept 25s while moving the model to `gpt-5.6-terra`, which is far faster here (1.5s typical,
 * 2.0s at the tail, and only 3 reasoning tokens against Grok's 603 on the same question). The
 * headroom is now large rather than tight. It is deliberately NOT tightened to match: the cost of
 * this number being too small is a source that passes ungated, and nothing in the measurement argues
 * for buying a smaller safety margin.
 *
 * 25s sits inside the research call's own deadline arithmetic: the gate is bounded further by the
 * remaining-time clamp in {@link judgeSourceRelevance}, so this is a ceiling, never an extension.
 */
export const RELEVANCE_TIMEOUT_MS = 25_000

/**
 * Completion budget for the relevance judgement.
 *
 * EXPLICIT, per the trap documented at the top of `grounded-judge.ts`: its shared 3,000-token default
 * is derived from the claim check's 60s timeout, and at the measured ~65 tok/s a reasoning model
 * allowed 3,000 tokens needs ~46s — nearly twice this call's budget. The answer is one enum and one
 * integer (~25 tokens); 900 leaves generous room for Sonnet's reasoning prefix while staying well
 * inside {@link RELEVANCE_TIMEOUT_MS} at the measured throughput. Passing our own pair rather than
 * lowering the shared constant is what that header explicitly asks a new caller to do — lowering it
 * would silently re-narrow the claim check.
 */
export const RELEVANCE_MAX_TOKENS = 900

/**
 * The verdict schema, mirroring the verify schema's shape (enum + bounded integer, nothing else).
 *
 * `closedVerdict` is `off_topic` because {@link VerdictSchema} requires the sentinel to be a member of
 * the enum — but NOTHING in this module ever acts on that sentinel as a verdict. `judgeGrounded`
 * returns `failed: true` alongside it, and {@link judgeSourceRelevance} translates that flag into
 * {@link RELEVANCE_JUDGE_FAILED} before any caller sees a verdict. The mapping is asserted by test:
 * a fail-closed sentinel leaking through as a real `off_topic` would turn every judge outage into a
 * mass deletion of good evidence, which is precisely what KTD5 forbids.
 */
const RELEVANCE_VERDICT_SCHEMA: VerdictSchema = Object.freeze({
  verdicts: RELEVANCE_VERDICTS,
  closedVerdict: 'off_topic',
  minScore: 0,
  maxScore: 10,
  closedScore: 0,
})

/**
 * The aboutness question.
 *
 * Deliberately contrastive rather than a bare "is this relevant?": the distinction that matters is
 * between a page ABOUT the topic and a page that MENTIONS it, and a judge asked the loose form
 * converges on "mentions" — every source verify let through mentions the topic by construction, so
 * the loose question has no discriminating power at all.
 *
 * The topic is the server's own held topic (KD5), never the drafted article. The 2026-08-09 study's
 * method lesson: judging a source against a drafted lede biases the verdict toward whatever angle the
 * writer invented, so a hallucinated angle would validate its own sources.
 */
export function relevanceQuestion(topic: string): string {
  return (
    'Is the SOURCE TEXT a page ABOUT this topic, or a page that merely mentions it? '
    + 'Answer "on_topic" when the page\'s main subject is this topic. '
    + 'Answer "tangential" when the topic is a real but secondary part of a page mainly about '
    + 'something else. '
    + 'Answer "off_topic" when the page is about other subjects and the topic appears only in '
    + 'passing, in a list of unrelated items, or not at all. '
    + `Topic: ${topic}`
  )
}

/**
 * Literal paid-placement disclosures (KTD3).
 *
 * CONSERVATIVE BY DESIGN. Every phrase here says, in the page's own words, that the placement was
 * paid for — none of them fire on a page merely reporting about advertising, sponsorship or press
 * releases, because each carries the self-referential framing ("this ... is a paid ...", "sponsored
 * content", "paid press release"). The cost asymmetry is the reason: a false positive here DELETES a
 * good source, and this gate's whole design constraint (KD1) is that the retired topic gate was
 * removed for exactly that. A missed paid placement merely leaves us where we are today.
 *
 * Matched case-insensitively against a whitespace-collapsed head slice, so a phrase split across
 * markup or line breaks in the original HTML still matches.
 */
export const PAID_PLACEMENT_PHRASES: readonly string[] = Object.freeze([
  'paid press release',
  'this is a paid',
  'this article is paid',
  'sponsored content',
  'sponsored post',
  'sponsored article',
  'paid content',
  'paid post',
  'paid advertisement',
  'advertorial',
  'promoted content',
  'press release distributor',
  'paid distribution',
  'this is a sponsored',
])

/**
 * How much of the cleaned page text the paid scan reads.
 *
 * A disclosure that means anything is at the TOP of the page — that is what a disclosure is for, and
 * it is where the audited APME FX notice sat. Scanning the whole body would instead match any page
 * that discusses sponsorship in its fifth paragraph, which is a news story about advertising, not an
 * advertisement. The bound is the conservatism: matching only near the top is what makes a hit mean
 * "this page declares itself paid" rather than "this page contains the word paid".
 */
export const PAID_SCAN_HEAD_CHARS = 1_500

export interface PaidPlacementScan {
  /** True when the head slice declares the placement paid. */
  paid: boolean
  /** The phrase that matched, for the audit log. Null when nothing matched. */
  phrase: string | null
}

/**
 * Scan a page's HEAD SLICE for a paid-placement disclosure. Pure, deterministic, no failure mode.
 *
 * Takes the head slice rather than slicing here, so the caller's capture point — verification, while
 * the full body still exists — is the single place that decides what "head" means. Passing an excerpt
 * to this function would silently under-detect: `selectRelevantExcerpt` picks the topic-densest
 * 4,000-char window, which on the audited page starts BELOW the notice.
 */
export function scanPaidPlacement(headSlice: string): PaidPlacementScan {
  const haystack = headSlice.slice(0, PAID_SCAN_HEAD_CHARS).replace(/\s+/g, ' ').toLowerCase()
  for (const phrase of PAID_PLACEMENT_PHRASES) {
    if (haystack.includes(phrase)) return { paid: true, phrase }
  }
  return { paid: false, phrase: null }
}

export interface JudgeSourceRelevanceArgs {
  /** The verified excerpt — the exact string the writer will read and the claim check will judge. */
  excerpt: string
  /** The server-held topic (KD5). Never the drafted article, never a model-supplied angle. */
  topic: string
  /** Absolute epoch-ms deadline for the whole research call. The call is clamped to fit inside it. */
  deadlineAt: number
  /** Injected for tests only; production takes the shipped judge. */
  judge?: typeof judgeGrounded
  /** Injected clock for the remaining-time clamp. */
  now?: () => number
}

/**
 * The minimum time worth starting a judge call with.
 *
 * Below this the call cannot plausibly complete, and starting it anyway spends a token budget to
 * arrive at the same `judge_failed` the clamp can return for free. Mirrors the `Math.max(1_000, …)`
 * floors the verify path already uses on its own deadline arithmetic.
 */
const MIN_JUDGE_MS = 1_000

/**
 * Judge one verified source for topic aboutness. NEVER throws, NEVER returns a drop on failure.
 *
 * The effective timeout is the LESSER of {@link RELEVANCE_TIMEOUT_MS} and the time left before the
 * run's deadline — the same remaining-time clamp `verifyProvider` applies to the verify pass. Without
 * it a batch of gate calls late in a run would each wait their full budget and overrun the route's
 * `maxDuration`, killing an article that was already written.
 */
export async function judgeSourceRelevance(
  args: JudgeSourceRelevanceArgs,
): Promise<RelevanceOutcome> {
  const { excerpt, topic, deadlineAt, judge = judgeGrounded, now = Date.now } = args

  const remainingMs = deadlineAt - now()
  if (remainingMs < MIN_JUDGE_MS) return { verdict: RELEVANCE_JUDGE_FAILED, score: null }

  let verdict: GroundedVerdict
  try {
    verdict = await judge({
      untrustedText: excerpt,
      question: relevanceQuestion(topic),
      verdictSchema: RELEVANCE_VERDICT_SCHEMA,
      model: RELEVANCE_JUDGE_MODEL,
      timeoutMs: Math.min(RELEVANCE_TIMEOUT_MS, remainingMs),
      maxTokens: RELEVANCE_MAX_TOKENS,
      tag: 'judge.relevance',
    })
  } catch {
    // `judgeGrounded` already swallows call/parse failures, so reaching here is a contract error. It
    // still resolves to keep-and-mark: an exception is even less evidence that a page is off-topic
    // than a timeout is.
    return { verdict: RELEVANCE_JUDGE_FAILED, score: null }
  }

  // THE KTD5 TRANSLATION. `judgeGrounded` fails CLOSED to `off_topic` with `failed: true`; this seam
  // is the one place that turns that sentinel into keep-and-mark. Read `failed` FIRST — an outage
  // and a genuine off-topic verdict are byte-identical in the `verdict` field alone, and confusing
  // them deletes evidence at exactly the moment nothing is working.
  if (verdict.failed) return { verdict: RELEVANCE_JUDGE_FAILED, score: null }

  // Re-validate the enum on OUR side rather than trusting the helper's. `judgeGrounded` validates
  // against the schema it was handed, but this module's callers branch on the literal union, and a
  // value outside it must degrade to keep-and-mark rather than to a block.
  if (!(RELEVANCE_VERDICTS as readonly string[]).includes(verdict.verdict)) {
    return { verdict: RELEVANCE_JUDGE_FAILED, score: null }
  }
  return { verdict: verdict.verdict as RelevanceVerdict, score: verdict.score }
}

/** What the gate decided about one source. `relevance` is `judge_failed` when it could not decide. */
export interface SourceQualityAssessment {
  relevance: RelevanceOutcome
  paid: PaidPlacementScan
  /** True when the source must be removed BEFORE the cut — off-topic or a declared paid placement. */
  blocked: boolean
  /** Present only when `blocked`. The reason recorded in the audit. */
  blockReason: Extract<SourceDropReason, 'off_topic' | 'paid_placement'> | null
}

/**
 * Combine the two signals into one decision.
 *
 * ORDER MATTERS. The paid scan is checked first and independently of the judge: a paid placement is
 * blocked whatever its relevance, because the audited APME FX page was perfectly on-topic — a forex
 * broker's own release cited as an authoritative "study" of forex. Blocking it on relevance was never
 * going to work; that is the entire reason the paid scan exists as a separate signal.
 *
 * And a `judge_failed` relevance NEVER blocks (KTD5) — but it also never exempts a source from the
 * paid scan, which is deterministic and has no failure mode of its own.
 */
export function assessSourceQuality(
  relevance: RelevanceOutcome,
  paid: PaidPlacementScan,
): SourceQualityAssessment {
  if (paid.paid) return { relevance, paid, blocked: true, blockReason: 'paid_placement' }
  if (relevance.verdict === 'off_topic') {
    return { relevance, paid, blocked: true, blockReason: 'off_topic' }
  }
  return { relevance, paid, blocked: false, blockReason: null }
}

/**
 * Derive a source's class from its URL. Pure and structural — no page text, no model verdict.
 *
 * WHAT THIS IS FOR (R7). An ordinary company press release is legitimate evidence of a claim being
 * MADE and is never evidence of it being CHECKED. Both the writer and the claim-check judge need to
 * know which they are holding, so an article may say "the company announced" and may never say "a
 * study found". The audited APME FX page is the failure this closes on the writing side — a broker's
 * own release cited twice as an authoritative "study" — though that particular page is now blocked
 * outright by the paid scan, one tier earlier.
 *
 * Reuses the SAME wire-host list the ranking's authority penalty reads, so a host added for one
 * purpose is not silently missing from the other. The path hints extend it to the case the host list
 * cannot see: a release republished under a publisher's own domain or served from a company
 * newsroom, which is precisely where it least looks like one.
 *
 * Returns null for anything unrecognised. Fail-neutral, exactly like `authorityScore`: an unlabelled
 * source is treated as ordinary reporting, which is the status quo, rather than accused of being a
 * release on no evidence.
 */
export function deriveSourceClass(url: string): SourceClass | null {
  let host: string
  let path: string
  try {
    const parsed = new URL(url)
    host = parsed.hostname.toLowerCase()
    path = parsed.pathname.toLowerCase()
  } catch {
    return null
  }
  const isWire = PRESS_RELEASE_HOSTS.some((entry) => host === entry || host.endsWith(`.${entry}`))
  if (isWire) return 'press_release'
  if (PRESS_RELEASE_PATH_HINTS.some((hint) => path.includes(hint))) return 'press_release'
  return null
}
