import { describe, expect, it } from 'vitest'
import { cn } from '@/lib/utils'
import { chipClassName } from '../chip'
import { tooltipContentClassName } from '../tooltip'

/**
 * Phase 3 (ENG-1714) moved two chip strings into `<Chip kind>` and the product switcher's tooltip
 * classes into `<TooltipContent kind="product">`. The old strings are frozen below (staging
 * f40ceb57e); the new path must render the same class set for on and off.
 */
const classSet = (s: string) => new Set(s.split(/\s+/).filter(Boolean))

describe('Chip kind = the old chip strings', () => {
  const heroOld = (on: boolean) =>
    cn(
      'a47-press type-label-md flex h-10 items-center gap-2 rounded-pill border px-4',
      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-muted',
      on ? 'border-primary bg-accent text-primary' : 'border-input bg-card text-foreground hover-fine:bg-muted',
    )
  const stageFocus =
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage'
  const libraryOld = (on: boolean) =>
    cn(
      'a47-press type-label-md inline-flex h-9 items-center gap-2 rounded-pill border px-4',
      on ? 'border-primary-dark bg-primary-dark text-primary-foreground' : 'border-stage-input text-stage-foreground hover-fine:bg-stage-control',
      stageFocus,
    )

  for (const on of [true, false]) {
    it(`type, ${on ? 'on' : 'off'} = the Home prompt chip`, () => {
      expect(classSet(chipClassName({ kind: 'type', selected: on }))).toEqual(classSet(heroOld(on)))
    })
    it(`filter-stage, ${on ? 'on' : 'off'} = the Library media-type chip`, () => {
      expect(classSet(chipClassName({ kind: 'filter-stage', selected: on }))).toEqual(classSet(libraryOld(on)))
    })
  }

  it('the Figma-only kinds share the picked rule (rust outline + accent wash) or the solid rust filter', () => {
    expect(classSet(chipClassName({ kind: 'option', selected: true }))).toContain('bg-accent')
    expect(classSet(chipClassName({ kind: 'tab', selected: true }))).toContain('type-tab')
    expect(classSet(chipClassName({ kind: 'filter-light', selected: true }))).toContain('bg-primary-dark')
    expect(classSet(chipClassName({ kind: 'filter-light', selected: false }))).toContain('bg-card')
  })

  it('extra classes merge last', () => {
    expect(chipClassName({ kind: 'type', className: 'ml-2' })).toContain('ml-2')
  })
})

describe('TooltipContent kind="product" = the product switcher’s classes', () => {
  const base =
    'z-50 overflow-hidden rounded-sm bg-editorial-ink text-white px-3 py-1.5 text-sm animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2'
  it('product', () => {
    expect(classSet(tooltipContentClassName({ kind: 'product' }))).toEqual(classSet(cn(base, 'theme-creator theme-a47')))
  })
  it('no kind = the base', () => {
    expect(tooltipContentClassName({ className: 'max-w-56 text-xs' })).toBe(cn(base, 'max-w-56 text-xs'))
  })
})
