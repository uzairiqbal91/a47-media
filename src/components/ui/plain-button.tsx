import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * A clickable that is not drawn as a button: a card, a thumbnail, a list row, an inline text link
 * (ENG-1716). Use `<Button kind>` for anything that looks like a button; use this for the rest.
 *
 * It is a plain `<button>` that keeps your classes as they are, defaults `type="button"` (so it never
 * submits a form by accident) and adds only the A47 focus ring for keyboard users. No size, colour,
 * radius or icon rule from `ui/button`, so swapping a raw `<button>` for it changes nothing on screen.
 * The drift ratchet allows raw `<button>` only inside `components/ui`, which is why it lives here.
 */
export const PlainButton = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement>>(
  ({ className, type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn("focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2", className)}
      {...props}
    />
  ),
)
PlainButton.displayName = "PlainButton"
