import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { cn } from '@/lib/utils'
import { Sheet, SheetContent, SheetDescription, SheetTitle, sheetContentClassName } from '../sheet'

/**
 * Phase 3 (ENG-1714, Dialog step two) moved the product bottom sheet's string from
 * `dashboard/BottomSheet` into `ui/sheet` › kind="bottom" (staging f40ceb57e). The render must stay the
 * same class set; `panel` is the Figma Purchase sheet 88:1171.
 */
const base =
  'fixed z-50 gap-4 bg-background p-6 transition ease-in-out data-[state=closed]:duration-300 data-[state=open]:duration-500 data-[state=open]:animate-in data-[state=closed]:animate-out'
const sides = {
  bottom: 'inset-x-0 bottom-0 border-t data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom',
  right: 'inset-y-0 right-0 h-full w-3/4 border-l data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-sm',
}
const bottomSheetOld =
  'theme-creator flex max-h-[85vh] flex-col gap-0 rounded-t-3xl border-t-0 bg-card p-0 shadow-[0_-12px_40px_rgba(20,20,20,0.12)] mobile-sheet-cap [&>button]:right-4 [&>button]:top-4 [&>button]:rounded-xl [&>button]:bg-muted [&>button]:opacity-100 sm:mx-auto sm:max-w-md'

const classSet = (s: string) => new Set(s.split(/\s+/).filter(Boolean))

describe('SheetContent kinds', () => {
  it('bottom = the string dashboard/BottomSheet passed until Oct 2026', () => {
    for (const kept of ['', 'max-h-[70vh]']) {
      expect(classSet(sheetContentClassName({ side: 'bottom', kind: 'bottom', className: kept }))).toEqual(
        classSet(cn(base, sides.bottom, bottomSheetOld, kept)),
      )
    }
  })

  it('panel is the Figma Purchase sheet 88:1171: 440 wide, 24 padding, card surface, no outline, overlay shadow', () => {
    const c = classSet(sheetContentClassName({ kind: 'panel' }))
    for (const k of ['theme-creator', 'sm:w-[440px]', 'sm:max-w-[440px]', 'w-full', 'p-6', 'gap-6', 'bg-card', 'border-0', 'shadow-overlay']) expect(c).toContain(k)
    for (const k of ['border-l', 'w-3/4', 'sm:max-w-sm', 'bg-background', 'gap-4']) expect(c).not.toContain(k)
  })

  it('leaves the shadcn base alone when no kind is set', () => {
    expect(sheetContentClassName({ side: 'right', className: 'sm:max-w-lg' })).toBe(cn(base, sides.right, 'sm:max-w-lg'))
  })
})

describe('SheetContent kind="panel" styles its parts through context', () => {
  it('title = heading/sm, description = body/sm muted, close = 40 at 24 / 24', () => {
    render(
      <Sheet open>
        <SheetContent kind="panel">
          <SheetTitle>Review purchase</SheetTitle>
          <SheetDescription>One-time purchase, no subscription.</SheetDescription>
        </SheetContent>
      </Sheet>,
    )
    expect(screen.getByText('Review purchase')).toHaveClass('type-heading-sm')
    expect(screen.getByText('One-time purchase, no subscription.')).toHaveClass('type-body-sm', 'text-muted-foreground')
    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('h-10', 'w-10', 'right-6', 'top-6', 'rounded-control')
  })

  it('base parts are untouched without a kind', () => {
    render(
      <Sheet open>
        <SheetContent>
          <SheetTitle>Activity</SheetTitle>
          <SheetDescription>Recent activity.</SheetDescription>
        </SheetContent>
      </Sheet>,
    )
    expect(screen.getByText('Activity')).toHaveClass('text-lg', 'font-semibold')
    expect(screen.getByText('Activity')).not.toHaveClass('type-heading-sm')
    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('h-11', 'w-11', 'right-2', 'top-2')
  })
})
