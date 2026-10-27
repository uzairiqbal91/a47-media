'use client'

import Link from 'next/link'
import { Check, ChevronsUpDown, LayoutDashboard, Sparkles } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'
import { MISSION_CONTROL_HREF } from '@/lib/dashboard/nav-items'
import { cn } from '@/lib/utils'
import { PlainButton } from '@/components/ui/plain-button'

/**
 * ENG-1486 (Fish, 22 Oct, option B) — the product switcher that replaces the static "Personal
 * workspace" row for people who have both products: Creator Suite and Mission Control.
 *
 * The row shows where you are (product icon, name, a second line) and opens a two-item menu. It
 * draws inside the nav (`shell-nav-product`, globals.css), unlike `WorkspaceSwitcher`, whose
 * deliberate 12px overhang had nothing to hide under on Mission Control and clipped the chevron.
 * Closed, it is the 44 square with the icon and the name as a tooltip, like every other row.
 */
export type ShellProduct = 'creator' | 'mission-control'

export const PRODUCTS: Record<ShellProduct, { name: string; href: string; blurb: string; icon: typeof Sparkles }> = {
  creator: { name: 'Creator Suite', href: DEFAULT_DASHBOARD_ROUTE, blurb: 'Make video, images, audio', icon: Sparkles },
  'mission-control': { name: 'Mission Control', href: MISSION_CONTROL_HREF, blurb: 'Run client newsrooms', icon: LayoutDashboard },
}

const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar'

export function ProductSwitcher({
  current,
  subtitle,
  open,
  onNavigate,
}: {
  current: ShellProduct
  /** The second line: "5 clients", "Personal workspace". */
  subtitle?: string
  /** The nav's resolved open state: closed shows the icon only and the name as a tooltip. */
  open: boolean
  onNavigate?: () => void
}) {
  const product = PRODUCTS[current]
  const Icon = product.icon
  const trigger = (
    <PlainButton
      aria-label={`Switch product, now ${product.name}`}
      className={cn('shell-nav-product rounded-control bg-sidebar-accent text-foreground', focusRing)}
    >
      <Icon aria-hidden="true" className="size-5 shrink-0 text-sidebar-primary" strokeWidth={1.75} />
      <span className="shell-nav-reveal min-w-0 flex-1 overflow-hidden text-left leading-tight">
        <span className="block truncate type-label-md">{product.name}</span>
        {subtitle ? <span className="block truncate type-caption text-muted-foreground">{subtitle}</span> : null}
      </span>
      <ChevronsUpDown aria-hidden="true" className="shell-nav-reveal size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
    </PlainButton>
  )

  return (
    <DropdownMenu>
      {open ? (
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="right" kind="product">{product.name}</TooltipContent>
        </Tooltip>
      )}
      <DropdownMenuContent align="start" side="bottom" sideOffset={6} className="theme-creator theme-a47 w-56">
        <DropdownMenuLabel className="type-caption font-semibold uppercase tracking-wider text-muted-foreground">
          Switch to
        </DropdownMenuLabel>
        {(Object.keys(PRODUCTS) as ShellProduct[]).map((key) => {
          const item = PRODUCTS[key]
          const ItemIcon = item.icon
          const isCurrent = key === current
          return (
            <DropdownMenuItem key={key} asChild>
              <Link
                href={item.href}
                onClick={onNavigate}
                aria-current={isCurrent ? 'true' : undefined}
                className="flex items-center gap-2.5 py-2"
              >
                <ItemIcon aria-hidden="true" className="size-4 shrink-0 text-sidebar-primary" strokeWidth={1.75} />
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span className="type-label-md">{item.name}</span>
                  <span className="type-caption text-muted-foreground">{item.blurb}</span>
                </span>
                {isCurrent ? <Check aria-hidden="true" className="size-4 shrink-0 text-sidebar-primary" strokeWidth={2} /> : null}
              </Link>
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
