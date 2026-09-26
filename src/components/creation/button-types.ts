/**
 * A47 New Direction · Button and Icon button types (Figma 20:71, 20:87) as classes for the
 * EXISTING <Button> in src/components/ui/button.tsx. Not a second Button.
 * Goes to: src/components/creation/button-types.ts
 *   (not src/components/studio/: that folder is Mission Control's staff Studio, ENG-721)
 *
 * Use:
 *   <Button className={a47Button({ type: 'primary' })}>Create variation</Button>
 *   <Button size="icon" aria-label="Next" className={a47IconButton({ style: 'stage' })}><ChevronRight /></Button>
 *
 * <Button> merges `className` last through `cn()` (tailwind-merge), so these override its variant's
 * colour, radius, height, disabled opacity and svg size. Each type restates the `hover:` colour at rest:
 * that replaces the variant's own `hover:bg-primary/90` (tailwind-merge only dedupes the same modifier),
 * so the only hover left is our `hover-fine:` one (fine pointers only, README › States).
 *
 * Later: once the A47 look is the only look, fold these into `buttonVariants` as real variants
 * (Figma's own note: "Code: <Button variant=…>").
 */

import { cva, type VariantProps } from 'class-variance-authority'

const focusLight = 'focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card'
const focusStage = 'focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage'

export const a47Button = cva('a47-press gap-2 py-0 disabled:opacity-40 [&_svg]:size-[18px]', {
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
      /** Edit image / Split into layers. TBC: hover; surface/field as for secondary. */
      ghost: `type-label-md h-10 rounded-control bg-transparent px-3 text-foreground hover:bg-transparent hover:text-foreground hover-fine:bg-muted ${focusLight}`,
    },
  },
  defaultVariants: { type: 'primary' },
})

export type A47ButtonType = NonNullable<VariantProps<typeof a47Button>['type']>

export const a47IconButton = cva('a47-press-icon shrink-0 p-0 [&_svg]:size-5', {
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

export type A47IconButtonStyle = NonNullable<VariantProps<typeof a47IconButton>['style']>
