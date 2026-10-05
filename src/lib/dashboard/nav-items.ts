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

/** Live workbench — staff and allowlisted clients only. */
export const MISSION_CONTROL_HREF = '/mission-control'

/** Fish's public preview — everyone else who clicks Mission Control (ENG-950). */
export const FOR_BUSINESS_MISSION_CONTROL_HREF = '/for-business/mission-control'

/** The live Mission Control destination used for staff. */
const staffMissionControlNavItem: NavItem = {
  label: 'Mission Control',
  href: MISSION_CONTROL_HREF,
  icon: LayoutDashboard,
}

const previewMissionControlNavItem: NavItem = {
  label: 'Mission Control',
  href: FOR_BUSINESS_MISSION_CONTROL_HREF,
  icon: LayoutDashboard,
}

export function missionControlHref(isStaff: boolean, isExternal: boolean = false): string {
  return isStaff || isExternal ? MISSION_CONTROL_HREF : FOR_BUSINESS_MISSION_CONTROL_HREF
}

/** The single role-aware primary-navigation model consumed by desktop and mobile chrome.
 * Staff and allowlisted clients open the workbench. Everyone else opens Fish's preview. */
export function navItemsForRole(isStaff: boolean, isExternal: boolean = false): readonly NavItem[] {
  const missionControl =
    isStaff || isExternal ? staffMissionControlNavItem : previewMissionControlNavItem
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

export function partitionNavItems(isStaff: boolean, isExternal: boolean = false): {
  pinned: NavItem[]
  overflow: NavItem[]
} {
  // Account destinations remain in the account menu. More holds Mission Control
  // for everyone: workbench for staff/allowlisted, Fish preview for everyone else.
  const all = navItemsForRole(isStaff, isExternal)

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
    pathname === MISSION_CONTROL_HREF ||
    pathname.startsWith(`${MISSION_CONTROL_HREF}/`) ||
    pathname === FOR_BUSINESS_MISSION_CONTROL_HREF ||
    pathname.startsWith(`${FOR_BUSINESS_MISSION_CONTROL_HREF}/`) ||
    pathname === '/w' ||
    pathname.startsWith('/w/')
  )
}
