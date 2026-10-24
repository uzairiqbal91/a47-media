import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/**
 * One Button for the whole app (design system Phase 3, DESIGN.md › Components).
 *
 * Two ways to style it while screens move to the A47 look:
 *
 *   <Button kind="primary">Create variation</Button>             A47 look. `kind` = the Figma "Type" /
 *   <Button kind="icon-ghost" aria-label="Close"><X /></Button>   "Style" property (A47 New Direction,
 *                                                                  01 · Components › Button 20:21,
 *                                                                  Icon button 20:72).
 *   <Button variant="outline" size="sm">Old look</Button>         the shadcn variants. Retired surface by
 *                                                                  surface in Phase 6; don't add new uses.
 *
 * When `kind` is set it decides colour, height, radius, type and hover. `variant` and `size` are then
 * only the shared base (focus ring, disabled pointer events, svg sizing) and are best left out.
 * `className` still merges last through `cn()` (tailwind-merge), for layout like `w-full`.
 *
 * The `kind` classes were `a47Button` / `a47IconButton` in `creation/button-types.ts` until Oct 2026.
 * They moved here unchanged, so every button that used them renders the same classes
 * (`__tests__/button.test.ts` checks this for every kind).
 */
const buttonVariants = cva(
  // Radius and colour resolve from the active surface theme.
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-sm text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline:
          "border border-input bg-transparent hover:bg-primary/10 hover:text-primary",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/90",
        ghost: "hover:bg-primary/10 hover:text-primary",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 px-3 text-xs",
        lg: "h-10 px-8",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

const focusLight = "focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
const focusStage = "focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage"

/** Shared by every text kind: press scale (`.a47-press` in globals.css), 40% disabled, 18px icons. */
const textKind = "a47-press gap-2 py-0 disabled:opacity-40 [&_svg]:size-[18px]"
/** Shared by every icon kind: press scale (`.a47-press-icon`), no padding, 20px icons. */
const iconKind = "a47-press-icon shrink-0 p-0 [&_svg]:size-5"

/**
 * The A47 button kinds. Each one restates its `hover:` colour at rest: that replaces the base's own
 * `hover:bg-primary/90` (tailwind-merge only dedupes the same modifier), so the only hover left is the
 * `hover-fine:` one (fine pointers only). "TBC: hover" = no hover is drawn in Figma yet.
 *
 * Exported on its own for things that look like a button but aren't one (auth links in `auth-look.ts`).
 */
const buttonKindVariants = cva("", {
  variants: {
    kind: {
      /** Main action: Create variation, Use template. action/primary → action/primary-hover. */
      primary: `${textKind} type-label-md h-11 rounded-control bg-primary-dark px-4 text-primary-foreground hover:bg-primary-dark hover:text-primary-foreground hover-fine:bg-secondary ${focusLight}`,
      /** Home Create. */
      "primary-pill": `${textKind} type-label-md h-11 rounded-pill bg-primary-dark px-6 text-primary-foreground hover:bg-primary-dark hover:text-primary-foreground hover-fine:bg-secondary ${focusLight}`,
      /** Follow-ups in preview panels: neutral outline (one rust button per panel). TBC: hover colour. */
      secondary: `${textKind} type-label-md h-11 rounded-control border border-input bg-card px-4 text-foreground hover:bg-card hover:text-foreground hover-fine:bg-muted ${focusLight}`,
      /** Actions on the stage (quick actions). Hover = surface/stage-control. */
      outline: `${textKind} type-label-md h-10 rounded-control border border-stage-input bg-transparent px-4 text-stage-foreground hover:bg-transparent hover:text-stage-foreground hover-fine:bg-stage-control ${focusStage}`,
      /** Browse all templates. */
      "outline-pill": `${textKind} type-label-md h-12 rounded-pill border border-stage-input bg-transparent px-8 text-stage-foreground hover:bg-transparent hover:text-stage-foreground hover-fine:bg-stage-control ${focusStage}`,
      /** "View template →" style, on the stage. TBC: hover. */
      link: `${textKind} type-title-md h-6 rounded-control bg-transparent px-0 text-stage-accent hover:bg-transparent hover:text-stage-accent ${focusStage}`,
      /** Delete (text only). TBC: hover. */
      destructive: `${textKind} type-label-md h-10 rounded-control bg-transparent px-4 text-destructive hover:bg-transparent hover:text-destructive ${focusLight}`,
      /** Edit image. TBC: hover; surface/field as for secondary. */
      ghost: `${textKind} type-label-md h-10 rounded-control bg-transparent px-3 text-foreground hover:bg-transparent hover:text-foreground hover-fine:bg-muted ${focusLight}`,
      /** 36, white circle (attachment add / remove on the field). */
      "icon-light": `${iconKind} size-9 rounded-pill bg-card text-foreground hover:bg-card hover:text-foreground ${focusLight}`,
      /** 40, translucent circle on the stage (preview ← →). TBC: hover. */
      "icon-stage": `${iconKind} size-10 rounded-pill bg-stage-control text-stage-foreground hover:bg-stage-control hover:text-stage-foreground ${focusStage}`,
      /** 40, no fill (panel header: rename, favourite, close; sidebar collapse; settings). TBC: hover. */
      "icon-ghost": `${iconKind} size-10 rounded-control bg-transparent text-foreground hover:bg-transparent hover:text-foreground hover-fine:bg-muted ${focusLight}`,
      /** 40, no fill, on the stage. TBC: hover. */
      "icon-ghost-stage": `${iconKind} size-10 rounded-control bg-transparent text-stage-foreground hover:bg-transparent hover:text-stage-foreground hover-fine:bg-stage-control ${focusStage}`,
    },
  },
})

export type ButtonKind = NonNullable<VariantProps<typeof buttonKindVariants>["kind"]>

const isIconKind = (kind: ButtonKind) => kind.startsWith("icon-")

/** The class string a Button renders. Exported for the class-equivalence test. */
function buttonClassName({
  variant,
  size,
  kind,
  className,
}: VariantProps<typeof buttonVariants> & { kind?: ButtonKind | null; className?: string }) {
  if (!kind) return cn(buttonVariants({ variant, size, className }))
  return cn(
    buttonVariants({ variant, size: size ?? (isIconKind(kind) ? "icon" : "default") }),
    buttonKindVariants({ kind }),
    className,
  )
}

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
  /** The A47 look (Figma "Type" / "Style"). Takes over from `variant` and `size`. */
  kind?: ButtonKind
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, kind, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={buttonClassName({ variant, size, kind, className })}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants, buttonKindVariants, buttonClassName }
