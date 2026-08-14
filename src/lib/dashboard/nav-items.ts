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
  Sparkles,
  ImageIcon,
  Clapperboard,
  Film,
  Settings,
  UserSquare,
  LayoutDashboard,
  AudioLines,
  HelpCircle,
  type LucideIcon,
} from 'lucide-react'

export interface NavItem {
  label: string
  href: string
  icon: LucideIcon
}

/**
 * The public creator sidebar — five AI tools + Settings + Help, shown to EVERY user
 * (staff and non-staff alike). `full_platform_access` no longer gates nav.
 *
 * Help joined this list for the mobile tab bar's More sheet (ENG-303). It was a
 * hardcoded card inside `NavSheetContent` before that, which meant partitioning this
 * list into pinned/overflow would have silently dropped a required destination.
 */
export const navItems: readonly NavItem[] = [
  { label: 'AI Videos', href: '/dashboard/ai-videos', icon: Sparkles },
  { label: 'AI Images', href: '/dashboard/ai-images', icon: ImageIcon },
  { label: 'AI Avatars', href: '/dashboard/ai-avatars', icon: UserSquare },
  { label: 'AI Voice', href: '/dashboard/ai-voice', icon: AudioLines },
  { label: 'Story Studio', href: '/dashboard/story-studio', icon: Clapperboard },
  { label: 'Reels', href: '/dashboard/reels', icon: Film },
  { label: 'Settings', href: '/dashboard/settings', icon: Settings },
  { label: 'Help', href: '/dashboard/help', icon: HelpCircle },
]

/** Staff-only nav entries — appended to the visible list when `isStaff` is true. */
export const staffOnlyNavItems: readonly NavItem[] = [
  { label: 'Mission Control', href: '/mission-control', icon: LayoutDashboard },
]

/**
 * The four tools pinned to the mobile bottom tab bar, in bar order. Everything else
 * — Story Studio, Reels, Settings, Help, and Mission Control for staff — falls
 * through to the More sheet. Story Studio and Reels sit behind More by design: on a
 * phone they are watch-and-manage surfaces, not the tools a phone user reaches for.
 */
export const PINNED_NAV_HREFS: readonly string[] = [
  '/dashboard/ai-videos',
  '/dashboard/ai-images',
  '/dashboard/ai-avatars',
  '/dashboard/ai-voice',
]

/**
 * Splits the live nav into the tab bar's two halves. Deriving both from `navItems`
 * rather than restating them keeps this module the single source of destinations —
 * a second hardcoded list is how a new section ends up reachable from one nav
 * surface and invisible in the other.
 */
export function partitionNavItems(isStaff: boolean): {
  pinned: NavItem[]
  overflow: NavItem[]
} {
  const all = isStaff ? [...navItems, ...staffOnlyNavItems] : [...navItems]

  return {
    // Ordered by PINNED_NAV_HREFS, not by nav order, so the bar's layout is owned here.
    pinned: PINNED_NAV_HREFS.map((href) => all.find((item) => item.href === href)).filter(
      (item): item is NavItem => item !== undefined
    ),
    overflow: all.filter((item) => !PINNED_NAV_HREFS.includes(item.href)),
  }
}
