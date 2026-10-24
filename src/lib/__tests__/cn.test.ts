import { describe, expect, it } from 'vitest'
import { cn } from '../utils'

/**
 * `cn` must know the project's custom Tailwind names, or the shadcn base wins by source order and
 * the A47 look never lands (ENG-1604 finding: fields and buttons at 4px instead of radius/control).
 */
describe('cn · custom radius names replace the base radius', () => {
  it.each([
    ['rounded-sm', 'rounded-control'],
    ['rounded-md', 'rounded-card'],
    ['rounded-full', 'rounded-pill'],
    ['rounded-lg', 'rounded-pill'],
  ])('%s then %s keeps only the last', (base, kind) => {
    expect(cn(base, kind)).toBe(kind)
  })

  it('a later base radius still replaces a custom one', () => {
    expect(cn('rounded-control', 'rounded-xl')).toBe('rounded-xl')
  })

  it('keeps corner-specific radii apart from the all-corners one', () => {
    expect(cn('rounded-control', 'rounded-t-none')).toBe('rounded-control rounded-t-none')
  })
})

describe('cn · type-* styles replace loose font utilities', () => {
  it('drops an earlier font-size, weight, leading and tracking', () => {
    expect(cn('text-sm font-medium leading-none tracking-tight', 'type-label-md')).toBe('type-label-md')
  })

  it('leaves a responsive font-size in place (different modifier), as tailwind-merge always has', () => {
    // `.theme-creator .type-*` still wins over `md:text-sm` in CSS by specificity; merge only dedupes
    // classes with the same modifiers.
    expect(cn('text-base md:text-sm', 'type-body-md')).toBe('md:text-sm type-body-md')
  })

  it('a later font-size replaces a type style', () => {
    expect(cn('type-body-md', 'text-xs')).toBe('text-xs')
  })

  it('leaves colour, layout and everything else alone', () => {
    expect(cn('text-foreground h-11 px-4', 'type-body-md')).toBe('text-foreground h-11 px-4 type-body-md')
  })

  it('two type styles: the last wins', () => {
    expect(cn('type-body-md', 'type-label-sm')).toBe('type-label-sm')
  })
})

describe('cn · unchanged behaviour', () => {
  it('still merges Tailwind’s own conflicts and passes unknown classes through', () => {
    expect(cn('p-2 p-4', 'a47-press', undefined, false && 'x', { hidden: true })).toBe('p-4 a47-press hidden')
  })
})
