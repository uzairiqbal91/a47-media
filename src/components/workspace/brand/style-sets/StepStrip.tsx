import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

export const STYLE_SET_STEPS = ['Start', 'What we read', 'Customise', 'Save'] as const
export type StyleSetStep = 1 | 2 | 3 | 4

/** ENG-1544 — the four steps under the page title. The current one is underlined in ink. */
export function StepStrip({ current }: { current: StyleSetStep }) {
  return (
    <ol aria-label="Steps" className="flex flex-wrap items-center border-b border-border" data-testid="style-set-steps">
      {STYLE_SET_STEPS.map((label, index) => {
        const n = (index + 1) as StyleSetStep
        const done = n < current
        const active = n === current
        return (
          <li
            key={label}
            aria-current={active ? 'step' : undefined}
            className={cn(
              'mr-6 flex h-11 items-center gap-2.5 border-b-2 pr-5 font-sans text-sm font-medium',
              active ? 'border-foreground text-foreground' : 'border-transparent',
              done ? 'text-foreground' : active ? '' : 'text-muted-foreground',
            )}
          >
            <span
              className={cn(
                'inline-flex h-[22px] w-[22px] items-center justify-center rounded-full border text-xs font-semibold',
                active ? 'border-foreground bg-foreground text-background' : done ? 'border-primary text-primary' : 'border-border text-muted-foreground',
              )}
            >
              {done ? <Check className="h-3 w-3" aria-hidden="true" /> : n}
            </span>
            {label}
          </li>
        )
      })}
    </ol>
  )
}
