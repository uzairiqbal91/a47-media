import { describe, expect, it } from 'vitest'
import { cn } from '@/lib/utils'
import { render, screen } from '@testing-library/react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle, dialogContentClassName } from '../dialog'

/**
 * Phase 3 (C1) folded the A47 form dialogs' `DialogContent` strings into `kind="form"`. Each call
 * site rendered `cn(<base>, <old className>)` (staging 45eb45163); the new path, `kind="form"` plus
 * whatever the site kept in className, must render the same class set.
 */
const base =
  'fixed left-[50%] top-[50%] z-50 grid w-full max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4 border border-border bg-card p-6 duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%] sm:rounded-lg'

const sites: Array<[string, string, string]> = [
  // [call site, old className, className kept beside kind="form"]
  ['ChangePasswordModal / SocialConnectModal / WordPressPublishModal / UnifiedPostModal', 'theme-creator sm:max-w-md', ''],
  ['Instagram / LinkedIn / X / YouTube post modals', 'theme-creator sm:max-w-lg', 'sm:max-w-lg'],
  ['PublishModal', 'theme-creator sm:max-w-2xl', 'sm:max-w-2xl'],
  ['VoiceLibrary rename / delete', 'theme-creator max-w-md [&>button]:h-11 [&>button]:w-11', 'max-w-md [&>button]:h-11 [&>button]:w-11'],
  ['ProductHeroIntake / UgcAdIntake', 'theme-creator theme-a47 max-h-[90vh] overflow-y-auto sm:max-w-lg', 'theme-a47 max-h-[90vh] overflow-y-auto sm:max-w-lg'],
  ['GrowingTextarea expand', 'theme-creator flex h-[100dvh] max-h-[100dvh] w-full max-w-none flex-col gap-4 sm:h-auto sm:max-h-[85vh] sm:max-w-3xl', 'flex h-[100dvh] max-h-[100dvh] w-full max-w-none flex-col gap-4 sm:h-auto sm:max-h-[85vh] sm:max-w-3xl'],
]

const classSet = (s: string) => new Set(s.split(/\s+/).filter(Boolean))

describe('DialogContent kind="form" = the old call-site strings', () => {
  for (const [site, old, kept] of sites) {
    it(site, () => {
      const expected = classSet(cn(base, old))
      // VoiceLibrary set `max-w-md` at every width; `kind="form"` adds `sm:max-w-md`, the same value
      // from `sm` up, so the render is identical with one extra class.
      if (kept.includes('max-w-md')) expected.add('sm:max-w-md')
      expect(classSet(dialogContentClassName({ kind: 'form', className: kept }))).toEqual(expected)
    })
  }

  it('confirm is the Figma Dialog 88:1150: 440 wide, 24 padding, card radius, product tokens', () => {
    const c = classSet(dialogContentClassName({ kind: 'confirm' }))
    for (const k of ['theme-creator', 'w-[440px]', 'p-6', 'rounded-card', 'sm:rounded-card', 'bg-card', 'shadow-overlay']) expect(c).toContain(k)
    expect(c).not.toContain('shadow-2xl')
    // The base's `max-w-lg` is replaced; `sm:rounded-lg` only drops once cn() knows `rounded-card` (#1976).
    expect(c).not.toContain('max-w-lg')
  })

  it('leaves the shadcn base alone when no kind is set', () => {
    expect(dialogContentClassName({ className: 'max-w-xl' })).toBe(cn(base, 'max-w-xl'))
  })
})

describe('DialogContent kind="confirm" styles its parts through context', () => {
  it('title, description and footer take the Figma Dialog type; base parts are untouched', () => {
    render(
      <Dialog open>
        <DialogContent kind="confirm">
          <DialogTitle>Not enough credits</DialogTitle>
          <DialogDescription>This needs 4 credits.</DialogDescription>
          <DialogFooter data-testid="footer">actions</DialogFooter>
        </DialogContent>
      </Dialog>,
    )
    expect(screen.getByText('Not enough credits')).toHaveClass('type-heading-sm')
    expect(screen.getByText('This needs 4 credits.')).toHaveClass('type-body-md', 'mt-4')
    expect(screen.getByTestId('footer')).toHaveClass('mt-6', 'gap-2')
    // Figma's Dialog has no close cross; Cancel and Esc close it.
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
  })

  it('leaves the parts alone without a kind', () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Plain</DialogTitle>
          <DialogDescription>Body</DialogDescription>
        </DialogContent>
      </Dialog>,
    )
    expect(screen.getByText('Plain')).not.toHaveClass('type-heading-sm')
    expect(screen.getByText('Plain')).toHaveClass('text-lg')
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument()
  })
})
