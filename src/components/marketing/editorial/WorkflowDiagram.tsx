import { ArrowRight } from 'lucide-react'
import { cn } from '@/lib/utils'

type Step = { name: string; verb?: string; muted?: boolean }

const STEPS: ReadonlyArray<Step> = [
  { name: 'Sources', muted: true },
  { name: 'Pulse', verb: 'monitors' },
  { name: 'Verify', verb: 'checks' },
  { name: 'Canvas', verb: 'writes' },
  { name: 'Editorial', verb: 'applies your DNA' },
  { name: 'Studio', verb: 'produces every format' },
  { name: 'Press', verb: 'distributes' },
  { name: 'Every channel', muted: true },
]

type Props = {
  caption?: string
  className?: string
}

// §6.8 Workflow diagram. Horizontal scroll on mobile, vertical not used —
// designer's call (§6.8 says vertical on mobile but a horizontal scroll
// preserves the "flow" reading; we stack on small screens for legibility).
export function WorkflowDiagram({ caption, className }: Props) {
  return (
    <figure className={cn('flex flex-col gap-8', className)}>
      {/* Desktop: horizontal flow */}
      <ol className="hidden flex-wrap items-center justify-center gap-3 lg:flex">
        {STEPS.map((step, idx) => (
          <li key={step.name} className="flex items-center gap-3">
            <div
              className={cn(
                'flex flex-col items-center gap-1 rounded-sm border px-4 py-3 text-center',
                step.muted
                  ? 'border-editorial-rule bg-transparent'
                  : 'border-editorial-ink bg-editorial-bg',
              )}
            >
              <span
                className={cn(
                  'font-editorial-serif text-base font-medium',
                  step.muted ? 'text-editorial-muted' : 'text-editorial-ink',
                )}
              >
                {step.name}
              </span>
              {step.verb && (
                <span className="font-editorial-sans text-[11px] uppercase tracking-[0.16em] text-editorial-muted">
                  {step.verb}
                </span>
              )}
            </div>
            {idx < STEPS.length - 1 && (
              <ArrowRight size={16} className="text-editorial-muted" aria-hidden />
            )}
          </li>
        ))}
      </ol>

      {/* Mobile / tablet: vertical flow */}
      <ol className="flex flex-col gap-3 lg:hidden">
        {STEPS.map((step, idx) => (
          <li key={step.name} className="flex items-center gap-4">
            <span
              className={cn(
                'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border font-editorial-sans text-xs font-medium tabular-nums',
                step.muted
                  ? 'border-editorial-rule text-editorial-muted'
                  : 'border-editorial-ink text-editorial-ink',
              )}
            >
              {idx + 1}
            </span>
            <div className="flex-1 border-l-2 border-editorial-rule pl-4">
              <p
                className={cn(
                  'font-editorial-serif text-lg',
                  step.muted ? 'text-editorial-muted' : 'text-editorial-ink',
                )}
              >
                {step.name}
              </p>
              {step.verb && (
                <p className="font-editorial-sans text-xs uppercase tracking-[0.16em] text-editorial-muted">
                  {step.verb}
                </p>
              )}
            </div>
          </li>
        ))}
      </ol>

      {caption && (
        <figcaption className="text-center font-editorial-serif text-base italic text-editorial-muted">
          {caption}
        </figcaption>
      )}
    </figure>
  )
}
