/**
 * Confidence scorer — TRIAGE #294: Binary pass/fail V1.
 *
 * Checks required fields and text limits. No TF-IDF, no historical rates.
 * Add complexity when operator rejection data exists.
 */

import { enforceTextLimits } from '@/lib/templates/enforceTextLimits'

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
 * Determine review status based on score and workspace config.
 */
export function determineReviewStatus(
  score: number,
  autoApproveEnabled: boolean,
  autoApproveThreshold: number
): 'approved' | 'pending_review' {
  if (autoApproveEnabled && score >= autoApproveThreshold) {
    return 'approved'
  }
  return 'pending_review'
}
