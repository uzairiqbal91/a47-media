'use client'

/**
 * A47 New Direction · Nav item (Figma 24:86) and Tool item (Figma 24:91).
 * Goes to: src/components/shell/nav-item.tsx
 * Replaces: the <Link> rows inside src/components/dashboard/NavSheetContent.tsx (desktop only;
 *           NavSheetContent stays for the phone sheet until phone is designed).
 *
 * Since 21 Oct 2026 the Sidebar is one nav for both states, so each item is one row whose label the nav
 * fades out when closed (`shell-nav-reveal`, globals.css › Block 4); the tile never moves. The link keeps
 * `aria-label` so the name survives the hidden label, and the Sidebar adds a tooltip when closed.
 * Both components forward the ref and remaining props so that tooltip trigger can attach.
 * Nav item (row 48 high, full width): 44 tile + nav/md label.
 *   - tile: 44 × 44, radius/control. Default = sidebar/accent tile + sidebar/primary icon.
 *     Active = sidebar/primary tile + text/on-action icon.
 *   - label: nav/md. Active = sidebar/primary, default = sidebar/foreground.
 *   - aria-current="page" on the active one (README › States).
 * Tool item: one of Create's tools (Video / Image / Audio / Power). Opens that studio.
 *   - 36 high, 20 px icon in sidebar/primary 8 px in, + nav/md label. Closed, the row is a 36 square.
 *   - current (Fish, 30 Sep): accent/wash tint + accent/brand label/icon, as the picked segmented option.
 *     Create keeps its own active tile. Hover: surface/field on fine pointers.
 *
 * TBC: nav item hover. The spec says "hover changes colour only" but draws no nav hover colour, so there is none.
 */

import Link from 'next/link'
import { forwardRef, type ComponentPropsWithoutRef, type MouseEvent } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

type LinkPassthrough = Omit<ComponentPropsWithoutRef<typeof Link>, 'href' | 'children' | 'onClick'>

export interface NavItemProps extends LinkPassthrough {
  href: string
  label: string
  icon: LucideIcon
  active?: boolean
  onNavigate?: () => void
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void
}

const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar'

export const NavItem = forwardRef<HTMLAnchorElement, NavItemProps>(function NavItem(
  { href, label, icon: Icon, active = false, onNavigate, className, onClick, ...props },
  ref,
) {
  return (
    <Link
      ref={ref}
      href={href}
      {...props}
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) onNavigate?.()
      }}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={cn('shell-nav-row rounded-control', focusRing, className)}
    >
      <span
        aria-hidden="true"
        className={cn(
          'shell-nav-tile rounded-control',
          active ? 'bg-sidebar-primary text-primary-foreground' : 'bg-sidebar-accent text-sidebar-primary',
        )}
      >
        <Icon className="size-5" strokeWidth={1.75} />
      </span>
      <span className={cn('shell-nav-reveal type-nav-md whitespace-nowrap', active ? 'text-sidebar-primary' : 'text-sidebar-foreground')}>{label}</span>
    </Link>
  )
})

export interface ToolItemProps extends LinkPassthrough {
  href: string
  label: string
  icon: LucideIcon
  current?: boolean
  onNavigate?: () => void
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void
}

export const ToolItem = forwardRef<HTMLAnchorElement, ToolItemProps>(function ToolItem(
  { href, label, icon: Icon, current = false, onNavigate, className, onClick, ...props },
  ref,
) {
  return (
    <Link
      ref={ref}
      href={href}
      {...props}
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) onNavigate?.()
      }}
      aria-label={label}
      aria-current={current ? 'page' : undefined}
      className={cn(
        'shell-nav-tool rounded-control transition-colors',
        current ? 'bg-accent' : 'hover-fine:bg-sidebar-accent',
        focusRing,
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-5 shrink-0 text-sidebar-primary" strokeWidth={1.75} />
      <span className={cn('shell-nav-reveal type-nav-md whitespace-nowrap', current ? 'text-sidebar-primary' : 'text-sidebar-foreground')}>{label}</span>
    </Link>
  )
})
