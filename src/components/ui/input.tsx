import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/**
 * One Input for the whole app (design system Phase 3, DESIGN.md › Components).
 *
 *   <Input kind="field" />     A47 "Text field" (A47 New Direction, 01 · Components › Text field 87:1012):
 *                              forms on light pages (auth, settings). Outlined, 44 high, type/body-md.
 *   <Input kind="filled" />    A47 "Prompt box" field (Create panel controls 21:136 › Prompt box 21:166):
 *                              studio briefs and prompts. surface/field fill, no border.
 *   <Input />                  the shadcn base, today's look. Retired surface by surface in Phase 6.
 *
 * `kind` layers the A47 classes over the base through `cn()` (tailwind-merge), so a kind's radius,
 * height, type and colours win over the base's. `className` still merges last, for layout and the
 * odd extra (`pr-12` for a trailing toggle).
 *
 * The `field` classes were the `field` string in `auth/auth-look.ts`, and `filled` the `fieldClass`
 * in the Music and Voiceover studios, until Oct 2026. They moved here unchanged, so every field that
 * used them renders the same classes (`__tests__/input.test.ts` checks this).
 *
 * Error state (Figma State=Error): set `aria-invalid` and the border turns status/destructive. Tie the
 * message to the field with `aria-describedby`. Focus matches Figma: a 1px `border-primary` plus a
 * 1px `ring` (Figma accent/brand border + focus/ring spread), checked 27 Oct (ENG-1715).
 */
const inputBaseClass =
  "flex h-9 min-h-[44px] w-full rounded-sm border border-input bg-transparent px-3 py-1 text-base transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-sm"

/**
 * The A47 field kinds, shared by Input and Textarea. Exported on their own for things that are a field
 * but not this element (the auth pages compose their classes in `auth-look.ts`).
 */
const fieldKindVariants = cva("", {
  variants: {
    kind: {
      /** Text field: border/control outline on surface/panel. */
      field:
        "type-body-md h-11 rounded-control border-input bg-card px-4 placeholder:text-placeholder focus-visible:ring-ring aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive",
      /** Prompt box field: surface/field fill, no border (studio briefs, scripts, lyrics). */
      filled:
        "type-body-md rounded-control border-0 bg-muted placeholder:text-placeholder aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-destructive",
    },
  },
})

export type FieldKind = NonNullable<VariantProps<typeof fieldKindVariants>["kind"]>

/** The class string an Input renders. Exported for the class-equivalence test. */
function inputClassName({ kind, className }: { kind?: FieldKind | null; className?: string }) {
  return cn(inputBaseClass, kind ? fieldKindVariants({ kind }) : undefined, className)
}

export interface InputProps extends React.ComponentProps<"input"> {
  /** The A47 look (Figma "Text field" / "Prompt box"). */
  kind?: FieldKind
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, kind, ...props }, ref) => {
    return (
      <input
        type={type}
        className={inputClassName({ kind, className })}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input, fieldKindVariants, inputClassName }
