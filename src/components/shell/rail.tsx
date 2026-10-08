'use client'

/**
 * A47 New Direction · Rail (Figma 24:621: Active = Home / Create / Explore / Library / None).
 * Goes to: src/components/shell/rail.tsx
 * Replaces: DashboardNav's collapsed state (w-20) on desktop.
 *
 * 88 wide, full height, 1 px right border, padding top 24 / bottom 16, gap 16, centred.
 * Order: A47 mark · › expand (36, round, sidebar/accent) · nav tiles (Home, Create + its tools,
 * (Explore), Library, Mission Control for staff) · usage bar (centred) · avatar.
 * "Mission Control" wraps to two centred lines under its tile. One line is wider than this column.
 * Create's tools (Fish, 30 Sep): Video, Image, Audio, Power as 36 × 36 icons right under the Create tile,
 * name on hover (tooltip) and as the accessible name.
 * Fits a 1280 × 720 screen (about 595 px of page): only the tiles scroll, and at 720 px tall or less the
 * gap is 12 and the top padding 16.
 * "› expands to Sidebar" (Figma). Omit `onExpand` to hide the ›, e.g. at 1024–1279 where the
 * Sidebar can't open (README › Responsive). TBC: whether › should still show there.
 */

import type { ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import { a47IconButton } from '@/components/creation/button-types'
import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'
import { cn } from '@/lib/utils'
import { NavItem, ToolItem } from './nav-item'
import { SHELL_TOOLS, isCreateNavItem, isNavActive, isToolActive, shellNavItems } from './shell-nav'
import { LOGO_SRC, UsageBalance, shellFocusRing } from './sidebar'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'

export interface RailProps {
  /** From useCreditBalance().usage (ENG-1142). null = loading. */
  usage: UsageSnapshot | null
  explore?: boolean
  /** Staff and allowlisted externals get Mission Control after Library. */
  isStaff?: boolean
  isExternal?: boolean
  /** Named showcase reviewers. Adds Showcase after Library. */
  showcaseReview?: boolean
  /** The account menu with a compact trigger: <AccountTrigger showName={false} … />. */
  account?: ReactNode
  onExpand?: () => void
  onNavigate?: () => void
  className?: string
}

export function Rail({ usage, explore = false, isStaff = false, isExternal = false, showcaseReview = false, account, onExpand, onNavigate, className }: RailProps) {
  const pathname = usePathname()

  return (
    <nav
      aria-label="Main navigation"
      className={cn(
        'flex h-full w-[88px] shrink-0 flex-col items-center gap-4 overflow-hidden border-r border-sidebar-border bg-sidebar pb-4 pt-6 [@media(max-height:720px)]:gap-3 [@media(max-height:720px)]:pt-4',
        className,
      )}
    >
      <Link href={DEFAULT_DASHBOARD_ROUTE} aria-label="A47 Media, Home" onClick={onNavigate} className={cn('shrink-0 rounded-control', shellFocusRing)}>
        {/* Figma Logo/A47 (20:20, 36 × 14.4, brand coral), cropped from the official two-tone lockup, not
            redrawn. In the 650 × 103 lockup the A47 glyphs span x 0.3–238.2, y 9.5–101.4 and "Media"
            starts at x 275. At 15.6 px high the glyphs are 36 px wide; the 36 × 14.4 window, nudged up
            1.2 px, shows exactly them. TBC: swap for an exported Logo/A47 SVG if Fish prefers a file. */}
        <span className="block h-[14.4px] w-9 overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LOGO_SRC} alt="" width={98} height={16} className="-mt-[1.2px] block h-[15.6px] w-auto max-w-none" />
        </span>
      </Link>

      {onExpand && (
        <Button
          type="button"
          size="icon"
          aria-label="Expand sidebar"
          onClick={onExpand}
          className={cn(a47IconButton({ style: 'light' }), 'shrink-0 bg-sidebar-accent hover:bg-sidebar-accent')}
        >
          <ChevronRight strokeWidth={1.75} aria-hidden="true" />
        </Button>
      )}

      {/* The only part that scrolls. py-1 leaves room for the focus rings. */}
      <div className="min-h-0 w-full flex-1 overflow-y-auto py-1">
        <ul role="list" className="flex flex-col items-center gap-4 [@media(max-height:720px)]:gap-3">
          {shellNavItems(explore, { isStaff, isExternal }, showcaseReview).map((item) => (
            <li key={item.href} className="flex flex-col items-center">
              <NavItem {...item} layout="tile" active={isNavActive(pathname, item.href)} onNavigate={onNavigate} />
              {isCreateNavItem(item) && (
                <TooltipProvider delayDuration={150}>
                  <ul role="list" aria-label="Create tools" className="mt-1 flex flex-col items-center">
                    {SHELL_TOOLS.map((tool) => (
                      <li key={tool.href}>
                        <ToolItem {...tool} layout="icon" current={isToolActive(pathname, tool.href)} onNavigate={onNavigate} />
                      </li>
                    ))}
                  </ul>
                </TooltipProvider>
              )}
            </li>
          ))}
        </ul>
      </div>

      <UsageBalance usage={usage} align="center" onNavigate={onNavigate} />
      {account}
    </nav>
  )
}
