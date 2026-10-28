'use client'

/**
 * A47 New Direction · Segmented (Figma 98:1177: Selected = First / Second). Batch 2.
 * Goes to: src/components/creation/segmented.tsx
 * Replaces: the Audio mode dropdown (src/components/audio-studio/AudioModeSwitcher.tsx) in the new look.
 *   Also the Static | Move camera switch in the Video studio (next PR).
 *
 * Full width on the white panel, 1 px border/default, padding 2. Options share the width, 40 high.
 *   picked   accent/wash + 1 px accent/brand + accent/brand text (same picked look as Pill / Option).
 *   unpicked text/muted, no border; hover surface/field (fine pointers).
 * A radiogroup (use-radio-group.ts): one tab stop, arrows move, Space / Enter picks.
 * Drawn with two options; three work the same (Sound scene | Voiceover | Music when Music is on).
 */

import { useRadioGroup } from '@/hooks/use-radio-group'
import { cn } from '@/lib/utils'
import { PlainButton } from '@/components/ui/plain-button'

export interface SegmentedOption<T extends string> {
  value: T
  label: string
}

export interface SegmentedProps<T extends string> {
  /** The group's accessible name, e.g. "Audio mode". */
  label: string
  options: readonly SegmentedOption<T>[]
  value: T
  onChange: (value: T) => void
  className?: string
}

export function Segmented<T extends string>({ label, options, value, onChange, className }: SegmentedProps<T>) {
  const { getRadioProps } = useRadioGroup({ options: options.map((option) => option.value), value, onChange })
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex w-full gap-0.5 rounded-control border border-border bg-card p-0.5', className)}>
      {options.map((option) => {
        const picked = option.value === value
        return (
          <PlainButton
            key={option.value}
            {...getRadioProps(option.value)}
            className={cn(
              'a47-press type-label-md flex h-10 min-w-0 flex-1 items-center justify-center truncate rounded-control border px-3',
              picked ? 'border-primary bg-accent text-primary' : 'border-transparent text-muted-foreground hover-fine:bg-muted',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card',
            )}
          >
            {option.label}
          </PlainButton>
        )
      })}
    </div>
  )
}
