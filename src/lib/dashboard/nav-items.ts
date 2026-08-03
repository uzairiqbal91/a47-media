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
  type LucideIcon,
} from 'lucide-react'

export interface NavItem {
  label: string
  href: string
  icon: LucideIcon
}

/**
 * The public creator sidebar — five AI tools + Settings, shown to EVERY user
 * (staff and non-staff alike). `full_platform_access` no longer gates nav.
 */
export const navItems: readonly NavItem[] = [
  { label: 'AI Videos', href: '/dashboard/ai-videos', icon: Sparkles },
  { label: 'AI Images', href: '/dashboard/ai-images', icon: ImageIcon },
  { label: 'AI Avatars', href: '/dashboard/ai-avatars', icon: UserSquare },
  { label: 'AI Voice', href: '/dashboard/ai-voice', icon: AudioLines },
  { label: 'Story Studio', href: '/dashboard/story-studio', icon: Clapperboard },
  { label: 'Reels', href: '/dashboard/reels', icon: Film },
  { label: 'Settings', href: '/dashboard/settings', icon: Settings },
]

/** Staff-only nav entries — appended to the visible list when `isStaff` is true. */
export const staffOnlyNavItems: readonly NavItem[] = [
  { label: 'Mission Control', href: '/mission-control', icon: LayoutDashboard },
]
