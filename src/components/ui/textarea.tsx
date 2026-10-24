import * as React from "react"

import { cn } from "@/lib/utils"
import { GrowingTextarea } from "@/components/ui/growing-textarea"
import { fieldKindVariants, type FieldKind } from "@/components/ui/input"

/**
 * The shared field skin. Exported because `GrowingTextarea` is a different
 * element with the same look — call sites that build one directly (rather than
 * through the `maxRows` prop below) pass this so the two stay identical.
 */
export const TEXTAREA_BASE_CLASS =
  "flex min-h-[80px] w-full rounded-sm border border-input bg-transparent px-3 py-2 text-base placeholder:text-muted-foreground focus-visible:outline-none focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-sm"

/**
 * The class string a Textarea renders (growing or not). `kind` is the A47 look shared with Input
 * (`ui/input.tsx`): `field` for forms, `filled` for studio briefs and scripts. Exported for the
 * class-equivalence test.
 */
export function textareaClassName({
  kind,
  growing,
  className,
}: {
  kind?: FieldKind | null
  growing?: boolean
  className?: string
}) {
  return cn(TEXTAREA_BASE_CLASS, growing && "min-h-0", kind ? fieldKindVariants({ kind }) : undefined, className)
}

export type TextareaProps = React.ComponentProps<"textarea"> & {
  /** The A47 look (Figma "Text field" / "Prompt box"), shared with `<Input kind>`. */
  kind?: FieldKind
  /**
   * Opt in to growing. With `maxRows` set the field starts at `minRows` (or
   * `rows`), grows with its content, and offers a full-size editor past the
   * ceiling. Without it this stays a plain fixed-height textarea.
   */
  maxRows?: number
  minRows?: number
  /** Title for the full-size editor, e.g. "Edit script". */
  expandLabel?: string
  /** Classes for the positioning wrapper the growing variant adds. */
  wrapperClassName?: string
}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  (
    { className, kind, maxRows, minRows, expandLabel, wrapperClassName, rows, ...props },
    ref,
  ) => {
    if (maxRows != null) {
      return (
        <GrowingTextarea
          ref={ref}
          minRows={minRows ?? rows ?? 2}
          maxRows={maxRows}
          expandLabel={expandLabel}
          wrapperClassName={wrapperClassName}
          // `min-h-0` cancels the skin's 80px floor, which would otherwise
          // outrank the measured height and pin a one-line box open.
          className={textareaClassName({ kind, growing: true, className })}
          {...props}
        />
      )
    }

    return (
      <textarea
        className={textareaClassName({ kind, className })}
        ref={ref}
        rows={rows}
        {...props}
      />
    )
  },
)
Textarea.displayName = "Textarea"

export { Textarea }
