'use client'

import * as React from 'react'
import { cn } from '@/lib/utils'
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
        className={cn(
          // `mobile-sheet-cap` (globals.css) supplies the real dvh-aware cap below
          // `lg`; the vh cap is the desktop fallback for anything that opens there.
          'theme-creator flex max-h-[85vh] flex-col gap-0 rounded-t-3xl border-t-0 bg-card p-0 shadow-[0_-12px_40px_rgba(20,20,20,0.12)] mobile-sheet-cap [&>button]:right-4 [&>button]:top-4 [&>button]:rounded-xl [&>button]:bg-muted [&>button]:opacity-100',
          // WIDTH is capped here for the same reason HEIGHT is: `sheetVariants`' `bottom`
          // side is `inset-x-0` and nothing else, so a sheet that opens on a desktop
          // viewport spans the whole window — a 1568px slab with a 1500px-wide submit
          // button. The `left`/`right` sides already carry `sm:max-w-sm`; `bottom` was
          // simply never given the equivalent.
          //
          // Most callers never hit this: ChatPanel and RejectDialog are `isPhone`-guarded
          // and have their own desktop shapes, CreationSheet is `lg:hidden`, and the
          // WorkspaceTabs / MobileTabBar triggers live inside `lg:hidden` bars. The Today
          // card is the exception — its pause and swap sheets have no desktop variant and
          // the card itself is reachable on a full-size screen, which is where this was
          // seen. The cap belongs in the primitive rather than on those two callers so the
          // next sheet that reaches desktop is not the next bug.
          //
          // `mx-auto` centres it: the element is `fixed` with `left: 0; right: 0`, so once
          // `max-width` clamps the used width the auto margins split the remainder evenly.
          // It stays bottom-anchored, which is what `rounded-t-3xl` and the upward shadow
          // are drawn for.
          'sm:mx-auto sm:max-w-md',
          className
        )}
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
