'use client'

import * as React from 'react'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'

interface BottomSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Shown as the sheet's heading and read as its accessible name. */
  title: string
  /**
   * Read to assistive tech as the sheet's description. Radix warns without one.
   * Pass `visuallyHidden` when the heading alone is enough on screen.
   */
  description: string
  visuallyHiddenDescription?: boolean
  /** Pinned below the scroll region — a submit button, an action row. */
  footer?: React.ReactNode
  children: React.ReactNode
  className?: string
  onOpenAutoFocus?: React.ComponentProps<typeof SheetContent>['onOpenAutoFocus']
  onCloseAutoFocus?: React.ComponentProps<typeof SheetContent>['onCloseAutoFocus']
}

/**
 * The product's bottom sheet: height-capped, scrolling internally, sitting clear of
 * the home indicator.
 *
 * `sheetVariants`' `bottom` side supplies position and nothing else — no max-height
 * and no overflow handling. Without both, a form taller than the screen overflows off
 * the TOP of the viewport, where no scroll container can bring it back. That is the
 * exact failure this whole mobile pass exists to remove, so the cap lives here in the
 * one primitive rather than in each caller (KTD2).
 *
 * Deliberately no drag-to-dismiss and no snap points: dismissal is the close control,
 * an overlay tap, or Escape.
 */
export function BottomSheet({
  open,
  onOpenChange,
  title,
  description,
  visuallyHiddenDescription = false,
  footer,
  children,
  className,
  onOpenAutoFocus,
  onCloseAutoFocus,
}: BottomSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        onOpenAutoFocus={onOpenAutoFocus}
        onCloseAutoFocus={onCloseAutoFocus}
        side="bottom"
        // The string lives in `ui/sheet` › kind="bottom" (design system Phase 3). The height cap
        // (`mobile-sheet-cap` below `lg`, 85vh on desktop) and the `sm:max-w-md` width cap are part of it:
        // `sheetVariants`' `bottom` side supplies position and nothing else, and without both caps a
        // tall form overflows off the TOP of the viewport (KTD2) and a desktop sheet spans the window.
        kind="bottom"
        className={className}
      >
        <div className="flex-shrink-0 px-6 pb-3 pt-7 pr-16">
          <SheetTitle className="font-sans text-xl font-semibold tracking-[-0.02em]">{title}</SheetTitle>
          <SheetDescription className={visuallyHiddenDescription ? 'sr-only' : 'mt-1'}>
            {description}
          </SheetDescription>
        </div>

        {/* The only scroll region. `overscroll-contain` stops a flick at the end of
            the list from scrolling the page underneath the sheet. */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5">
          {children}
        </div>

        {footer ? (
          <div className="flex-shrink-0 px-6 py-4 safe-bottom-inset">
            {footer}
          </div>
        ) : (
          <div className="flex-shrink-0 safe-bottom-inset" />
        )}
      </SheetContent>
    </Sheet>
  )
}
