'use client'

import { Button } from '@/components/ui/button'

interface ChangeStepDialogProps {
  stepTitle: string
  /** Names of downstream steps that will be cleared */
  downstreamStepTitles: string[]
  onConfirm: () => void
  onCancel: () => void
}

export function ChangeStepDialog({
  stepTitle,
  downstreamStepTitles,
  onConfirm,
  onCancel,
}: ChangeStepDialogProps) {
  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-card rounded-2xl shadow-2xl max-w-md w-full p-6">
        <div className="flex items-start gap-4 mb-4">
          <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
            <svg className="w-6 h-6 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          </div>
          <div className="flex-1">
            <h3 className="text-lg font-bold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-2">
              Change {stepTitle}?
            </h3>
            {downstreamStepTitles.length > 0 ? (
              <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] mb-3">
                Changing this step will clear your progress in:{' '}
                <span className="font-semibold text-foreground">
                  {downstreamStepTitles.join(', ')}
                </span>
                . You will need to regenerate those steps.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] mb-3">
                Are you sure you want to change your {stepTitle.toLowerCase()} selection?
              </p>
            )}
            <p className="text-sm font-semibold text-foreground font-['Montserrat',sans-serif]">
              Are you sure you want to continue?
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 justify-end">
          <Button variant="ghost" size="default" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="default" size="default" onClick={onConfirm}>
            Yes, Change
          </Button>
        </div>
      </div>
    </div>
  )
}
