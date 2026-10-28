'use client'

import { cn } from '@/lib/utils'
import { RatioIcon } from './RatioIcon'
import { PlainButton } from '@/components/ui/plain-button'

/** A single model option's config slice from AI_VIDEO_MODELS[id].options. */
export interface VideoOptionConfig {
  type: string
  choices?: readonly string[]
  labels?: readonly string[]
  default: unknown
  min?: number
  max?: number
  step?: number
  help?: string
}

/** Aspect ratio selector — icon-grid (Seedance) or pill-group (Wan T2V). */
export function RatioSelector({ option, value, onChange }: {
  option: VideoOptionConfig
  value: string
  onChange: (v: string) => void
}) {
  const labels = option.labels ?? null
  return (
    <div>
      <label className="text-xs text-muted-foreground mb-2 block">Aspect ratio</label>
      <div className="flex flex-wrap gap-1.5">
        {(option.choices ?? []).map((choice, i) => (
          <PlainButton key={choice} type="button" aria-pressed={value === choice} onClick={() => onChange(choice)}
            className={cn(
              'flex min-w-[40px] flex-col items-center gap-0.5 rounded-xl border px-2.5 py-2 type-micro transition-colors lg:rounded-lg',
              value === choice
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-border bg-background text-muted-foreground hover:border-primary/50'
            )}>
            {option.type === 'icon-grid' && (
              <RatioIcon ratio={choice} className="h-4 w-4" />
            )}
            <span>{labels ? labels[i] : choice}</span>
          </PlainButton>
        ))}
      </div>
    </div>
  )
}

/** Resolution pill group. */
export function ResolutionPills({ option, value, onChange }: {
  option: VideoOptionConfig
  value: string
  onChange: (v: string) => void
}) {
  return (
    <div>
      <label className="text-xs text-muted-foreground mb-2 block">Resolution</label>
      <div className="flex gap-1.5">
        {(option.choices ?? []).map(choice => (
          <PlainButton key={choice} type="button" aria-pressed={value === choice} onClick={() => onChange(choice)}
            className={cn(
              'rounded-xl border px-2.5 py-1 text-xs font-medium transition-colors lg:rounded-md',
              value === choice
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-border bg-background text-muted-foreground hover:border-primary/50'
            )}>
            {choice}
          </PlainButton>
        ))}
      </div>
    </div>
  )
}

/** Quantity pill group (min..max derived from the option config). */
export function QuantityPills({ option, value, onChange }: {
  option: VideoOptionConfig
  value: number
  onChange: (v: number) => void
}) {
  const min = option.min ?? 1
  const max = option.max ?? 4
  return (
    <div>
      <label className="text-xs text-muted-foreground mb-2 block">Quantity</label>
      <div className="flex gap-1.5">
        {Array.from({ length: max - min + 1 }, (_, i) => i + min).map(n => (
          <PlainButton key={n} type="button" aria-pressed={value === n} onClick={() => onChange(n)}
            className={cn(
              'rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors lg:rounded-md',
              value === n
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-border bg-background text-muted-foreground hover:border-primary/50'
            )}>
            {n}
          </PlainButton>
        ))}
      </div>
    </div>
  )
}
