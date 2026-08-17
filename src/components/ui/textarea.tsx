import * as React from "react"

import { cn } from "@/lib/utils"
import { GrowingTextarea } from "@/components/ui/growing-textarea"

/**
 * The shared field skin. Exported because `GrowingTextarea` is a different
 * element with the same look — call sites that build one directly (rather than
 * through the `maxRows` prop below) pass this so the two stay identical.
 */
export const TEXTAREA_BASE_CLASS =
  "flex min-h-[80px] w-full rounded-sm border border-input bg-transparent px-3 py-2 text-base placeholder:text-muted-foreground focus-visible:outline-none focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-sm"

export type TextareaProps = React.ComponentProps<"textarea"> & {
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
    { className, maxRows, minRows, expandLabel, wrapperClassName, rows, ...props },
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
          className={cn(TEXTAREA_BASE_CLASS, "min-h-0", className)}
          {...props}
        />
      )
    }

    return (
      <textarea
        className={cn(TEXTAREA_BASE_CLASS, className)}
        ref={ref}
        rows={rows}
        {...props}
      />
    )
  },
)
Textarea.displayName = "Textarea"

export { Textarea }
