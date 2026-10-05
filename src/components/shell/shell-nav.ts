/**
 * A47 New Direction · shell navigation data and helpers (plain module, no React).
 * Goes to: src/components/shell/shell-nav.ts
 *
 * Reuses the app's own nav model (src/lib/dashboard/nav-items.ts, routes.ts) so hrefs and the
 * active-route rule stay in one place. Staff and an allowlisted external get Mission Control
 * after Library, the same item navItemsForRole appends. Active state uses isDashboardRouteActive,
 * so /mission-control and its children highlight and /w/* does not (that extra match is mobile-tab-only).
 */

import { Compass, Image as ImageIcon, Music, SquarePlay, Workflow, type LucideIcon } from 'lucide-react'
import { navItemsForRole } from '@/lib/dashboard/nav-items'
import { isCreateRoute, isDashboardRouteActive } from '@/lib/dashboard/routes'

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

/** Home, Create, (Explore), Library, and Mission Control for staff or an allowlisted external. */
export function shellNavItems(
  explore = false,
  role: boolean | { isStaff?: boolean; isExternal?: boolean } = {},
): ShellNavEntry[] {
  const flags = typeof role === 'boolean' ? { isStaff: role } : role
  const items: ShellNavEntry[] = navItemsForRole(Boolean(flags.isStaff), Boolean(flags.isExternal)).map(
    ({ label, href, icon }) => ({ label, href, icon }),
  )
  if (!explore) return items
  const createIndex = items.findIndex(isCreateNavItem)
  items.splice(createIndex + 1, 0, { label: 'Explore', href: EXPLORE_HREF, icon: Compass })
  return items
}

/** The Create item: its tools nest under it in the Sidebar and the Rail. */
export function isCreateNavItem(item: ShellNavEntry): boolean {
  return isCreateRoute(item.href)
}

/**
 * Create's tools: each opens that studio. They sit under Create in the Sidebar (rows) and the Rail
 * (icons, name on hover). Fish, 30 Sep: always open, in the media-tab order Video / Image / Audio /
 * Power (decisions.md, 29 Sep). Power is the only desktop link to Power Studio: the studio pills
 * (CreationModeNav) are phone only. TBC (Fish): Power's icon; lucide Workflow stands in for the canvas.
 */
export const SHELL_TOOLS: readonly ShellNavEntry[] = [
  { label: 'Video', href: '/dashboard/ai-videos', icon: SquarePlay },
  { label: 'Image', href: '/dashboard/ai-images', icon: ImageIcon },
  { label: 'Audio', href: '/dashboard/ai-audio', icon: Music },
  { label: 'Power', href: '/dashboard/power-studio', icon: Workflow },
]

export function isNavActive(pathname: string | null, href: string): boolean {
  return isDashboardRouteActive(pathname, href)
}

/** A tool is "current" only on its own studio and its sub-pages (Create stays active on all four). */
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
