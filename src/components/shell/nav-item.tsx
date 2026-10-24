'use client'

/**
 * A47 New Direction · Nav item (Figma 24:86).
 * Goes to: src/components/shell/nav-item.tsx
 * Replaces: the <Link> rows inside src/components/dashboard/NavSheetContent.tsx (desktop only;
 *           NavSheetContent stays for the phone sheet until phone is designed).
 *
 * Since 21 Oct 2026 the Sidebar is one nav for both states, so each item is one row whose label the nav
 * fades out when closed (`shell-nav-reveal`, globals.css › Block 4); the tile never moves. The link keeps
 * `aria-label` so the name survives the hidden label, and the Sidebar adds a tooltip when closed.
 * It forwards the ref and remaining props so that tooltip trigger can attach.
 * Nav item (row 48 high, full width): 44 tile + nav/md label. Every row uses it: Home, the four studios
 * (Video, Image, Audio, Power: Fish 23 Oct, no Create row and no smaller tool rows), Library, Showcase, Mission Control.
 *   - tile: 44 × 44, radius/control. Default = sidebar/accent tile + sidebar/primary icon.
 *     Active = sidebar/primary tile + text/on-action icon.
 *   - hover (Fish, 23 Oct): a non-active tile goes one step darker (sidebar/accent + 4% foreground), fading on
 *     --motion-fast, open or closed (globals.css › Block 4).
 *   - label: nav/md. Active = sidebar/primary, default = sidebar/foreground.
 *   - aria-current="page" on the active one (README › States).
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
