import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { cn } from '@/lib/utils'
import { SearchField } from '../search-field'

/**
 * Phase 3 moved the two hand-built search fields into `<SearchField kind>`. The old markup's classes
 * are frozen below (staging 45eb45163): the Video templates search (`NewDirectionVideoStage`) and the
 * Library search (`NewDirectionLibrary`). The component must render the same label, icon and input
 * classes, with the same accessible name.
 */
const old = {
  stage: {
    label: 'flex h-11 w-full max-w-md items-center gap-2 rounded-pill border border-stage-input px-4 text-stage-muted focus-within:ring-2 focus-within:ring-stage-accent',
    icon: 'size-[18px] shrink-0',
    input: 'type-body-md min-w-0 flex-1 bg-transparent text-stage-foreground placeholder:text-stage-muted focus:outline-none',
  },
  light: {
    label: 'relative block min-w-0 basis-full max-w-[720px] flex-1 sm:basis-0',
    icon: 'pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground',
    input:
      'type-body-md h-12 w-full rounded-control bg-muted pl-12 pr-4 text-foreground placeholder:text-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage',
  },
}
const classSet = (s: string | null) => new Set((s ?? '').split(/\s+/).filter(Boolean))

describe('SearchField renders the old markup, class for class', () => {
  it('stage = the Video templates search', () => {
    render(<SearchField kind="stage" label="Search video templates" placeholder="Search video templates" />)
    const input = screen.getByRole('searchbox', { name: 'Search video templates' })
    const label = input.closest('label')!
    expect(classSet(label.className)).toEqual(classSet(old.stage.label))
    expect(classSet(label.querySelector('svg')!.getAttribute('class'))).toEqual(classSet(cn('lucide lucide-search', old.stage.icon)))
    expect(classSet(input.className)).toEqual(classSet(old.stage.input))
    expect(input).toHaveAttribute('type', 'search')
  })

  it('light = the Library search (layout classes come from the call site)', () => {
    render(<SearchField kind="light" label="Search creations" className="basis-full max-w-[720px] flex-1 sm:basis-0" placeholder="Search your creations" />)
    const input = screen.getByRole('searchbox', { name: 'Search creations' })
    const label = input.closest('label')!
    // Keep `basis-full` beside `flex-1`. The stylesheet applies `basis-full` later, so the
    // search is full width below `sm`. `cn()` would drop `basis-full` and put it on one row.
    expect(classSet(label.className)).toEqual(classSet(old.light.label))
    expect(classSet(label.querySelector('svg')!.getAttribute('class'))).toEqual(classSet(cn('lucide lucide-search', old.light.icon)))
    expect(classSet(input.className)).toEqual(classSet(old.light.input))
  })

  it('passes value, onChange and extra input classes through', () => {
    render(<SearchField kind="light" label="Find" value="café" onChange={() => {}} inputClassName="pr-12" />)
    const input = screen.getByRole('searchbox', { name: 'Find' })
    expect(input).toHaveValue('café')
    expect(input).toHaveClass('pr-12', 'pl-12')
  })
})
