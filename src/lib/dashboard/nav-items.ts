/**
 * Dashboard navigation — plain data, no React.
 *
 * Lives here rather than inside `NavSheetContent` (a `'use client'` module) so server-side
 * consumers — notably the Help Assistant's prompt assembly in `src/lib/help/knowledge-facts.ts`
 * — can read the live nav without dragging a client component across the boundary.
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

/** The creator tools remain available directly on mobile; staff reach Mission Control via More. */
export const PINNED_NAV_HREFS: readonly string[] = [
  '/dashboard/ai-videos',
  '/dashboard/ai-images',
  '/dashboard/ai-voice',
  '/dashboard/library',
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
