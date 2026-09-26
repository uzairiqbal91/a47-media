/**
 * A47 New Direction · shell navigation data and helpers (plain module, no React).
 * Goes to: src/components/shell/shell-nav.ts
 *
 * Reuses the app's own nav model (src/lib/dashboard/nav-items.ts, routes.ts) so hrefs and the
 * active-route rule stay in one place.
 *
 * Deliberate difference from today's DashboardNav: Mission Control is NOT in this nav, for staff
 * either. Figma › Sidebar: "Mission Control never appears here", and CLAUDE.md rule 7 keeps the
 * Mission Control audience out of Create screens. Today staff get it via navItemsForRole(true).
 * TBC (Ken/Fish): where staff reach Mission Control from once this ships (mobile "More" tab still has it).
 */

import { Compass, Image as ImageIcon, Music, SquarePlay, type LucideIcon } from 'lucide-react'
import { navItems } from '@/lib/dashboard/nav-items'
import { isDashboardRouteActive } from '@/lib/dashboard/routes'

export type ShellNavEntry = {
  label: string
  href: string
  /**
   * TBC (assets): Figma's nav icons are Fish's Streamline picks (Icon/nav/home 18:231, create 18:235,
   * explore 18:238, library 18:241; 20 px, filled). They aren't in the repo yet. Until they're exported
   * from Figma as SVG, these are the app's current lucide icons (House, Sparkles, Library) + Compass.
   * The tools use the 24 / 1.75 stroke set, which lucide matches closely (strokeWidth 1.75).
   */
  icon: LucideIcon
}

/** TBC: Explore's route. The thin-Explore call is open (README open question 1); off by default. */
export const EXPLORE_HREF = '/dashboard/explore'

/** Home, Create, (Explore), Library, in the Figma order. */
export function shellNavItems(explore = false): ShellNavEntry[] {
  const items: ShellNavEntry[] = navItems.map(({ label, href, icon }) => ({ label, href, icon }))
  if (!explore) return items
  const createIndex = items.findIndex((item) => item.href === '/dashboard/ai-images')
  items.splice(createIndex + 1, 0, { label: 'Explore', href: EXPLORE_HREF, icon: Compass })
  return items
}

/** Sidebar TOOLS: each opens that studio. Same routes as DashboardCreatorHome's STUDIO_ROUTES. */
export const SHELL_TOOLS: readonly ShellNavEntry[] = [
  { label: 'Video', href: '/dashboard/ai-videos', icon: SquarePlay },
  { label: 'Image', href: '/dashboard/ai-images', icon: ImageIcon },
  { label: 'Audio', href: '/dashboard/ai-audio', icon: Music },
]

export function isNavActive(pathname: string | null, href: string): boolean {
  return isDashboardRouteActive(pathname, href)
}

/** A tool is "current" only on its own studio (Create stays active on all three). */
export function isToolActive(pathname: string | null, href: string): boolean {
  return Boolean(pathname && (pathname === href || pathname.startsWith(`${href}/`)))
}

/** Same format as DashboardNav today. TBC: dedupe into src/lib/credits once both navs don't coexist. */
const creditFormatter = new Intl.NumberFormat(typeof navigator !== 'undefined' ? navigator.language : 'en-US')

export function formatCredits(balance: number | null): string {
  if (balance === null) return '—'
  return creditFormatter.format(Math.max(0, balance))
}

export const BILLING_HREF = '/dashboard/settings?tab=billing'
export const SETTINGS_HREF = '/dashboard/settings'
