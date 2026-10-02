'use client'

/**
 * A47 New Direction · Nav item (Figma 24:86) and Tool item (Figma 24:91).
 * Goes to: src/components/shell/nav-item.tsx
 * Replaces: the <Link> rows inside src/components/dashboard/NavSheetContent.tsx (desktop only;
 *           NavSheetContent stays for the phone sheet until phone is designed).
 *
 * Nav item: Layout = Row (Sidebar, 192 × 48) / Tile (Rail, 44 tile + label) × State = Default / Active.
 * Tile labels sit in a 72px box (inside the 88px rail) and wrap on spaces. "Mission Control" becomes
 * "Mission" / "Control", centred. A single nowrap line is wider than the rail and gets clipped.
 *   - tile: 44 × 44, radius/control. Default = sidebar/accent tile + sidebar/primary icon.
 *     Active = sidebar/primary tile + text/on-action icon.
 *   - label: nav/md (Row) or label/sm (Tile). Active = sidebar/primary, default = sidebar/foreground.
 *   - aria-current="page" on the active one (README › States).
 * Tool item: one of Create's tools (Video / Image / Audio / Power). Opens that studio.
 *   - row  (Sidebar, under Create): 36 high, 20 px icon in sidebar/primary + nav/md label.
 *   - icon (Rail, under Create): 36 × 36, 20 px icon, no label; the name is the aria-label and a tooltip.
 *   - current (Fish, 30 Sep): accent/wash tint + accent/brand label/icon, as the picked segmented option.
 *     Create keeps its own active tile. Hover: surface/field on fine pointers.
 *
 * TBC: nav item hover. The spec says "hover changes colour only" but draws no nav hover colour, so there is none.
 */

import Link from 'next/link'
import type { LucideIcon } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

export type NavItemLayout = 'row' | 'tile'

export interface NavItemProps {
  href: string
  label: string
  icon: LucideIcon
  layout?: NavItemLayout
  active?: boolean
  onNavigate?: () => void
  className?: string
}

const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar'

export function NavItem({ href, label, icon: Icon, layout = 'row', active = false, onNavigate, className }: NavItemProps) {
  const isRow = layout === 'row'
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex rounded-control',
        isRow ? 'h-12 w-full items-center gap-4' : 'w-[4.5rem] flex-col items-center gap-1 text-center',
        focusRing,
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-control',
          active ? 'bg-sidebar-primary text-primary-foreground' : 'bg-sidebar-accent text-sidebar-primary',
        )}
      >
        <Icon className="size-5" strokeWidth={1.75} />
      </span>
      <span
        className={cn(
          isRow ? 'type-nav-md whitespace-nowrap' : 'type-label-sm w-full whitespace-normal text-balance',
          active ? 'text-sidebar-primary' : 'text-sidebar-foreground',
        )}
      >
        {label}
      </span>
    </Link>
  )
}

export type ToolItemLayout = 'row' | 'icon'

export interface ToolItemProps {
  href: string
  label: string
  icon: LucideIcon
  layout?: ToolItemLayout
  current?: boolean
  onNavigate?: () => void
  className?: string
}

/** Icon layout needs a <TooltipProvider> above it (the Rail has one). */
export function ToolItem({ href, label, icon: Icon, layout = 'row', current = false, onNavigate, className }: ToolItemProps) {
  const isRow = layout === 'row'
  const link = (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={current ? 'page' : undefined}
      aria-label={isRow ? undefined : label}
      className={cn(
        'flex items-center rounded-control transition-colors',
        isRow ? 'h-9 w-full gap-3 px-2' : 'size-9 justify-center',
        current ? 'bg-accent' : 'hover-fine:bg-sidebar-accent',
        focusRing,
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-5 shrink-0 text-sidebar-primary" strokeWidth={1.75} />
      {isRow && (
        <span className={cn('type-nav-md whitespace-nowrap', current ? 'text-sidebar-primary' : 'text-sidebar-foreground')}>
          {label}
        </span>
      )}
    </Link>
  )
  if (isRow) return link

  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  )
}
