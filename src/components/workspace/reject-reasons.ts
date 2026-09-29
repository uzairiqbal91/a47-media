/**
 * The reasons a piece gets rejected (ENG-439 U11, R18).
 *
 * These exact words are what `recordRejectionLearning` reads: it runs `distillRejectionToLessons` on
 * the stored `rejection_reason` and the workspace starts following the lessons at once. So this list is not
 * UI garnish — it is the vocabulary the agent learns in. The six were chosen by the product owner
 * over a blunter four, because "too long" and "weak sources" are distinct, common problems that
 * would otherwise collapse into "something else" and teach the agent nothing.
 */
export interface RejectReason {
  id: string
  /** Sent verbatim as (or as the head of) `rejection_reason`. */
  label: string
  /**
   * This reason carries no meaning on its own, so it cannot be submitted alone.
   *
   * "Something else" as a stored reason tells the distiller nothing, and a rejection that teaches
   * nothing is indistinguishable afterwards from one that was never given. Removing the escape
   * instead would be worse: with no fitting option people pick the nearest wrong one, which teaches
   * the agent something FALSE rather than nothing.
   */
  requiresDetail?: boolean
}

export const REJECT_REASONS: readonly RejectReason[] = [
  { id: 'wrong_angle', label: 'Wrong angle' },
  { id: 'too_long', label: 'Too long' },
  { id: 'off_brand_voice', label: 'Off-brand voice' },
  { id: 'facts_look_wrong', label: 'Facts look wrong' },
  { id: 'weak_sources', label: 'Weak sources' },
  { id: 'something_else', label: 'Something else', requiresDetail: true },
]

export function findRejectReason(id: string | null): RejectReason | null {
  return REJECT_REASONS.find((r) => r.id === id) ?? null
}

/**
 * The string that reaches the endpoint, and therefore the learning step.
 *
 * Free text APPENDS to the chosen preset rather than replacing it, so a distinct objection still
 * reaches the distiller alongside the category. The one exception is a reason that requires detail:
 * its own label adds nothing, so the operator's words stand alone.
 */
export function composeRejectionReason(reasonId: string | null, detail: string): string {
  const preset = findRejectReason(reasonId)
  const extra = detail.trim()

  if (!preset) return extra
  if (preset.requiresDetail) return extra
  return extra ? `${preset.label} — ${extra}` : preset.label
}

/** Whether the sheet may be submitted at all. Mirrors the endpoint's own non-empty check. */
export function canSubmitRejection(reasonId: string | null, detail: string): boolean {
  return composeRejectionReason(reasonId, detail).trim().length > 0
}
