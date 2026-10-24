import { describe, expect, it } from 'vitest'
import { cn } from '@/lib/utils'
import { fieldKindVariants, inputClassName } from '../input'
import { TEXTAREA_BASE_CLASS, textareaClassName } from '../textarea'

/**
 * Phase 3 folded the A47 field looks into `<Input kind>` / `<Textarea kind>`. The old strings are
 * frozen below, copied from staging 9a9b8fe24: `field` from `auth/auth-look.ts` and `fieldClass`
 * from the Music and Voiceover studios. Every field that used them rendered
 * `cn(<base>, <old string>, <extras>)`; the new path must render the same classes, plus only the
 * error-state classes (`aria-[invalid=true]:…`) that no call site had before.
 */
const oldField = 'type-body-md h-11 rounded-control border-input bg-card px-4 placeholder:text-placeholder focus-visible:ring-ring'
const oldFilled = 'type-body-md rounded-control border-0 bg-muted placeholder:text-placeholder'

const inputBase =
  'flex h-9 min-h-[44px] w-full rounded-sm border border-input bg-transparent px-3 py-1 text-base transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-sm'

const classSet = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const isErrorState = (c: string) => c.startsWith('aria-[invalid=true]:')

function expectSameButErrorState(actual: string, expected: string) {
  const a = classSet(actual)
  const e = classSet(expected)
  for (const c of e) expect(a, `missing ${c}`).toContain(c)
  for (const c of a) if (!e.has(c)) expect(isErrorState(c), `unexpected ${c}`).toBe(true)
}

describe('Input kind = the old A47 field strings', () => {
  for (const extra of ['', 'pr-12', 'w-full', 'h-11 rounded-lg pr-11']) {
    it(`field + "${extra}" renders what auth-look's field string rendered`, () => {
      expectSameButErrorState(inputClassName({ kind: 'field', className: extra }), cn(inputBase, oldField, extra))
    })
    it(`filled + "${extra}" renders what the studios' fieldClass rendered`, () => {
      expectSameButErrorState(inputClassName({ kind: 'filled', className: extra }), cn(inputBase, oldFilled, extra))
    })
  }

  it('leaves the shadcn base alone when no kind is set', () => {
    expect(inputClassName({ className: 'h-11' })).toBe(cn(inputBase, 'h-11'))
  })

  it('exports the field kind for the auth pages, as auth-look composes it', () => {
    expectSameButErrorState(cn(inputBase, fieldKindVariants({ kind: 'field' }), 'pr-12'), cn(inputBase, oldField, 'pr-12'))
  })
})

describe('Textarea kind = the old A47 field strings', () => {
  for (const extra of ['', 'min-h-40', 'resize-y']) {
    it(`filled + "${extra}", fixed height`, () => {
      expectSameButErrorState(textareaClassName({ kind: 'filled', className: extra }), cn(TEXTAREA_BASE_CLASS, oldFilled, extra))
    })
    it(`filled + "${extra}", growing (maxRows) keeps the min-h-0 floor cancel`, () => {
      expectSameButErrorState(
        textareaClassName({ kind: 'filled', growing: true, className: extra }),
        cn(TEXTAREA_BASE_CLASS, 'min-h-0', oldFilled, extra),
      )
    })
  }

  it('leaves the base alone when no kind is set', () => {
    expect(textareaClassName({ className: 'rounded-xl' })).toBe(cn(TEXTAREA_BASE_CLASS, 'rounded-xl'))
    expect(textareaClassName({ growing: true })).toBe(cn(TEXTAREA_BASE_CLASS, 'min-h-0'))
  })
})
