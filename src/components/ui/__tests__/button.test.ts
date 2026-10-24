import { describe, expect, it } from 'vitest'
import { cva } from 'class-variance-authority'
import { cn } from '@/lib/utils'
import { buttonClassName, buttonVariants, type ButtonKind } from '../button'

/**
 * Phase 3 folded `a47Button` / `a47IconButton` (creation/button-types.ts) into `<Button kind>`.
 * The old definitions are frozen below, copied from staging 9075439a9. Every button that used them
 * rendered `cn(buttonVariants({ variant, size, className: <old classes + extras> }))`; the new path
 * must produce the same set of classes, so nothing changes on screen.
 */
const focusLight = 'focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card'
const focusStage = 'focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage'

const a47Button = cva('a47-press gap-2 py-0 disabled:opacity-40 [&_svg]:size-[18px]', {
  variants: {
    type: {
      /** Main action: Create variation, Use template. action/primary → action/primary-hover. */
      primary: `type-label-md h-11 rounded-control bg-primary-dark px-4 text-primary-foreground hover:bg-primary-dark hover:text-primary-foreground hover-fine:bg-secondary ${focusLight}`,
      /** Home Create. */
      primaryPill: `type-label-md h-11 rounded-pill bg-primary-dark px-6 text-primary-foreground hover:bg-primary-dark hover:text-primary-foreground hover-fine:bg-secondary ${focusLight}`,
      /** Follow-ups in preview panels: neutral outline (critique 25 Sep: one rust button per panel).
       *  TBC: hover colour. surface/field is borrowed from "Option · hover" on the States board. */
      secondary: `type-label-md h-11 rounded-control border border-input bg-card px-4 text-foreground hover:bg-card hover:text-foreground hover-fine:bg-muted ${focusLight}`,
      /** Actions on the stage (quick actions). Hover = surface/stage-control ("Filter · hover" on the States board). */
      outline: `type-label-md h-10 rounded-control border border-stage-input bg-transparent px-4 text-stage-foreground hover:bg-transparent hover:text-stage-foreground hover-fine:bg-stage-control ${focusStage}`,
      /** Browse all templates. */
      outlinePill: `type-label-md h-12 rounded-pill border border-stage-input bg-transparent px-8 text-stage-foreground hover:bg-transparent hover:text-stage-foreground hover-fine:bg-stage-control ${focusStage}`,
      /** "View template →" style. TBC: hover (none drawn); underline is a guess, so it's left out. */
      link: `type-title-md h-6 rounded-control bg-transparent px-0 text-stage-accent hover:bg-transparent hover:text-stage-accent ${focusStage}`,
      /** Delete (text only). TBC: hover (none drawn). */
      destructive: `type-label-md h-10 rounded-control bg-transparent px-4 text-destructive hover:bg-transparent hover:text-destructive ${focusLight}`,
      /** Edit image. TBC: hover; surface/field as for secondary. */
      ghost: `type-label-md h-10 rounded-control bg-transparent px-3 text-foreground hover:bg-transparent hover:text-foreground hover-fine:bg-muted ${focusLight}`,
    },
  },
  defaultVariants: { type: 'primary' },
})


const a47IconButton = cva('a47-press-icon shrink-0 p-0 [&_svg]:size-5', {
  variants: {
    style: {
      /** 36, white circle (Attachment add / remove on the field). */
      light: `size-9 rounded-pill bg-card text-foreground hover:bg-card hover:text-foreground ${focusLight}`,
      /** 40, translucent circle on the stage (preview ← →). TBC: hover. */
      stage: `size-10 rounded-pill bg-stage-control text-stage-foreground hover:bg-stage-control hover:text-stage-foreground ${focusStage}`,
      /** 40, no fill (panel header: rename, favourite, close; sidebar collapse; settings). TBC: hover. */
      ghost: `size-10 rounded-control bg-transparent text-foreground hover:bg-transparent hover:text-foreground hover-fine:bg-muted ${focusLight}`,
      /** 40, no fill, on the stage. TBC: hover. */
      ghostStage: `size-10 rounded-control bg-transparent text-stage-foreground hover:bg-transparent hover:text-stage-foreground hover-fine:bg-stage-control ${focusStage}`,
    },
  },
  defaultVariants: { style: 'ghost' },
})

const classSet = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const before = (old: string, size?: 'icon', extra = '') =>
  cn(buttonVariants({ size, className: cn(old, extra) }))

const TEXT: Record<string, ButtonKind> = {
  primary: 'primary', primaryPill: 'primary-pill', secondary: 'secondary', outline: 'outline',
  outlinePill: 'outline-pill', link: 'link', destructive: 'destructive', ghost: 'ghost',
}
const ICON: Record<string, ButtonKind> = {
  light: 'icon-light', stage: 'icon-stage', ghost: 'icon-ghost', ghostStage: 'icon-ghost-stage',
}
// Extras the call sites pass today (staging 9075439a9).
const EXTRAS = ['', 'w-full', 'h-11 w-full', 'h-11 border-transparent', 'shrink-0', 'h-12 w-full justify-between px-6', 'w-full justify-start px-3', 'focus-visible:ring-offset-muted']

describe('Button kind = the old a47Button / a47IconButton classes', () => {
  for (const [oldType, kind] of Object.entries(TEXT)) {
    for (const extra of EXTRAS) {
      it(`text kind ${kind} + "${extra}"`, () => {
        const old = before(a47Button({ type: oldType as never }), undefined, extra)
        expect(classSet(buttonClassName({ kind, className: extra }))).toEqual(classSet(old))
      })
    }
  }
  for (const [oldStyle, kind] of Object.entries(ICON)) {
    for (const extra of ['', 'absolute left-3 top-1/2 -translate-y-1/2 lg:left-4', 'text-stage-accent hover:text-stage-accent']) {
      it(`icon kind ${kind} + "${extra}" (call sites pass size="icon")`, () => {
        const old = before(a47IconButton({ style: oldStyle as never }), 'icon', extra)
        expect(classSet(buttonClassName({ kind, size: 'icon', className: extra }))).toEqual(classSet(old))
        expect(classSet(buttonClassName({ kind, className: extra }))).toEqual(classSet(old))
      })
    }
  }
  it('leaves the shadcn variants alone when no kind is set', () => {
    expect(buttonClassName({ variant: 'outline', size: 'sm', className: 'w-full' })).toBe(
      cn(buttonVariants({ variant: 'outline', size: 'sm', className: 'w-full' })),
    )
  })
})
