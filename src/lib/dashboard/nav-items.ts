/**
 * Dashboard navigation — plain data, no React.
 *
 * Lives here rather than inside `NavSheetContent` (a `'use client'` module) so server-side
 * consumers can read the live nav without dragging a client component across the boundary.
 *
 * Role-aware navigation keeps the shared creator rows intact while giving Mission Control a
 * role-correct destination.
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
  badge?: 'Coming Soon'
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

/** The live Mission Control destination used for staff. */
const staffMissionControlNavItem: NavItem = {
  label: 'Mission Control',
  href: '/mission-control',
  icon: LayoutDashboard,
}

/** The single role-aware primary-navigation model consumed by desktop and mobile chrome. */
export function navItemsForRole(isStaff: boolean): readonly NavItem[] {
  const missionControl = isStaff
    ? staffMissionControlNavItem
    : {
        label: 'Mission Control',
        href: '/mission-control/preview',
        icon: LayoutDashboard,
        badge: 'Coming Soon' as const,
      }

  return [...navItems, missionControl]
}

/** Staff-only contextual navigation retained for help content. */
export const staffOnlyNavItems: readonly NavItem[] = [staffMissionControlNavItem]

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
  // Account destinations remain in the account menu. More holds Mission Control
  // for both roles, rather than duplicating Settings and Help.
  const all = navItemsForRole(isStaff)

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
