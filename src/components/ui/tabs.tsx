"use client"

import * as React from "react"
import * as TabsPrimitive from "@radix-ui/react-tabs"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const stageFocus =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage"

/**
 * The A47 tab looks (design system Phase 3, DESIGN.md › Components). `kind` goes on both TabsList
 * and TabsTrigger; the two must match.
 *
 *   kind="stage"       Figma Stage tab 21:76 (State Default / Active): title/lg labels on the charcoal
 *                      stage with a 2 px bar under the active one. The stage header of every studio.
 *                      The trigger's label and bar are the call site's children (`StageTabTrigger`).
 *   kind="segmented"   ENG-1310 option B (Fish, 14 Oct): one pill track on surface/stage-raised with
 *                      40-high segments; active = surface/stage-control fill + border/on-stage-control.
 *                      Not on `staging` yet (branch `fish/eng-1310-inspirations`); carried here so the
 *                      branch can switch to the kind when it lands.
 *   no kind            the shadcn base, today's look. Retired surface by surface in Phase 6.
 *
 * The `stage` classes were `StageHeader`'s strings in `creation/stage-header.tsx` until Oct 2026.
 * They moved here unchanged (`__tests__/tabs.test.ts` checks this).
 */
const tabsListKindVariants = cva("", {
  variants: {
    kind: {
      stage: "-mb-px h-16 gap-6 self-end rounded-none bg-transparent p-0 text-stage-muted",
      segmented: "h-auto gap-1 rounded-pill border border-stage-border bg-stage-card p-1 text-stage-muted",
    },
  },
})

const tabsTriggerKindVariants = cva("", {
  variants: {
    kind: {
      stage: `group h-16 items-center rounded-none bg-transparent p-0 text-stage-muted data-[state=active]:border-0 data-[state=active]:bg-transparent data-[state=active]:text-stage-foreground ${stageFocus}`,
      segmented: `type-title-md h-10 gap-2 rounded-pill border border-transparent bg-transparent px-4 py-0 text-stage-muted hover-fine:text-stage-foreground data-[state=active]:border-stage-input data-[state=active]:bg-stage-control data-[state=active]:text-stage-foreground ${stageFocus}`,
    },
  },
})

export type TabsKind = NonNullable<VariantProps<typeof tabsListKindVariants>["kind"]>

const tabsListBaseClass = "inline-flex h-9 items-center justify-center rounded-sm bg-muted p-1 text-muted-foreground"
const tabsTriggerBaseClass =
  "inline-flex items-center justify-center whitespace-nowrap rounded-sm px-3 py-1 text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:border data-[state=active]:border-border"

/** The class strings TabsList / TabsTrigger render. Exported for the class-equivalence test. */
function tabsListClassName({ kind, className }: { kind?: TabsKind | null; className?: string }) {
  return cn(tabsListBaseClass, kind ? tabsListKindVariants({ kind }) : undefined, className)
}
function tabsTriggerClassName({ kind, className }: { kind?: TabsKind | null; className?: string }) {
  return cn(tabsTriggerBaseClass, kind ? tabsTriggerKindVariants({ kind }) : undefined, className)
}

const Tabs = TabsPrimitive.Root

const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List> & { kind?: TabsKind }
>(({ className, kind, ...props }, ref) => (
  <TabsPrimitive.List
    ref={ref}
    className={tabsListClassName({ kind, className })}
    {...props}
  />
))
TabsList.displayName = TabsPrimitive.List.displayName

const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger> & { kind?: TabsKind }
>(({ className, kind, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={tabsTriggerClassName({ kind, className })}
    {...props}
  />
))
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn(
      "mt-2 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
      className
    )}
    {...props}
  />
))
TabsContent.displayName = TabsPrimitive.Content.displayName

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListClassName, tabsTriggerClassName, tabsListKindVariants, tabsTriggerKindVariants }
