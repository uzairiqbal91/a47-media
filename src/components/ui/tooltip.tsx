"use client"

import * as React from "react"
import * as TooltipPrimitive from "@radix-ui/react-tooltip"

import { cn } from "@/lib/utils"

const TooltipProvider = TooltipPrimitive.Provider

const Tooltip = TooltipPrimitive.Root

const TooltipTrigger = TooltipPrimitive.Trigger

const tooltipBaseClass =
  "z-50 overflow-hidden rounded-sm bg-editorial-ink text-white px-3 py-1.5 text-sm animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2"

/**
 * `kind="product"` (design system Phase 3, ENG-1714): the tooltip portals to <body>, outside the
 * product's theme scope, so it carries `theme-creator theme-a47` itself and resolves the product
 * tokens (as the sidebar's product switcher did by hand). The look itself is the base: ink on white,
 * no Figma Tooltip component exists yet. Without a kind, today's tooltip is unchanged.
 */
const tooltipKindClass = { product: "theme-creator theme-a47" } as const
export type TooltipKind = keyof typeof tooltipKindClass

/** The class string a TooltipContent renders. Exported for the class-equivalence test. */
function tooltipContentClassName({ kind, className }: { kind?: TooltipKind | null; className?: string }) {
  return cn(tooltipBaseClass, kind ? tooltipKindClass[kind] : undefined, className)
}

const TooltipContent = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content> & { kind?: TooltipKind }
>(({ className, kind, sideOffset = 4, ...props }, ref) => (
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      className={tooltipContentClassName({ kind, className })}
      {...props}
    />
  </TooltipPrimitive.Portal>
))
TooltipContent.displayName = TooltipPrimitive.Content.displayName

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider, tooltipContentClassName }
