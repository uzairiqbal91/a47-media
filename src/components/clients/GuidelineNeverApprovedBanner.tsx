import { AlertTriangle } from 'lucide-react'

/**
 * ENG-316 (R2) — the operator-facing notice for a client whose editorial guideline was drafted but
 * never approved.
 *
 * ONE component for both surfaces (Mission Control onboarding and the live workspace view) so the
 * two cannot drift into saying different things about the same state.
 *
 * The wording has to stay true in the case that is easiest to get wrong: a guideline that WAS
 * approved once and has since been re-drafted. The agent reads only the version that is both
 * current and approved, so a re-drafted guideline reaches the writer as nothing at all — not as
 * the older approved copy. "The current draft is not approved, so the agent runs without it" is
 * therefore exact in both the never-approved and the re-drafted case.
 */
export const GUIDELINE_NEVER_APPROVED_TITLE = 'Editorial guideline not approved'

export const GUIDELINE_NEVER_APPROVED_BODY =
  'The current guideline draft is not approved, so the agent runs without it — this client’s rules never reach the writer. Approve the draft to put them in front of it.'

export function GuidelineNeverApprovedBanner({ className }: { className?: string }) {
  return (
    <div
      role="status"
      className={`flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 ${className ?? ''}`}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
      <div className="space-y-0.5">
        <p className="font-sans text-sm font-semibold text-amber-900">{GUIDELINE_NEVER_APPROVED_TITLE}</p>
        <p className="font-sans text-sm text-amber-800">{GUIDELINE_NEVER_APPROVED_BODY}</p>
      </div>
    </div>
  )
}
