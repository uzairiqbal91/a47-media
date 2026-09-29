'use client'

/**
 * A47 New Direction · Slider row (Figma 98:1159). Batch 2.
 * Goes to: src/components/creation/slider-row.tsx
 * Used by: Sound scene Length (AU07). The Video studio's Duration uses it next.
 *
 * One row on the white panel: label (label/md) · native range (accent/brand fill) · value (label/md).
 * A native <input type="range"> keeps keyboard, touch and screen readers for free; `aria-valuetext`
 * reads the unit ("30 seconds"), not just the number.
 */

import { useId } from 'react'
import { cn } from '@/lib/utils'

export interface SliderRowProps {
  label: string
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
  /** What the row shows on the right: "30 s". */
  valueLabel: string
  /** What a screen reader hears: "30 seconds". Defaults to `valueLabel`. */
  valueText?: string
  className?: string
}

export function SliderRow({ label, value, min, max, step = 1, onChange, valueLabel, valueText, className }: SliderRowProps) {
  const id = useId()
  return (
    <div className={cn('flex items-center gap-4', className)}>
      <label htmlFor={id} className="type-label-md w-16 shrink-0 text-foreground">
        {label}
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(value) ? value : min}
        aria-valuetext={valueText ?? valueLabel}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-11 min-w-0 flex-1 cursor-pointer accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
      />
      <span aria-hidden="true" className="type-label-md w-12 shrink-0 text-right tabular-nums text-foreground">
        {valueLabel}
      </span>
    </div>
  )
}
