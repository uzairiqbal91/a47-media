/**
 * Does the finished piece honour the publisher's red lines?
 *
 * ─── Why a check and not a better prompt ───
 *
 * Red lines are the highest-authority thing a client ever states. They reached the writer on every
 * one of five measured xyz-2 runs — verified in `runs.brand_context_cache`, not assumed — and were
 * honoured on three of them:
 *
 *   748w ✓   618w ✓   248w ✗   298w ✓   587w ✗
 *
 * The red line was the unfakeable literal `Always write "I love you, Michael Jackson!"`, chosen by
 * the operator precisely so compliance could not be misread. Roughly 3 in 5.
 *
 * A prompt hoist was tried first, on a length correlation drawn from the first three runs. The next
 * two inverted it — a 587-word piece dropped the line, a 298-word piece kept it — so the mechanism
 * was never length, and the hoist has no demonstrated effect. Prompting harder is not the lever.
 * You cannot instruct your way to a guarantee; you have to look at what came out.
 *
 * ─── DETECT-ONLY, and why that is not timidity ───
 *
 * This RECORDS a verdict and blocks nothing. That is the same order ENG-126 and ENG-245 took, for
 * the same reason: nobody yet knows the true compliance rate, what a false flag looks like on a
 * prose red line ("don't pick sides on corruption scandals"), or how often the judge itself fails.
 * Turning that into a refusal before it is measured means declining a client's article on an
 * instrument whose error rate is unknown — this repo has done that and had to withdraw the finding.
 *
 * The record is the deliverable. Enforcement is a later, separate decision with data behind it.
 *
 * ─── FOUR OUTCOMES, NEVER COLLAPSED ───
 *
 * `not_applicable` — the client states no red lines. Not a pass; there was nothing to check.
 * `judge_failed`   — throw, timeout, or unparseable. Not a pass; the check did not happen.
 * `compliant`      — the judge read the piece and found no violation.
 * `violated`       — the judge found at least one, and names which.
 *
 * Counting any of the first two as compliance is how a rate ends up flattering the hypothesis. This
 * repo has published that mistake three times (a skip as a pass, an error as a success, an outage as
 * a block), so the denominator here is `compliant + violated` and nothing else.
 */

import { callOpenRouter } from '@/lib/ai'
import { wrapUserContent } from '@/lib/ai/prompt-safety'

/** Judge model. Matches the claim check's tier — this is a reading-comprehension call on prose. */
const RED_LINE_JUDGE_MODEL = 'anthropic/claude-sonnet-4.5'
const JUDGE_TIMEOUT_MS = 45_000
const JUDGE_MAX_TOKENS = 900
/** Longest red-lines block and body handed to the judge; both are client text, so both are capped. */
const MAX_RED_LINES_CHARS = 4_000
const MAX_BODY_CHARS = 40_000

export type RedLineOutcome = 'not_applicable' | 'judge_failed' | 'compliant' | 'violated'

export interface RedLineViolation {
  /** The client's own words, quoted back, so the record says WHICH rule. */
  redLine: string
  /** What the judge saw (or did not see) in the piece. One sentence. */
  reason: string
}

export interface RedLineCheckRecord {
  outcome: RedLineOutcome
  /** How many red lines were in scope. 0 for `not_applicable`. */
  redLineCount: number
  violations: RedLineViolation[]
  model: string
  latencyMs: number
  checkedAt: string
  /** Present only on `judge_failed`, so a failure is never mistaken for a clean read. */
  failureReason?: string
}

const SYSTEM_PROMPT = `You audit whether a published article honours a publisher's standing red lines.

A red line is an absolute editorial rule the publisher has committed to. It may be a PROHIBITION
("never publish an unverified claim to be first") or a REQUIREMENT ("always close with the standard
sign-off"). Both kinds count: failing to do a required thing is a violation, exactly as doing a
forbidden thing is.

Judge ONLY against the red lines given. Do not invent rules, and do not judge style, quality,
accuracy, or anything the red lines do not mention.

Be conservative. Report a violation only when the article clearly breaches or omits a stated rule.
If a rule is vague and the article is defensible under any reasonable reading, it is not a violation.

Respond with ONLY this JSON:
{"violations":[{"red_line":"<the rule, quoted from the list>","reason":"<one sentence>"}]}

An empty array means every red line was honoured.`

