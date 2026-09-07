/**
 * §15 U4 (R9, R10) — the ONE repair attempt on a piece that broke a strict rule.
 *
 * ─── ONE ATTEMPT, THEN FLAG. NEVER DISCARD. ───
 *
 * On 2026-08-16 a strict persistence gate with no repair path refused every Daman generation for
 * five days — the writer obeyed a §15 instruction and the gate destroyed the result for obeying.
 * Nothing on this path may discard work, so this function's contract is narrow: it returns a
 * candidate or it returns why it could not, and the caller keeps the original body either way.
 *
 * ─── IT IS NOT THE ARTICLE-REQUIREMENTS REPAIR, AND MUST NOT BECOME IT (KTD9) ───
 *
 * That arm gates on `readerFacingProseIsPreserved` — byte-identical reader-facing prose — and
 * THROWS when a repair fails it. A rule repair changes words by definition, and a 1,100-to-800-word
 * cut cannot preserve prose at all. Routing either through that arm discards the piece.
 *
 * So this repair is validated by `guidelineRepairFidelity` instead, which pins the claims and lets
 * the wording move, and its failure is a recorded refusal rather than a thrown run.
 */

import { callOpenRouterWithFinishReason } from '@/lib/ai/openrouter'
import { wrapDocumentContent } from '@/lib/ai/prompt-safety'

import type { ArticleLengthViolation } from './article-requirements'
import { guidelineRepairFidelity, type GuidelineRepairMismatch } from './guideline-repair-fidelity'
import type { RedLineViolation } from './red-line-check'
import type { GuidelineRepairOutcome } from './guideline-verdict'

const REPAIR_SYSTEM = `You are a copy editor for a digital publication, correcting a finished article so it honours the publisher's own standing rules.

Return ONLY the complete corrected markdown article. No commentary, no code fence, no preamble.

WHAT YOU MAY CHANGE: wording, phrasing, sentence structure, and length.

WHAT YOU MAY NOT CHANGE, under any circumstance:
- any number, figure, percentage, currency amount or date
- any quoted speech, including its punctuation inside the quote marks
- any named person, company, institution, or place
- any link, URL, or citation marker (superscripts, [^n] footnote refs)
- the article's subject and its factual claims

If a rule can only be satisfied by changing one of those, LEAVE THAT RULE UNSATISFIED and correct
the others. A correction that alters a fact is rejected outright and wastes the attempt.

NEVER add a "Sources", "References", "Citations" or "Bibliography" list. The verified source list is
appended automatically from sources that were actually fetched; a list you write is not one.`

/** Same derivation the article-requirements repair uses, so one body budget governs both. */
const REPAIR_DOCUMENT_CHARS_PER_WRITER_TOKEN = 8

export interface GuidelineRepairResult {
  outcome: GuidelineRepairOutcome
  /** The accepted body. Present ONLY when `outcome` is `accepted`. */
  body: string | null
  /** Which fidelity arms moved. Empty unless `outcome` is `fidelity_refused`. */
  mismatches: GuidelineRepairMismatch[]
  /** The text that was refused (KTD11). Null when the repair was accepted or never produced one. */
  refusedCandidate: string | null
  /** A short reason for a `truncated` or `failed` outcome, for the record. */
  failureReason?: string
}

function describeViolations(
  violations: readonly RedLineViolation[],
  lengthViolations: readonly ArticleLengthViolation[],
): string {
  const lines: string[] = []
  for (const v of violations) {
    const list = v.category === 'things_we_never_do' ? 'things we never do' : 'red lines'
    lines.push(`- [${list}] "${v.redLine}"${v.reason ? ` — ${v.reason}` : ''}`)
  }
  for (const v of lengthViolations) {
    lines.push(
      v.code === 'article_words_over'
        ? `- [article length] The article is ${v.actual} words; this publication's maximum is ${v.max}. Cut it to fit without dropping a fact.`
        : `- [article length] The article is ${v.actual} words; this publication's minimum is ${v.min}. Expand the existing material without inventing a new claim.`,
    )
  }
  return lines.join('\n')
}

