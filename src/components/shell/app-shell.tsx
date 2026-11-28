'use client'

/**
 * A47 New Direction · App shell (Figma template 31:941 = Sidebar + Main) and the nav column of the
 * Studio shell (template 28:2 = Sidebar, closed + create panel + stage; the panel/stage split is studio-shell.tsx).
 * Goes to: src/components/shell/app-shell.tsx
 * Used in: src/app/dashboard/layout.tsx, in place of <DashboardNav/> and today's padded <main>
 *          (snippet in CODE.md › Shell). The nav lives in the layout so it doesn't remount per route.
 *
 * One Sidebar, two states (since 21 Oct 2026; before, a separate Rail was swapped in):
 *   variant "app"    (Home, Library, other pages without a create panel)
 *     ≥ 1280  Sidebar open (216) with «. « closes it to 72; the choice persists under the same
 *             localStorage key DashboardNav uses today, so a user's setting carries over.
 *     1024–1279  closed, always ("Sidebar collapses to Rail on Home"). No expand here (TBC); globals.css
 *             forces the closed look for this variant below 1280 whatever is stored.
 *   variant "studio" (/dashboard/ai-images, ai-videos, ai-audio, …: isCreateRoute)
 *     closed (72) by default; the logo cell opens it for the session; « closes it again.
 *     TBC: push (drawn nowhere) vs overlay. This pushes: the panel stays 432 and the stage narrows.
 *   < 1024   not designed for 30 Sep. No nav column; `mobileHeader` (DashboardHeader) and the existing
 *            MobileTabBar (still rendered by the layout) carry on as today.
 *
 * Main:
 *   bleed = true   Home and the studios paint their own stage edge to edge (no padding at ≥ 1024).
 *   bleed = false  every other dashboard page keeps today's padding (px-6 py-5 at ≥ 1024).
 *   Below 1024 main keeps today's `px-3 py-4 sm:px-4 mobile-nav-clearance` either way.
 *
 * Motion (design system D8, globals.css › Block 4): the nav's width moves on --motion-base / --ease-out
 * and main follows (it is flex-1); the tiles never move, the labels fade on --motion-fast under the moving
 * edge, the tools slide under Create. Transitions only run once `animate` is on, two frames after the
 * stored state has painted, so a page load never animates (a click before that still does).
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'
import { Sidebar, type SidebarProps } from './sidebar'

export type ShellVariant = 'app' | 'studio'

export interface AppShellProps {
  variant: ShellVariant
  /** From useCreditBalance().usage (ENG-1142): the weekly usage bar. */
  usage: UsageSnapshot | null
  /** Figma "Explore" switch. Off for 30 Sep (README open question 1). */
  explore?: boolean
  /** Staff and allowlisted externals see Mission Control in the sidebar. */
  isStaff?: boolean
  isExternal?: boolean
  /** Named showcase reviewers. Sidebar shows Showcase after Library. */
  showcaseReview?: boolean
  /** ENG-2142: the Mission Control role the server read; the Brands row needs it known. */
  capabilityKind?: 'none' | 'staff' | 'external' | 'unknown'
  /**
   * The account menu. One nav now, so the layout is always 'sidebar' (the name beside the avatar fades out
   * when the nav is closed); 'rail' stays in the type for callers written for the old two-nav shell:
   *   renderAccount={(layout) => <DashboardAccountMenu … trigger={<AccountTrigger name={name} showName={layout === 'sidebar'} />} />}
   */
  renderAccount?: (layout: 'sidebar' | 'rail') => ReactNode
  /** DashboardHeader (it hides itself at ≥ 1024). */
  mobileHeader?: ReactNode
  /** ENG-1142 (b): the usage banner slot, under the header and above main. */
  banner?: ReactNode
  /** Home + studios: true. Everything else: false (see header). */
  bleed?: boolean
  /** ENG-1486 — `none`: main carries no padding at any width; pages that bring their own (Mission Control) use it. */
  padding?: 'default' | 'none'
  /**
   * ENG-1486 — false: main does not reserve the phone tab bar, because the page's own scroll regions
   * already do (the workspace layout's page column and its phone chat column). Reserving it twice leaves
   * a dead band one bar tall at the bottom of the screen.
   */
  mobileNavClearance?: boolean
  /** ENG-1486 — extra nav rows under the items; see `SidebarProps.renderExtra`. */
  renderExtra?: SidebarProps['renderExtra']
  /** ENG-1486 — see `SidebarProps.product`. */
  product?: SidebarProps['product']
  productSubtitle?: string
  children: ReactNode
  className?: string
}