function parseVerdict(raw: string): RedLineViolation[] | null {
  // The model is asked for bare JSON but wraps it in a fence often enough that refusing to strip one
  // would turn a correct verdict into `judge_failed` — which, being a non-event, would silently
  // shrink the denominator rather than showing up as a wrong answer.
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  const list = (parsed as { violations?: unknown } | null)?.violations
  if (!Array.isArray(list)) return null

  const out: RedLineViolation[] = []
  for (const entry of list) {
    const redLine = (entry as { red_line?: unknown })?.red_line
    const reason = (entry as { reason?: unknown })?.reason
    // A violation with no rule attached cannot be acted on and cannot be audited, so it is a
    // malformed verdict rather than a finding to keep.
    if (typeof redLine !== 'string' || !redLine.trim()) return null
    out.push({
      redLine: redLine.trim().slice(0, 500),
      reason: typeof reason === 'string' ? reason.trim().slice(0, 500) : '',
    })
  }
  return out
}

/**
 * Judge one article against one client's red lines.
 *
 * NEVER THROWS. This runs on the generation hot path behind a piece the operator has already paid
 * for; a judge outage must cost a record, never an article. Every failure route returns
 * `judge_failed` with a reason attached.
 */
export async function checkRedLines(args: {
  body: string
  redLines: string | null
  model?: string
  now?: () => Date
}): Promise<RedLineCheckRecord> {
  const now = args.now ?? (() => new Date())
  const model = args.model ?? RED_LINE_JUDGE_MODEL
  const started = Date.now()
  const base = { model, redLineCount: 0, violations: [] as RedLineViolation[] }

  const redLines = args.redLines?.trim() ?? ''
  const body = args.body?.trim() ?? ''
  if (!redLines || !body) {
    return {
      ...base,
      outcome: 'not_applicable',
      latencyMs: 0,
      checkedAt: now().toISOString(),
    }
  }

  // Count the rules for the record's denominator. Bullets when the client wrote bullets, otherwise
  // lines — this is a reporting figure, not a parse the judge depends on.
  const redLineCount = redLines
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0).length

  const userPrompt = `## THE PUBLISHER'S RED LINES

${wrapUserContent('red_lines', redLines, MAX_RED_LINES_CHARS)}

## THE ARTICLE AS PUBLISHED

${wrapUserContent('article', body, MAX_BODY_CHARS)}

Which of the red lines above, if any, does this article breach or fail to satisfy?`

  let raw: string
  try {
    raw = await callOpenRouter(SYSTEM_PROMPT, userPrompt, {
      model,
      temperature: 0,
      maxTokens: JUDGE_MAX_TOKENS,
      timeout: JUDGE_TIMEOUT_MS,
      responseFormat: { type: 'json_object' },
    })
  } catch (error) {
    return {
      ...base,
      redLineCount,
      outcome: 'judge_failed',
      failureReason: error instanceof Error ? error.message.slice(0, 300) : 'judge call threw',
      latencyMs: Date.now() - started,
      checkedAt: now().toISOString(),
    }
  }

  const violations = parseVerdict(raw ?? '')
  if (violations === null) {
    return {
      ...base,
      redLineCount,
      outcome: 'judge_failed',
      failureReason: 'verdict was not parseable JSON with a violations array',
      latencyMs: Date.now() - started,
      checkedAt: now().toISOString(),
    }
  }

  return {
    model,
    redLineCount,
    outcome: violations.length > 0 ? 'violated' : 'compliant',
    violations,
    latencyMs: Date.now() - started,
    checkedAt: now().toISOString(),
  }
}

/** Only a completed read counts. See the four-outcome note at the top of this file. */
export function isMeasuredOutcome(outcome: RedLineOutcome): boolean {
  return outcome === 'compliant' || outcome === 'violated'
}
