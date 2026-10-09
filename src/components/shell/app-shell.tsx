'use client'

/**
 * A47 New Direction · App shell (Figma template 31:941 = Sidebar + Main) and the nav column of the
 * Studio shell (template 28:2 = Rail + create panel + stage; the panel/stage split is studio-shell.tsx).
 * Goes to: src/components/shell/app-shell.tsx
 * Used in: src/app/dashboard/layout.tsx, in place of <DashboardNav/> and today's padded <main>
 *          (snippet in CODE.md › Shell). The nav lives in the layout so it doesn't remount per route.
 *
 * Which nav (README › Layout, Responsive):
 *   variant "app"    (Home, Library, other pages without a create panel)
 *     ≥ 1280  Sidebar (216) with «. « collapses to Rail; the choice persists under the same
 *             localStorage key DashboardNav uses today, so a user's setting carries over.
 *     1024–1279  Rail, always ("Sidebar collapses to Rail on Home"). No › here (TBC).
 *   variant "studio" (/dashboard/ai-images, ai-videos, ai-audio, …: isCreateRoute)
 *     Rail (88) with ›. › expands to Sidebar for the session; « returns to Rail.
 *     TBC: push (drawn nowhere) vs overlay. This pushes: the panel stays 432 and the stage narrows.
 *   < 1024   not designed for 30 Sep. No nav column; `mobileHeader` (DashboardHeader) and the existing
 *            MobileTabBar (still rendered by the layout) carry on as today.
 *
 * Main:
 *   bleed = true   Home and the studios paint their own stage edge to edge (no padding at ≥ 1024).
 *   bleed = false  every other dashboard page keeps today's padding (px-6 py-5 at ≥ 1024).
 *   Below 1024 main keeps today's `px-3 py-4 sm:px-4 mobile-nav-clearance` either way.
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'
import { Rail } from './rail'
import { Sidebar } from './sidebar'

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
  /** Named showcase reviewers. Sidebar and Rail show Showcase after Library. */
  showcaseReview?: boolean
  /**
   * The account menu for each nav layout. The Sidebar shows avatar + name, the Rail the avatar only:
   *   renderAccount={(layout) => <DashboardAccountMenu … trigger={<AccountTrigger name={name} showName={layout === 'sidebar'} />} />}
   */
  renderAccount?: (layout: 'sidebar' | 'rail') => ReactNode
  /** DashboardHeader (it hides itself at ≥ 1024). */
  mobileHeader?: ReactNode
  /** ENG-1142 (b): the usage banner slot, under the header and above main. */
  banner?: ReactNode
  /** Home + studios: true. Everything else: false (see header). */
  bleed?: boolean
  children: ReactNode
  className?: string
}

/** Same key as src/components/dashboard/DashboardNav.tsx. */
const SIDEBAR_STORAGE_KEY = 'a47-dashboard-sidebar-collapsed'

function useStoredCollapsed(): [boolean, (next: boolean) => void] {
  const [collapsed, setCollapsed] = useState(false)

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true')
    } catch {
      // Private mode / blocked storage: fall back to expanded.
    }
  }, [])

  const update = useCallback((next: boolean) => {
    setCollapsed(next)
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
  renderAccount,
  mobileHeader,
  banner,
  bleed = false,
  children,
  className,
}: AppShellProps) {
  const [collapsed, setCollapsed] = useStoredCollapsed()
  const [studioExpanded, setStudioExpanded] = useState(false)

  const sidebar = (props: { className?: string; onCollapse?: () => void }) => (
    <Sidebar
      usage={usage}
      explore={explore}
      isStaff={isStaff}
      isExternal={isExternal}
      showcaseReview={showcaseReview}
      account={renderAccount?.('sidebar')}
      {...props}
    />
  )
  const rail = (props: { className?: string; onExpand?: () => void }) => (
    <Rail
      usage={usage}
      explore={explore}
      isStaff={isStaff}
      isExternal={isExternal}
      showcaseReview={showcaseReview}
      account={renderAccount?.('rail')}
      {...props}
    />
  )

  let nav: ReactNode
  if (variant === 'studio') {
    nav = studioExpanded
      ? sidebar({ onCollapse: () => setStudioExpanded(false) })
      : rail({ onExpand: () => setStudioExpanded(true) })
  } else if (collapsed) {
    nav = rail({ onExpand: () => setCollapsed(false) })
  } else {
    nav = (
      <>
        {sidebar({ className: 'hidden xl:flex', onCollapse: () => setCollapsed(true) })}
        {rail({ className: 'xl:hidden' })}
      </>
    )
  }

  return (
    <div className={cn('flex h-full w-full min-w-0', className)}>
      <div className="theme-creator theme-a47 hidden h-full shrink-0 lg:flex">{nav}</div>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {mobileHeader}
        {banner}
        <main
          id="main-content"
          className={cn(
            'mobile-nav-clearance min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-4',
            bleed ? 'lg:p-0' : 'lg:px-6 lg:py-5',
          )}
        >
          {children}
        </main>
      </div>
    </div>
  )
}
