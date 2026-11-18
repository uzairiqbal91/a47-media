/**
 * A47 New Direction · shell navigation data and helpers (plain module, no React).
 * Goes to: src/components/shell/shell-nav.ts
 *
 * Reuses the app's own nav model (src/lib/dashboard/nav-items.ts, routes.ts) so hrefs and the
 * active-route rule stay in one place. Staff and an allowlisted external get Mission Control
 * after Library, the same item navItemsForRole appends. Active state uses isDashboardRouteActive,
 * so /mission-control and its children highlight and /w/* does not (that extra match is mobile-tab-only).
 */

import { Clapperboard, Compass, GalleryHorizontalEnd, Image as ImageIcon, Music, SquarePlay, Store, Workflow, type LucideIcon } from 'lucide-react'
import { navItemsForRole } from '@/lib/dashboard/nav-items'
import { SHOWCASE_REVIEW_HREF } from '@/lib/dashboard/showcase-reviewers'
import { isCreateRoute, isDashboardRouteActive } from '@/lib/dashboard/routes'
import type { McCapabilities } from '@/lib/workspace/mc-capabilities'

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

/** The staff page behind a47media.com/showcase (ENG-1783): add, edit, hide, reorder and star its pieces. */
export const WEBSITE_SHOWCASE_HREF = '/internal/portfolio'

/** ENG-2108 / ENG-2142: a customer's brands, made in chat (or the prompt to make the first one). */
export const BRANDS_HREF = '/dashboard/brands'

/** Who the nav is for: staff, and the Mission Control role the server read (`getMcCapabilities`). */
export type ShellNavRole = { isStaff?: boolean; isExternal?: boolean; capabilityKind?: McCapabilities['kind'] }

/**
 * ENG-2142 — the one rule for the Brands row, desktop and phone alike: everyone but staff, brands or not,
 * invited clients included (Andre, 18 Nov), and only once the role is known. A failed role read
 * ('unknown', or none passed) hides the row rather than guessing.
 */
export function showsBrandsRow(role: ShellNavRole): boolean {
  return !role.isStaff && (role.capabilityKind === 'none' || role.capabilityKind === 'external')
}

/** TBC: Explore's route. The thin-Explore call is open (README open question 1); off by default. */
export const EXPLORE_HREF = '/dashboard/explore'

/**
 * Home, Video, Image, Audio, Power, (Explore), Library, Showcase for the named reviewers, Website showcase for staff, and Mission Control for staff or
 * an allowlisted external. Fish, 23 Oct: no Create row; the four studios are rows of their own, the same size as Home
 * and Library (navItemsForRole's Create entry is replaced here; the phone tab bar keeps it).
 */
export function shellNavItems(
  explore = false,
  role: boolean | ShellNavRole = {},
  showcaseReview = false,
): ShellNavEntry[] {
  const flags = typeof role === 'boolean' ? { isStaff: role } : role
  const items: ShellNavEntry[] = navItemsForRole(Boolean(flags.isStaff), Boolean(flags.isExternal)).map(
    ({ label, href, icon }) => ({ label, href, icon }),
  )
  const createIndex = items.findIndex(isCreateNavItem)
  if (createIndex >= 0) items.splice(createIndex, 1, ...SHELL_TOOLS)
  if (showcaseReview) {
    const libraryIndex = items.findIndex((item) => item.href === '/dashboard/library')
    items.splice(libraryIndex + 1, 0, { label: 'Showcase', href: SHOWCASE_REVIEW_HREF, icon: Clapperboard })
    // Staff only, right after Showcase review (Andre, 29 Oct, ENG-1783); the page checks staff itself too.
    if (flags.isStaff) items.splice(libraryIndex + 2, 0, { label: 'Website showcase', href: WEBSITE_SHOWCASE_HREF, icon: GalleryHorizontalEnd })
  }
  // ENG-2142: right after Library (`showsBrandsRow`). Added last, so it stays directly under Library even for
  // a showcase reviewer.
  if (showsBrandsRow(flags)) {
    const libraryIndex = items.findIndex((item) => item.href === '/dashboard/library')
    items.splice(libraryIndex + 1, 0, { label: 'Brands', href: BRANDS_HREF, icon: Store })
  }
  if (!explore) return items
  const afterTools = items.findIndex((item) => item.href === SHELL_TOOLS[SHELL_TOOLS.length - 1].href) + 1
  items.splice(afterTools, 0, { label: 'Explore', href: EXPLORE_HREF, icon: Compass })
  return items
}

/** navItemsForRole's Create item. The shell replaces it with SHELL_TOOLS (see shellNavItems). */
export function isCreateNavItem(item: ShellNavEntry): boolean {
  return isCreateRoute(item.href)
}

/**
 * The four studios: each opens its studio, as a nav row of its own right after Home (Fish, 23 Oct), in the
 * media-tab order Video / Image / Audio / Power (decisions.md, 29 Sep). Power is the only desktop link to Power Studio: the studio pills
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

/** A studio row is current only on its own studio and its sub-pages. */
export function isToolActive(pathname: string | null, href: string): boolean {
  return Boolean(pathname && (pathname === href || pathname.startsWith(`${href}/`)))
}

export const SETTINGS_HREF = '/dashboard/settings'
