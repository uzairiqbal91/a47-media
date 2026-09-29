'use client'

/**
 * ENG-892 — what a reviewer must know before deciding on a piece, above the piece itself:
 *
 *   - "Auto-approved": the morning plan stamped this piece; nobody reviewed it.
 *   - "Broke lesson: …": the output check found this piece still breaking a lesson from the client's
 *     own rejections, with the words that break it.
 *
 * A display over records the server wrote (`/api/content-feed/[id]/detail`). It runs no check and
 * says nothing when there is nothing to say — silence is never rendered as a pass.
 */
export interface LessonCheckDetail {
  status: string
  violations: Array<{ lesson: string; quote: string | null }>
  /** Active lessons the judge gave no answer for (absent on an older server). */
  uncheckedCount?: number
  describesCopy: boolean
  failureReason: string | null
}

export function ReviewChecksNotice({
  lessonCheck,
  approvedAutomatically,
}: {
  lessonCheck?: LessonCheckDetail | null
  approvedAutomatically?: boolean
}) {
  const broken = lessonCheck?.status === 'flagged' ? lessonCheck.violations : []
  const unchecked = lessonCheck?.status === 'unchecked'
  const repaired = lessonCheck?.status === 'repaired'
  const uncheckedCount = lessonCheck?.uncheckedCount ?? 0
  if (!approvedAutomatically && broken.length === 0 && !unchecked && !repaired && uncheckedCount === 0) return null

  return (
    <div
      data-testid="review-checks-notice"
      className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 space-y-2 font-sans text-sm text-foreground"
    >
      {approvedAutomatically && (
        <p data-testid="auto-approved-notice">
          <strong>Auto-approved</strong> by the morning plan. Nobody reviewed this piece — if it is
          wrong, reject it with a reason, and the reason teaches the next pieces.
        </p>
      )}
      {broken.map((violation, index) => (
        <div key={`${index}-${violation.lesson}`} className="space-y-0.5">
          <p>
            <strong>Broke lesson:</strong> &ldquo;{violation.lesson}&rdquo;
          </p>
          {violation.quote ? (
            <p className="text-muted-foreground">Where: &ldquo;{violation.quote}&rdquo;</p>
          ) : !lessonCheck?.describesCopy ? (
            <p className="text-muted-foreground">The copy was edited after this check; read it once more.</p>
          ) : null}
        </div>
      ))}
      {uncheckedCount > 0 ? (
        <p data-testid="lessons-unchecked-count">
          {uncheckedCount === 1
            ? '1 of this client\'s lessons could not be checked on this piece.'
            : `${uncheckedCount} of this client's lessons could not be checked on this piece.`}{' '}
          That is not a pass — read it through.
        </p>
      ) : unchecked ? (
        <p>This client&apos;s lessons could not be checked on this piece. That is not a pass — read it through.</p>
      ) : null}
      {repaired && broken.length === 0 && (
        <p className="text-muted-foreground">
          The copy was corrected against this client&apos;s lessons before it was saved.
        </p>
      )}
    </div>
  )
}
