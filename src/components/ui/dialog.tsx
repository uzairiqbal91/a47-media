"use client"

import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { X } from "lucide-react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/**
 * The A47 dialog layouts (design system Phase 3, C1: one dialog, three layouts). Figma: A47 New
 * Direction, 01 · Components › Feedback & overlays 88:1128 › Dialog 88:1150.
 *
 *   <DialogContent kind="form">      A form in a card: Change password, Connect account, Post to X…
 *                                    The base card with the product tokens (`theme-creator`, since the
 *                                    portal mounts on <body>) at `sm:max-w-md`; pass `sm:max-w-lg` etc.
 *                                    in className for a wider one.
 *   <DialogContent kind="confirm">   Figma "Dialog" (small modal): 440 wide, 24 padding, a Fraunces
 *                                    heading (DialogTitle), body copy (DialogDescription), actions
 *                                    right-aligned (DialogFooter); the parts take the layout's type from
 *                                    context, so use them rather than raw elements. Drawn in
 *                                    Figma ("Not enough credits"); no call site uses it yet, so it is
 *                                    unverified on a screen (Build note).
 *   fullscreen preview               the third layout is `creation/recipe-dialog.tsx` › RecipeDialogFrame,
 *                                    already one implementation (RecipeDialog, PreviewDialog, template
 *                                    previews). `shared/PreviewDialogShell` folds into it in Phase 6.
 *   <DialogContent>                  the shadcn base, today's look.
 *
 * The `form` classes are what every A47 form dialog passed in className until Oct 2026
 * (`__tests__/dialog.test.ts` checks each call site renders the same classes). `DialogTitle`,
 * `DialogDescription` and `DialogFooter` are unchanged when no kind is set.
 */
const dialogContentKindVariants = cva("", {
  variants: {
    kind: {
      form: "theme-creator sm:max-w-md",
      confirm: "theme-creator w-[440px] max-w-[calc(100%-2rem)] gap-0 rounded-card border-0 bg-card p-6 shadow-overlay sm:rounded-card",
    },
  },
})

export type DialogKind = NonNullable<VariantProps<typeof dialogContentKindVariants>["kind"]>

/** The kind of the enclosing DialogContent, so Title / Description / Footer can take the layout's type. */
const DialogKindContext = React.createContext<DialogKind | undefined>(undefined)

/** Per-part classes for each layout. `.type-*` are plain CSS classes, so they cannot be reached from the
 *  content with a `[&>…]:` variant; the parts read the kind from context instead. */
const dialogPartKind = {
  confirm: {
    title: "type-heading-sm text-foreground",
    description: "type-body-md mt-4 text-muted-foreground",
    footer: "mt-6 gap-2 sm:space-x-0",
  },
  form: { title: "", description: "", footer: "" },
} as const satisfies Record<DialogKind, { title: string; description: string; footer: string }>

const dialogContentBaseClass =
  "fixed left-[50%] top-[50%] z-50 grid w-full max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4 border border-border bg-card p-6 duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%] sm:rounded-lg"

/** The class string a DialogContent renders. Exported for the class-equivalence test. */
function dialogContentClassName({ kind, className }: { kind?: DialogKind | null; className?: string }) {
  return cn(dialogContentBaseClass, kind ? dialogContentKindVariants({ kind }) : undefined, className)
}

const Dialog = DialogPrimitive.Root

const DialogTrigger = DialogPrimitive.Trigger

const DialogPortal = DialogPrimitive.Portal

const DialogClose = DialogPrimitive.Close

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-50 bg-black/60 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className
    )}
    {...props}
  />
))
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    overlayClassName?: string
    /** The A47 layout (C1): `form` or `confirm`. The fullscreen preview is `RecipeDialogFrame`. */
    kind?: DialogKind
  }
>(({ className, overlayClassName, kind, children, ...props }, ref) => (
  <DialogPortal>
    <DialogOverlay className={overlayClassName} />
    <DialogPrimitive.Content
      ref={ref}
      className={dialogContentClassName({ kind, className })}
      {...props}
    >
      <DialogKindContext.Provider value={kind}>{children}</DialogKindContext.Provider>
      {/* The confirm layout has no close cross (Figma Dialog): Cancel and Esc close it (ENG-1715, Fish 28 Oct). */}
      {kind === "confirm" ? null : (
      <DialogPrimitive.Close className="absolute right-2 top-[max(0.5rem,var(--safe-top))] flex h-11 w-11 items-center justify-center rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground">
        <X className="h-4 w-4" />
        <span className="sr-only">Close</span>
      </DialogPrimitive.Close>
      )}
    </DialogPrimitive.Content>
  </DialogPortal>
))
DialogContent.displayName = DialogPrimitive.Content.displayName

const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col space-y-1.5 text-center sm:text-left",
      className
    )}
    {...props}
  />
)
DialogHeader.displayName = "DialogHeader"

const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => {
  const kind = React.useContext(DialogKindContext)
  return (
    <div
      className={cn(
        "flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2",
        kind && dialogPartKind[kind].footer,
        className
      )}
      {...props}
    />
  )
}
DialogFooter.displayName = "DialogFooter"

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => {
  const kind = React.useContext(DialogKindContext)
  return (
    <DialogPrimitive.Title
      ref={ref}
      className={cn(
        "text-lg font-semibold leading-none tracking-tight",
        kind && dialogPartKind[kind].title,
        className
      )}
      {...props}
    />
  )
})
DialogTitle.displayName = DialogPrimitive.Title.displayName

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => {
  const kind = React.useContext(DialogKindContext)
  return (
    <DialogPrimitive.Description
      ref={ref}
      className={cn("text-sm text-muted-foreground", kind && dialogPartKind[kind].description, className)}
      {...props}
    />
  )
})
DialogDescription.displayName = DialogPrimitive.Description.displayName

/**
 * A DialogContent card drawn in place, for the staff catalogue (`/internal/design-system`, ENG-1715).
 * Same classes and the same Title / Description / Footer layout as `<DialogContent kind>`, with the
 * fixed centring swapped for normal flow. Not a dialog: no portal, overlay, focus trap or close button.
 * Use the real `DialogContent` on screens.
 */
function DialogLayoutPreview({
  kind,
  className,
  children,
}: {
  kind?: DialogKind
  className?: string
  children: React.ReactNode
}) {
  return (
    // A closed, non-modal root gives Title and Description the Radix context they need; nothing opens.
    <Dialog open={false} modal={false}>
      <div
        className={cn(
          dialogContentClassName({ kind }),
          "static z-auto translate-x-0 translate-y-0 duration-0",
          className
        )}
      >
        <DialogKindContext.Provider value={kind}>{children}</DialogKindContext.Provider>
      </div>
    </Dialog>
  )
}

export {
  DialogLayoutPreview,
  dialogContentClassName,
  dialogContentKindVariants,
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
}
