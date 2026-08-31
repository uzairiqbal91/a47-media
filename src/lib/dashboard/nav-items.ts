/**
 * Dashboard navigation — plain data, no React.
 *
 * Lives here rather than inside `NavSheetContent` (a `'use client'` module) so server-side
 * consumers such as static Help content can read the live nav without dragging a client component
 * across the boundary.
 *
 * Two-tier persona model (dashboard-consolidation, Jul 2026):
 *   - Every user sees `navItems`.
 *   - Staff additionally see `staffOnlyNavItems`, keyed on `is_staff` ALONE, independent of the
 *     dormant `full_platform_access` flag.
 */
import {
  AudioLines,
  HelpCircle,
  House,
  ImageIcon,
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
  { label: 'Image', href: '/dashboard/ai-images', icon: ImageIcon },
  { label: 'Video', href: '/dashboard/ai-videos', icon: Sparkles },
  { label: 'Voice', href: '/dashboard/ai-voice', icon: AudioLines },
  { label: 'Library', href: '/dashboard/library', icon: Library },
]

export const accountMenuItems = [
  { label: 'Settings', href: '/dashboard/settings', icon: Settings },
  { label: 'Help & docs', href: '/dashboard/help', icon: HelpCircle },
] as const

/** Staff-only nav entries — appended to the visible list when `isStaff` is true. */
export const staffOnlyNavItems: readonly NavItem[] = [
  { label: 'Mission Control', href: '/mission-control', icon: LayoutDashboard },
]

/**
 * Home, Library and — for staff — Mission Control stay within thumb reach; creation tools live in
 * More.
 *
 * Mission Control was pinned by ENG-436. It used to sit in the More sheet, which is two taps from
 * anywhere and three from inside a client's workspace, and a staff phone user's whole loop is
 * "launchpad → client → back to the launchpad". `partitionNavItems` drops staff entries for
 * non-staff before this list is applied, so a non-staff user still gets exactly two pinned tabs —
 * this is not a third tab for them.
 *
 * The bar is ONE shared component, so the `/dashboard` shell gains the same pinned tab for staff.
 * That is intended, not a side effect: two shells disagreeing about where Mission Control lives is
 * the thing that made it feel like a separate product.
 */
export const PINNED_NAV_HREFS: readonly string[] = [
  '/dashboard',
  '/dashboard/library',
  '/mission-control',
]

export function partitionNavItems(isStaff: boolean): {
  pinned: NavItem[]
  overflow: NavItem[]
} {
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
