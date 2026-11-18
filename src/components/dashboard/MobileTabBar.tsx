'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { MoreHorizontal, Store } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  isMissionControlTabActive,
  partitionNavItems,
  type NavItem,
} from '@/lib/dashboard/nav-items'
import { isDashboardRouteActive } from '@/lib/dashboard/routes'
import { BRANDS_HREF, showsBrandsRow } from '@/components/shell/shell-nav'
import type { McCapabilities } from '@/lib/workspace/mc-capabilities'
import { isOAuthCallbackRoute } from '@/lib/dashboard/mobile-chrome'
import { BottomSheet } from '@/components/dashboard/BottomSheet'
import { PlainButton } from '@/components/ui/plain-button'

interface MobileTabBarProps {
  isStaff?: boolean
  /** ENG-885: External users can access Mission Control too. */
  isExternal?: boolean
  /** ENG-2142: the Mission Control role the server read; the Brands row needs it known. */
  capabilityKind?: McCapabilities['kind']
}

function isRouteActive(pathname: string | null, href: string): boolean {
  // The Mission Control tab also covers `/w/*` (ENG-436): from a phone, the launchpad and the client
  // workspace you launched into are one place. The rule lives in `nav-items.ts` rather than in the
  // shared `isDashboardRouteActive`, so the desktop sidebar's highlighting is untouched.
  if (href === '/mission-control' || href === '/mission-control/preview') {
    return isMissionControlTabActive(pathname)
  }
  return isDashboardRouteActive(pathname, href)
}

/** Shared shape for the direct tabs and the More trigger, so the row stays even. */
const TAB_CLASS =
  'relative flex h-full min-h-[44px] min-w-[44px] flex-1 flex-col items-center justify-center gap-1 px-1 type-micro transition-colors'

/**
 * The product's mobile navigation below `lg` — Home and Library, with creation tools in More.
 *
 * `fixed`, and rendered outside the dashboard shell's `flex h-screen` row (KTD1).
 * A static or sticky sibling of `<main>` becomes a horizontal flex item there and
 * eats a whole column — a bug this repo has already shipped once
 * (docs/solutions/ui-bugs/mobile-sidebar-blank-column-flex-layout.md).
 *
 * Takes the sidebar's `z-40` slot: it is the sidebar's mobile
 * counterpart and the two never render together.
 */
export function MobileTabBar({ isStaff = false, isExternal = false, capabilityKind }: MobileTabBarProps) {
  const pathname = usePathname()
  const [moreOpen, setMoreOpen] = useState(false)
  const moreTriggerRef = useRef<HTMLButtonElement>(null)
  const partitioned = partitionNavItems(isStaff, isExternal)
  const pinned = partitioned.pinned
  // ENG-2142: the same Brands row, by the same rule, as the desktop sidebar.
  const overflow = showsBrandsRow({ isStaff, capabilityKind })
    ? [{ label: 'Brands', href: BRANDS_HREF, icon: Store }, ...partitioned.overflow]
    : partitioned.overflow

  // Close More when the route changes — a tap inside the sheet navigates, and a
  // sheet still open over the destination reads as a stuck overlay.
  useEffect(() => {
    setMoreOpen(false)
  }, [pathname])

  if (isOAuthCallbackRoute(pathname)) return null

  // More is "active" whenever the current route is ANY of its destinations. The
  // per-item check only ever compares one href, so it has no notion of a
  // compound destination and would leave the bar showing nothing selected.
  const moreActive = overflow.some((item) => isRouteActive(pathname, item.href))

  return (
    <>
      <nav
        role="navigation"
        aria-label="Primary"
        // `h-16` on the row + the safe-area inset below it is exactly the
        // `--mobile-tab-bar-h + --safe-bottom` every clearance utility reserves.
        // Change one and change the other, or content slides under the bar.
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card lg:hidden safe-bottom-inset"
      >
        <div className="flex h-16">
          {pinned.map((item) => (
            <TabLink key={item.href} item={item} active={isRouteActive(pathname, item.href)} />
          ))}

          {overflow.length > 0 && (
            <PlainButton
              ref={moreTriggerRef}
              onClick={() => setMoreOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
              aria-current={moreActive ? 'page' : undefined}
              className={cn(
                TAB_CLASS,
                moreActive ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <TabIcon icon={MoreHorizontal} active={moreActive} />
              <span className="leading-none">More</span>
            </PlainButton>
          )}
        </div>
      </nav>

      <BottomSheet
        open={moreOpen}
        onOpenChange={setMoreOpen}
        title="More"
        description="The rest of the workbench."
      >
        <ul className="flex flex-col gap-1">
          {overflow.map((item) => {
            const Icon = item.icon
            const active = isRouteActive(pathname, item.href)
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={() => {
                    if (item.href.startsWith('/dashboard/settings')) {
                      document.querySelectorAll('[data-settings-return-focus]').forEach((element) => {
                        element.removeAttribute('data-settings-return-focus')
                      })
                      moreTriggerRef.current?.setAttribute('data-settings-return-focus', '')
                    }
                    setMoreOpen(false)
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex min-h-[52px] items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition-colors',
                    active
                      ? 'bg-accent text-primary'
                      : 'text-foreground hover:bg-accent'
                  )}
                >
                  <Icon className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                  {active && <span className="sr-only">(current page)</span>}
                </Link>
              </li>
            )
          })}
        </ul>
      </BottomSheet>
    </>
  )
}

function TabLink({ item, active }: { item: NavItem; active: boolean }) {
  const Icon = item.icon
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        TAB_CLASS,
        active ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
      )}
    >
      <TabIcon icon={Icon} active={active} />
      <span className="leading-none">{item.label}</span>
    </Link>
  )
}

function TabIcon({ icon: Icon, active }: { icon: NavItem['icon']; active: boolean }) {
  return (
    <span
      aria-hidden="true"
      {...(active ? { 'data-active-tab-icon': true } : {})}
      className={cn(
        'flex h-8 w-8 items-center justify-center rounded-xl transition-colors',
        active && 'bg-primary/10'
      )}
    >
      <Icon className="h-5 w-5" />
    </span>
  )
}
