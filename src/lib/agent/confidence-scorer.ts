/**
 * Confidence scorer — TRIAGE #294: Binary pass/fail V1.
 *
 * Checks required fields and text limits. No TF-IDF, no historical rates.
 * Add complexity when operator rejection data exists.
 */

export type ConfidenceResult = 'pass' | 'fail'

interface ScoringInput {
  content: Record<string, unknown>
  formatSpecName?: string
  carouselCopy?: Record<string, unknown> | null
}

/**
 * Score content output as pass/fail.
 * Returns numeric score (100 for pass, 50 for fail) for display purposes.
 */
export function scoreContent(input: ScoringInput): {
  result: ConfidenceResult
  score: number
  reasons: string[]
} {
  const reasons: string[] = []
  const { content, carouselCopy } = input

  // Check 1: Content object is non-empty
  if (!content || Object.keys(content).length === 0) {
    reasons.push('Content is empty')
  }

  // Check 2: Required text fields are non-empty
  const textFields = ['title', 'caption', 'headline', 'body', 'script']
  let hasAnyTextField = false

  for (const field of textFields) {
    const value = content[field]
    if (typeof value === 'string' && value.trim().length > 0) {
      hasAnyTextField = true
    }
  }

  // Also check nested content structures (carousel slides, etc.)
  if (carouselCopy && typeof carouselCopy === 'object') {
    hasAnyTextField = true
  }

  if (!hasAnyTextField && !carouselCopy) {
    reasons.push('No text content found')
  }

  // Check 3: Text doesn't appear truncated (common JSON truncation signal)
  const contentStr = JSON.stringify(content)
  if (contentStr.endsWith('..."') || contentStr.endsWith('..."}')) {
    reasons.push('Content appears truncated')
  }

  const result: ConfidenceResult = reasons.length === 0 ? 'pass' : 'fail'
  const score = result === 'pass' ? 92 : 45

  return { result, score, reasons }
}

/**
 * `determineReviewStatus` was here, and it is DELETED (ENG-267). Do not reintroduce it.
 *
 * It read `agent_config.autoApproveEnabled` / `autoApproveThreshold` and returned `'approved'` when
 * a score cleared the threshold. Three facts made that a gate bypass rather than a queue state:
 *
 *   1. `blockedByApprovalGate` (`src/lib/social/verify-ownership.ts`) clears on
 *      `review_status === 'approved'`. So this function's return value satisfied the approval gate
 *      on all six publish surfaces. The gate was not defeated by a hole in the gate — it was
 *      defeated upstream, by a writer handing it the value it checks for.
 *   2. `scoreContent` below is a field-presence check, not a quality score: 92 on pass, 45 on fail,
 *      nothing in between. Against the default threshold of 90 the operator's slider was
 *      decorative — any value ≤ 92 admitted everything non-empty, any value > 92 admitted nothing.
 *   3. Product direction, confirmed 2026-08-08: a human always approves. There is no unattended
 *      approver, so there is nothing for a threshold to mean.
 *
 * Deleted rather than disabled, and NOT replaced with a better scorer: a better scorer is still an
 * unattended approver. The defect was that the branch existed, not that it scored badly.
 *
 * Measured before removal — the blast radius was nil, which is why this is a deletion and not an
 * incident: 0 of 9 live workspaces had `autoApproveEnabled` true (1 carried the key at all), and
 * all 47 approved-or-published outputs carry a `reviewed_by`. The path never fired in production.
 */