/**
 * Attempt one repair, validate it, and return the candidate or the reason it was refused.
 *
 * NEVER THROWS. Every failure route — a model error, a truncated response, an empty body, a
 * fidelity refusal — comes back as an outcome the caller records beside the unchanged original.
 * The whole point of R11 is that no branch of this can cost an article.
 */
export async function repairGuidelineViolations(args: {
  body: string
  violations: readonly RedLineViolation[]
  lengthViolations: readonly ArticleLengthViolation[]
  protectedTopic: string
  maxTokens: number
  timeoutMs?: number
}): Promise<GuidelineRepairResult> {
  const described = describeViolations(args.violations, args.lengthViolations)
  if (!described || !args.body.trim()) {
    return { outcome: 'failed', body: null, mismatches: [], refusedCandidate: null, failureReason: 'nothing to repair' }
  }

  let prompt: string
  try {
    prompt = `## THE PUBLISHER'S RULES THIS ARTICLE BROKE

${described}

## REQUIRED PRESERVATION
- Preserve the protected topic exactly: ${args.protectedTopic}
- Preserve every figure, quotation, named entity, link and citation marker exactly as written.
- Change only what is necessary to satisfy the rules above.

## THE ARTICLE TO CORRECT
${wrapDocumentContent('current_payload', args.body, args.maxTokens * REPAIR_DOCUMENT_CHARS_PER_WRITER_TOKEN)}`
  } catch (error) {
    // `wrapDocumentContent` THROWS on an over-budget document rather than truncating it. Here that
    // is a failed repair, never a failed run: the original body is already generated and saved.
    return {
      outcome: 'failed',
      body: null,
      mismatches: [],
      refusedCandidate: null,
      failureReason: error instanceof Error ? error.message.slice(0, 300) : 'repair prompt could not be built',
    }
  }

  let repaired: { content: string; finishReason?: string | null }
  try {
    repaired = await callOpenRouterWithFinishReason(REPAIR_SYSTEM, prompt, {
      temperature: 0,
      maxTokens: args.maxTokens,
      timeout: args.timeoutMs ?? 120_000,
      tag: 'writer.repair',
    })
  } catch (error) {
    return {
      outcome: 'failed',
      body: null,
      mismatches: [],
      refusedCandidate: null,
      failureReason: error instanceof Error ? error.message.slice(0, 300) : 'repair call threw',
    }
  }

  // A TRUNCATED repair is recorded as its OWN outcome, not folded into a fidelity refusal. A piece
  // blocked because the repair ran out of tokens is an infrastructure fact; a piece blocked because
  // the repair changed a figure is a compliance fact. Pooling the two makes the week-three "are the
  // rules wrong?" reading unavailable, so they stay apart and `truncated` is excluded from the
  // block rate.
  if (repaired.finishReason !== 'stop') {
    return {
      outcome: 'truncated',
      body: null,
      mismatches: [],
      refusedCandidate: repaired.content ? repaired.content.slice(0, 4_000) : null,
      failureReason: `repair truncated (finish reason: ${repaired.finishReason ?? 'missing'})`,
    }
  }

  const candidate = (repaired.content ?? '').trim()
  if (!candidate) {
    return { outcome: 'failed', body: null, mismatches: [], refusedCandidate: null, failureReason: 'repair returned an empty body' }
  }

  const fidelity = guidelineRepairFidelity(args.body, candidate)
  if (!fidelity.preserved) {
    return {
      outcome: 'fidelity_refused',
      body: null,
      mismatches: fidelity.mismatches,
      // KTD11 — the refused TEXT, not just a reason code. Without it, "the judge is over-firing"
      // and "the writer is genuinely violating" stay equally consistent with everything on disk.
      refusedCandidate: candidate,
    }
  }

  return { outcome: 'accepted', body: candidate, mismatches: [], refusedCandidate: null }
}