/** Same key as src/components/dashboard/DashboardNav.tsx. */
const SIDEBAR_STORAGE_KEY = 'a47-dashboard-sidebar-collapsed'

/** Set by the dashboard layout boot script so the closed nav paints before React hydrates. */
const SIDEBAR_COLLAPSED_ATTR = 'data-sidebar-collapsed'

function readStoredCollapsed() {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function syncCollapsedAttribute(collapsed: boolean) {
  if (collapsed) document.documentElement.setAttribute(SIDEBAR_COLLAPSED_ATTR, 'true')
  else document.documentElement.removeAttribute(SIDEBAR_COLLAPSED_ATTR)
}

function useStoredCollapsed(): [boolean, (next: boolean) => void] {
  const [collapsed, setCollapsed] = useState(false)

  useEffect(() => {
    const stored = readStoredCollapsed()
    setCollapsed(stored)
    syncCollapsedAttribute(stored)
  }, [])

  const update = useCallback((next: boolean) => {
    setCollapsed(next)
    syncCollapsedAttribute(next)
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next))
    } catch {
      // Not persisted; the in-memory state still applies.
    }
  }, [])

  return [collapsed, update]
}

export function AppShell({
  variant,
  usage,
  explore = false,
  isStaff = false,
  isExternal = false,
  showcaseReview = false,
  capabilityKind,
  renderAccount,
  mobileHeader,
  banner,
  bleed = false,
  padding = 'default',
  mobileNavClearance = true,
  renderExtra,
  product,
  productSubtitle,
  children,
  className,
}: AppShellProps) {
  const [collapsed, setCollapsed] = useStoredCollapsed()
  const [studioExpanded, setStudioExpanded] = useState(false)
  const open = variant === 'studio' ? studioExpanded : !collapsed

  // Transitions are off until the stored state has painted (two frames after mount), so the nav
  // never animates into place on load. A click before that still animates: toggle turns it on.
  const [animate, setAnimate] = useState(false)
  useEffect(() => {
    let inner = 0
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setAnimate(true))
    })
    return () => {
      cancelAnimationFrame(outer)
      cancelAnimationFrame(inner)
    }
  }, [])
  const toggle = useCallback(
    (next: boolean) => {
      setAnimate(true)
      if (variant === 'studio') setStudioExpanded(next)
      else setCollapsed(!next)
    },
    [variant, setCollapsed],
  )

  return (
    <div className={cn('flex h-full w-full min-w-0', className)}>
      <div className="theme-creator hidden h-full shrink-0 lg:flex">
        <Sidebar
          usage={usage}
          explore={explore}
          isStaff={isStaff}
          isExternal={isExternal}
          showcaseReview={showcaseReview}
          capabilityKind={capabilityKind}
          account={renderAccount?.('sidebar')}
          open={open}
          onToggle={toggle}
          variant={variant}
          animate={animate}
          renderExtra={renderExtra}
          product={product}
          productSubtitle={productSubtitle}
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {mobileHeader}
        {banner}
        <main
          id="main-content"
          className={cn(
            'min-h-0 flex-1 overflow-y-auto',
            mobileNavClearance && 'mobile-nav-clearance',
            padding === 'none' ? null : 'px-3 py-4 sm:px-4',
            padding === 'none' ? null : bleed ? 'lg:p-0' : 'lg:px-6 lg:py-5',
          )}
        >
          {children}
        </main>
      </div>
    </div>
  )
}
