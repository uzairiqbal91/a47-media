/**
 * Dashboard navigation — plain data, no React.
 *
 * Lives here rather than inside `NavSheetContent` (a `'use client'` module) so server-side
 * consumers can read the live nav without dragging a client component across the boundary.
 *
 * Two-tier persona model (dashboard-consolidation, Jul 2026):
 *   - Every user sees `navItems`.
 *   - Staff additionally see `staffOnlyNavItems`, keyed on `is_staff` ALONE, independent of the
 *     dormant `full_platform_access` flag.
 */
import {
  HelpCircle,
  House,
  LayoutDashboard,
  Library,
  Settings,
  Sparkles,
  type LucideIcon,
} from 'lucide-react'

export interface NavItem {
  label: string
  href: string
  icon: LucideIcon
}

/**
 * The public creator sidebar, shown to every user (staff and non-staff alike).
 */
export const navItems: readonly NavItem[] = [
  { label: 'Home', href: '/dashboard', icon: House },
  { label: 'Create', href: '/dashboard/ai-images', icon: Sparkles },
  { label: 'Library', href: '/dashboard/library', icon: Library },
]

export const accountMenuItems = [
  { label: 'Settings', href: '/dashboard/settings', icon: Settings },
  { label: 'Help Center', href: '/dashboard/help', icon: HelpCircle },
] as const

/** Staff-only nav entries — appended to the visible list when `isStaff` is true. */
export const staffOnlyNavItems: readonly NavItem[] = [
  { label: 'Mission Control', href: '/mission-control', icon: LayoutDashboard },
]

/** The direct destinations pinned ahead of the fourth, More tab on mobile. */
export const PINNED_NAV_HREFS: readonly string[] = [
  '/dashboard',
  '/dashboard/ai-images',
  '/dashboard/library',
]

export function partitionNavItems(isStaff: boolean): {
  pinned: NavItem[]
  overflow: NavItem[]
} {
  // Account destinations remain in the account menu. More is reserved for the
  // staff-only workbench destination, rather than duplicating Settings and Help.
  const all = isStaff ? [...navItems, ...staffOnlyNavItems] : [...navItems]

  return {
    pinned: PINNED_NAV_HREFS.map((href) => all.find((item) => item.href === href)).filter(
      (item): item is NavItem => item !== undefined
    ),
    overflow: all.filter((item) => !PINNED_NAV_HREFS.includes(item.href)),
  }
}

/**
 * Is the Mission Control TAB the active one?
 *
 * Deliberately local to the tab bar rather than folded into the shared `isDashboardRouteActive`.
 * The tab covers two route trees — `/mission-control/*` and `/w/*` — because from a phone the
 * launchpad and the client workspace you launched into are one place: a tab that goes dark the
 * moment you arrive somewhere reads as "you have left the app".
 *
 * `/w/*` is NOT a Mission Control route in any other sense, so teaching the generic matcher about it
 * would light the desktop sidebar's Mission Control entry on every workspace page too. Keeping the
 * rule here is what confines the change to the bar.
 */
export function isMissionControlTabActive(pathname: string | null): boolean {
  if (!pathname) return false
  return (
    pathname === '/mission-control' ||
    pathname.startsWith('/mission-control/') ||
    pathname === '/w' ||
    pathname.startsWith('/w/')
  )
}
