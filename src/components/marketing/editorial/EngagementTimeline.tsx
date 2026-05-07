import { cn } from '@/lib/utils'

type Step = {
  label: string
  title: string
  body: string
}

type Props = {
  steps: ReadonlyArray<Step>
  className?: string
}

// §6.9 Four-step engagement timeline. Horizontal on desktop, vertical on mobile.
export function EngagementTimeline({ steps, className }: Props) {
  return (
    <ol
      className={cn(
        'grid grid-cols-1 gap-8 md:grid-cols-2 md:gap-10 lg:grid-cols-4',
        className,
      )}
    >
      {steps.map((step) => (
        <li key={step.label} className="flex flex-col gap-3 border-t-2 border-editorial-ink pt-5">
          <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-rust">
            {step.label}
          </p>
          <h3 className="font-editorial-serif text-xl leading-snug text-editorial-ink">
            {step.title}
          </h3>
          <p className="font-editorial-sans text-[15px] leading-relaxed text-editorial-ink/80">
            {step.body}
          </p>
        </li>
      ))}
    </ol>
  )
}
