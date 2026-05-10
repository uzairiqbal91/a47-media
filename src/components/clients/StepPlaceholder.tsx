'use client'

interface Props {
  stepId: string
  unit: string
}

/**
 * Temporary placeholder for the four pipeline step components.
 *
 * U10 fills in Sample, Interview, and Q&A. U11 fills in Master. This
 * placeholder renders a dashed box with the step name so U9 can land with a
 * working stepper without blocking on UI work that depends on backend APIs
 * U10/U11 will exercise.
 *
 * Keep this file around (don't inline it) so the import surface in
 * `PipelineStepper.tsx` stays stable as U10/U11 land — each subagent edits
 * `renderContent` to swap one placeholder slot at a time.
 */
export function StepPlaceholder({ stepId, unit }: Props) {
  return (
    <div className="border-2 border-dashed border-muted-foreground/30 rounded-xl p-8 m-4 text-center">
      <p className="text-sm text-muted-foreground font-sans">
        <strong className="font-display font-semibold text-foreground">
          {stepId.toUpperCase()}
        </strong>{' '}
        step content will be implemented in {unit}.
      </p>
    </div>
  )
}
