"use client"

import * as React from "react"
import * as SheetPrimitive from "@radix-ui/react-dialog"
import { cva, type VariantProps } from "class-variance-authority"
import { X } from "lucide-react"

import { cn } from "@/lib/utils"

/**
 * The A47 sheet layouts (design system Phase 3, ENG-1714, Dialog step two). Figma: A47 New Direction,
 * 01 · Components › Feedback & overlays 88:1128 › Purchase sheet 88:1171.
 *
 *   <SheetContent kind="panel">    Figma "Purchase sheet": a right-hand panel, 440 wide, 24 padding, 24 gap,
 *                                  card surface, no outline, `shadow-overlay` (the token), a 40 close at 24 / 24.
 *                                  SheetTitle = heading/sm (Fraunces), SheetDescription = body/sm muted;
 *                                  the parts take the layout's type from context (as DialogContent
 *                                  kind="confirm" does), so use them rather than raw elements. Figma says
 *                                  the phone version is a bottom sheet; here it is full width below `sm`
 *                                  (TBC, Fish). Drawn for Review purchase; no call site uses it yet, so it
 *                                  is unverified on a screen (Build note).
 *   <SheetContent kind="bottom">   the product's bottom sheet: the string `dashboard/BottomSheet` carried
 *                                  until Oct 2026, moved here unchanged (`__tests__/sheet.test.tsx`); the
 *                                  height cap, the width cap and the close placement live with it.
 *   <SheetContent>                 the shadcn base, today's look.
 *
 * `side` is the shadcn axis (position + slide); `kind` is the A47 look on top of it. `kind="bottom"`
 * expects `side="bottom"`; `kind="panel"` expects the default `side="right"`.
 */
const sheetContentKindVariants = cva("", {
  variants: {
    kind: {
      panel:
        "theme-creator flex w-full flex-col gap-6 border-0 bg-card p-6 shadow-overlay sm:w-[440px] sm:max-w-[440px]",
      bottom:
        "theme-creator flex max-h-[85vh] flex-col gap-0 rounded-t-3xl border-t-0 bg-card p-0 shadow-[0_-12px_40px_rgba(20,20,20,0.12)] mobile-sheet-cap [&>button]:right-4 [&>button]:top-4 [&>button]:rounded-xl [&>button]:bg-muted [&>button]:opacity-100 sm:mx-auto sm:max-w-md",
    },
  },
})

export type SheetKind = NonNullable<VariantProps<typeof sheetContentKindVariants>["kind"]>

/** The kind of the enclosing SheetContent, so Title / Description can take the layout's type. */
const SheetKindContext = React.createContext<SheetKind | undefined>(undefined)

/** Per-part classes for each layout (`.type-*` are plain CSS classes, so the parts read the kind from
 *  context rather than a `[&>…]:` variant on the content). `bottom` leaves the parts to the caller,
 *  as `dashboard/BottomSheet` styles its own title. */
const sheetPartKind = {
  panel: { title: "type-heading-sm text-foreground", description: "type-body-sm text-muted-foreground" },
  bottom: { title: "", description: "" },
} as const satisfies Record<SheetKind, { title: string; description: string }>

const sheetCloseBaseClass =
  "absolute right-2 top-2 z-10 flex h-11 w-11 items-center justify-center rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-secondary"

/** Figma Purchase sheet close: 40 square at 24 / 24, control radius, a 20 icon. */
const sheetClosePanelClass =
  "right-6 top-6 h-10 w-10 rounded-control text-foreground opacity-100 hover-fine:bg-muted [&>svg]:h-5 [&>svg]:w-5"

const Sheet = SheetPrimitive.Root

const SheetTrigger = SheetPrimitive.Trigger

const SheetClose = SheetPrimitive.Close

const SheetPortal = SheetPrimitive.Portal

const SheetOverlay = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Overlay
    className={cn(
      "fixed inset-0 z-50 bg-editorial-ink/60  data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className
    )}
    {...props}
    ref={ref}
  />
))
SheetOverlay.displayName = SheetPrimitive.Overlay.displayName

const sheetVariants = cva(
  "fixed z-50 gap-4 bg-background p-6 transition ease-in-out data-[state=closed]:duration-300 data-[state=open]:duration-500 data-[state=open]:animate-in data-[state=closed]:animate-out",
  {
    variants: {
      side: {
        top: "inset-x-0 top-0 border-b data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top",
        bottom:
          "inset-x-0 bottom-0 border-t data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
        left: "inset-y-0 left-0 h-full w-3/4 border-r data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left sm:max-w-sm",
        right:
          "inset-y-0 right-0 h-full w-3/4 border-l data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-sm",
      },
    },
    defaultVariants: {
      side: "right",
    },
  }
)

/** The class string a SheetContent renders. Exported for the class-equivalence test. */
function sheetContentClassName({
  side = "right",
  kind,
  className,
}: {
  side?: VariantProps<typeof sheetVariants>["side"]
  kind?: SheetKind | null
  className?: string
}) {
  return cn(sheetVariants({ side }), kind ? sheetContentKindVariants({ kind }) : undefined, className)
}

interface SheetContentProps
  extends React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content>,
    VariantProps<typeof sheetVariants> {
  /** The A47 layout: `panel` (Figma Purchase sheet) or `bottom` (the product's bottom sheet). */
  kind?: SheetKind
}

const SheetContent = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Content>,
  SheetContentProps
>(({ side = "right", kind, className, children, ...props }, ref) => (
  <SheetPortal>
    <SheetOverlay />
    <SheetPrimitive.Content
      ref={ref}
      className={sheetContentClassName({ side, kind, className })}
      {...props}
    >
      {/* The icon is 16px but the hit area is 44px. A bottom sheet
          is dismissed by thumb, and the pre-ENG-303 default was the icon's own box. */}
      <SheetPrimitive.Close className={cn(sheetCloseBaseClass, kind === "panel" && sheetClosePanelClass)}>
        <X className="h-4 w-4" />
        <span className="sr-only">Close</span>
      </SheetPrimitive.Close>
      <SheetKindContext.Provider value={kind}>{children}</SheetKindContext.Provider>
    </SheetPrimitive.Content>
  </SheetPortal>
))
SheetContent.displayName = SheetPrimitive.Content.displayName

const SheetHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col space-y-2 text-center sm:text-left",
      className
    )}
    {...props}
  />
)
SheetHeader.displayName = "SheetHeader"

const SheetFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2",
      className
    )}
    {...props}
  />
)
SheetFooter.displayName = "SheetFooter"

const SheetTitle = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Title>
>(({ className, ...props }, ref) => {
  const kind = React.useContext(SheetKindContext)
  return (
    <SheetPrimitive.Title
      ref={ref}
      className={cn("text-lg font-semibold text-foreground", kind && sheetPartKind[kind].title, className)}
      {...props}
    />
  )
})
SheetTitle.displayName = SheetPrimitive.Title.displayName

const SheetDescription = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Description>
>(({ className, ...props }, ref) => {
  const kind = React.useContext(SheetKindContext)
  return (
    <SheetPrimitive.Description
      ref={ref}
      className={cn("text-sm text-muted-foreground", kind && sheetPartKind[kind].description, className)}
      {...props}
    />
  )
})
SheetDescription.displayName = SheetPrimitive.Description.displayName

export {
  Sheet,
  SheetPortal,
  SheetOverlay,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
  sheetContentClassName,
}
