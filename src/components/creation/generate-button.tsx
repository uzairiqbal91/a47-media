'use client'

/**
 * A47 New Direction · Generate button (Figma 48:1537: State = Default / Disabled / Loading). Ticket 726.
 * Goes to: src/components/creation/generate-button.tsx
 * Replaces: the <Button> at the bottom of src/components/ai-images/ImagePromptBar.tsx (~line 564)
 *           and its twins in the video / audio prompt bars. Built on ui/button + ui/spinner.
 *
 * Full width, 48 high, padding x 24, radius/control, action/primary. Label left (title/lg), cost right (body/md).
 * States (README › States, Figma descriptions):
 *   default   hover → action/primary-hover (fine pointers), press .97.
 *   disabled  while the prompt is empty and nothing is attached: 40%, no hover, native `disabled`
 *             ("not focusable as a submit").
 *   loading   while the job is being SUBMITTED: spinner + "Generating…", cost stays. `aria-disabled`,
 *             not `disabled`, so keyboard focus stays on the button. Clicks are ignored.
 *             When the submit resolves, go back to default so people can queue another; the pending
 *             results show as Creation card › Generating (creation-card.tsx).
 * Reduced motion: the spinner stops turning (static ring); no press scale.
 *
 * Wire-up: `credits` is a finished string ("4 credits"). Today: count × imageCreditsPerImage(quality) (1, or 3 at high).
 * Later: model × settings from 693 / 697 pricing (TBC, Ken). Unit $ vs credits is open question 2.
 * ImagePromptBar's "Configuring…" / "Configure" (Auto model) states map to label / loadingLabel.
 */

import { forwardRef, type ButtonHTMLAttributes, type MouseEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { a47Button } from '@/components/creation/button-types'
import { cn } from '@/lib/utils'

export type GenerateState = 'default' | 'disabled' | 'loading'

export interface GenerateButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'disabled' | 'type'> {
  state: GenerateState
  /** "4 credits". Always shown, in every state (honest credits: cost before you generate). */
  credits: string
  label?: string
  loadingLabel?: string
  type?: 'button' | 'submit'
}

export const GenerateButton = forwardRef<HTMLButtonElement, GenerateButtonProps>(function GenerateButton(
  { state, credits, label = 'Generate', loadingLabel = 'Generating…', type = 'button', onClick, className, ...props },
  ref,
) {
  const loading = state === 'loading'

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (loading) {
      event.preventDefault()
      return
    }
    onClick?.(event)
  }

  return (
    <Button
      ref={ref}
      type={type}
      disabled={state === 'disabled'}
      aria-disabled={loading || undefined}
      aria-busy={loading || undefined}
      onClick={handleClick}
      className={cn(
        a47Button({ type: 'primary' }),
        'h-12 w-full justify-between px-6',
        'aria-disabled:hover-fine:bg-primary-dark aria-disabled:cursor-progress',
        className,
      )}
      {...props}
    >
      {loading ? (
        <span className="flex items-center gap-3">
          <Spinner className="size-[18px] motion-reduce:animate-none" />
          <span className="type-title-lg">{loadingLabel}</span>
        </span>
      ) : (
        <span className="type-title-lg">{label}</span>
      )}
      <span className="type-body-md">{credits}</span>
    </Button>
  )
})
