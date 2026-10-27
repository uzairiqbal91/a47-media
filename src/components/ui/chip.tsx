'use client'

import * as React from 'react'

import { cn } from '@/lib/utils'

/**
 * The A47 chips (design system Phase 3, ENG-1714). One `<button>` with a `kind` and a `selected`
 * flag; the radio / tab semantics come from the call site (`useRadioGroup`, `role="tab"`).
 * Figma: A47 New Direction, 01 · Components.
 *
 *   kind="type"          Type chip 21:50: Home prompt, which studio the prompt goes to. On = rust
 *                        outline + accent wash. Moved unchanged from `home/hero-prompt.tsx`.
 *   kind="filter-stage"  Filter chip 21:64, Surface=Stage: single-select filters above a grid on the
 *                        charcoal stage (the Library's media types). On = solid rust. Moved unchanged
 *                        from `media-library/NewDirectionLibrary.tsx`.
 *   kind="filter-light"  Filter chip 21:64, Surface=Light: the same on a light page. Drawn in Figma;
 *                        no call site yet (Build note).
 *   kind="option"        Pill 21:30, Kind=Option: resolution / duration pills in the create panel.
 *                        Picked = rust outline + accent wash (one rule for every picked option).
 *                        Drawn in Figma; the create panels still use their own strings (Phase 6).
 *   kind="tab"           Pill 21:30, Kind=Tab: media tabs at the top of the create panel, type/tab
 *                        (uppercase). Drawn in Figma; no call site yet (Build note).
 *
 * `__tests__/chip.test.ts` checks the two moved kinds render the same classes their screens had.
 */
export type ChipKind = 'type' | 'filter-stage' | 'filter-light' | 'option' | 'tab'

const focusLight = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
const focusStage = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage'

const looks: Record<ChipKind, { base: string; on: string; off: string }> = {
  type: {
    base: `a47-press type-label-md flex h-10 items-center gap-2 rounded-pill border px-4 ${focusLight} focus-visible:ring-offset-muted`,
    on: 'border-primary bg-accent text-primary',
    off: 'border-input bg-card text-foreground hover-fine:bg-muted',
  },
  'filter-stage': {
    base: `a47-press type-label-md inline-flex h-9 items-center gap-2 rounded-pill border px-4 ${focusStage}`,
    on: 'border-primary-dark bg-primary-dark text-primary-foreground',
    off: 'border-stage-input text-stage-foreground hover-fine:bg-stage-control',
  },
  'filter-light': {
    base: `a47-press type-label-md inline-flex h-9 items-center gap-2 rounded-pill border px-4 ${focusLight} focus-visible:ring-offset-card`,
    on: 'border-primary-dark bg-primary-dark text-primary-foreground',
    off: 'border-input bg-card text-foreground hover-fine:bg-muted',
  },
  option: {
    base: `a47-press type-label-md inline-flex h-10 items-center gap-2 rounded-pill border px-4 ${focusLight} focus-visible:ring-offset-card`,
    on: 'border-primary bg-accent text-primary',
    off: 'border-input bg-card text-foreground hover-fine:bg-muted',
  },
  tab: {
    base: `a47-press type-tab inline-flex h-10 items-center gap-2 rounded-pill border px-5 ${focusLight} focus-visible:ring-offset-card`,
    on: 'border-primary bg-accent text-primary',
    off: 'border-input bg-card text-foreground hover-fine:bg-muted',
  },
}

/** The class string a Chip renders. Exported for the class-equivalence test. */
export function chipClassName({ kind, selected, className }: { kind: ChipKind; selected?: boolean; className?: string }) {
  const look = looks[kind]
  return cn(look.base, selected ? look.on : look.off, className)
}

export interface ChipProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  kind: ChipKind
  /** On / picked. The ARIA state (`aria-checked`, `aria-selected`) is the call site's. */
  selected?: boolean
}

export const Chip = React.forwardRef<HTMLButtonElement, ChipProps>(function Chip({ kind, selected = false, className, type = 'button', ...props }, ref) {
  return <button ref={ref} type={type} className={chipClassName({ kind, selected, className })} {...props} />
})
