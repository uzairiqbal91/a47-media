'use client'

import * as React from 'react'
import { Search } from 'lucide-react'

import { cn } from '@/lib/utils'

/**
 * The A47 search field (design system Phase 3). Figma: A47 New Direction, 01 · Components › Search
 * field 21:122, property "Surface".
 *
 *   <SearchField kind="stage" label="Search video templates" …/>   Surface=Stage: pill outline in
 *                                                                  border/on-stage-control, 44 high, the
 *                                                                  18px icon inside the row. Template
 *                                                                  libraries on the charcoal stage.
 *   <SearchField kind="light" label="Search creations" …/>         Surface=Light: surface/field fill, 48
 *                                                                  high, the 20px icon absolute at left 16.
 *                                                                  The Library page.
 *
 * Each kind keeps the markup its screen had until Oct 2026 (`NewDirectionVideoStage`,
 * `NewDirectionLibrary`), moved here unchanged, so those screens render the same DOM and classes
 * (`__tests__/search-field.test.tsx` checks this). `label` is the accessible name (sr-only text +
 * aria-label); `className` goes on the wrapping <label>, `inputClassName` on the input.
 */
export type SearchFieldKind = 'stage' | 'light'

const looks = {
  stage: {
    label: 'flex h-11 w-full max-w-md items-center gap-2 rounded-pill border border-stage-input px-4 text-stage-muted focus-within:ring-2 focus-within:ring-stage-accent',
    icon: 'size-[18px] shrink-0',
    input: 'type-body-md min-w-0 flex-1 bg-transparent text-stage-foreground placeholder:text-stage-muted focus:outline-none',
  },
  light: {
    label: 'relative block min-w-0',
    icon: 'pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground',
    input:
      'type-body-md h-12 w-full rounded-control bg-muted pl-12 pr-4 text-foreground placeholder:text-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage',
  },
} as const satisfies Record<SearchFieldKind, { label: string; icon: string; input: string }>

/** The classes each kind renders. Exported for the equivalence test. */
export const searchFieldClasses = looks

export interface SearchFieldProps extends Omit<React.ComponentProps<'input'>, 'type' | 'className'> {
  kind: SearchFieldKind
  /** The accessible name. Rendered sr-only and as aria-label. */
  label: string
  /** Classes for the wrapping <label> (layout: width, flex basis). */
  className?: string
  /** Classes for the <input>. */
  inputClassName?: string
}

export const SearchField = React.forwardRef<HTMLInputElement, SearchFieldProps>(function SearchField(
  { kind, label, className, inputClassName, ...props },
  ref,
) {
  const look = looks[kind]
  // Join, don't `cn()`. The Library label is `basis-full` beside `flex-1`. tailwind-merge
  // drops `basis-full`, but that class comes later in the stylesheet, so below `sm` the
  // search stays on its own row. The old markup was a raw class attribute.
  return (
    <label className={[look.label, className].filter(Boolean).join(' ')}>
      <Search aria-hidden="true" className={look.icon} strokeWidth={1.75} />
      <span className="sr-only">{label}</span>
      <input ref={ref} aria-label={label} type="search" className={cn(look.input, inputClassName)} {...props} />
    </label>
  )
})
