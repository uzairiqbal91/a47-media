'use client'

import { forwardRef, type ComponentPropsWithoutRef } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Clapperboard, House, ListChecks, Megaphone, Plus } from 'lucide-react'
import { Named, ShellDivider } from '@/components/shell/sidebar'
import { initials } from '@/lib/format/initials'
import { cn } from '@/lib/utils'

/**
 * ENG-1486 — Mission Control's rows in the creator sidebar: Dashboard, Studio, Ad library (staff, ENG-1883),
 * Ad review (staff, ENG-1891),
 * the client list and Add client. In `product="mission-control"` mode the sidebar shows no creator items, so this IS the list.
 * Dashboard is the launchpad (`/mission-control`, every client). Fish dropped it on 22 Oct as redundant
 * with the logo and the product switcher, then brought it back on 28 Oct: from inside a client nobody
 * found the way back. Rendered through `AppShell`'s `renderExtra` slot, so it sits inside the one scrolling
 * list and follows the nav's open state: 44 px tiles that stay at x 12 when the nav is closed, labels
 * that fade with `shell-nav-reveal`, names as tooltips when closed. The tiles are the same classes
 * `NavItem` uses (`shell-nav-row`, `shell-nav-tile`), so nothing here has its own geometry.
 *
 * What the old `WorkspaceSidebar` had that this drops: the per-client status dot. Both layouts passed
 * `status: 'idle'` for every client, so it never showed anything.
 */

export interface ClientsNavClient {
  id: string
  name: string
  pendingReviewCount?: number
}

export interface ClientsNavProps {
  open: boolean
  onNavigate?: () => void
  clients: ClientsNavClient[]
  /** ENG-721: the viewer's Studio results that are ready and not yet looked at. */
  studioNewCount?: number
  /** ENG-885: external users see no Studio and no Add client. */
  isExternal?: boolean
  /** ENG-1883 / ENG-1891: staff see the Ad library and Ad review rows under Studio. The pages also gate on `is_staff` themselves. */
  isStaff?: boolean
}

const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar'

function CountBadge({ count, label }: { count: number; label: string }) {
  if (count <= 0) return null
  return (
    <span
      aria-label={label}
      className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-pill bg-sidebar-primary px-1 text-xs font-bold leading-none text-primary-foreground"
    >
      {count > 9 ? '9+' : count}
    </span>
  )
}

type RowProps = {
  href: string
  label: string
  active?: boolean
  onNavigate?: () => void
  tile: React.ReactNode
  badge?: React.ReactNode
  dashed?: boolean
} & Omit<ComponentPropsWithoutRef<typeof Link>, 'href' | 'children'>

/**
 * Forwards the ref and the remaining props to the link, so `Named`'s tooltip trigger can attach (it adds
 * pointer and focus handlers). Before ENG-2224 they were dropped, so these rows showed no tooltip at all.
 */
const Row = forwardRef<HTMLAnchorElement, RowProps>(function Row(
  { href, label, active, onNavigate, tile, badge, dashed = false, onClick, ...props },
  ref,
) {
  return (
    <Link
      ref={ref}
      href={href}
      {...props}
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) onNavigate?.()
      }}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={cn('shell-nav-row rounded-control', focusRing)}
    >
      <span className="relative shrink-0">
        <span
          aria-hidden="true"
          className={cn(
            'shell-nav-tile rounded-control type-label-sm',
            active
              ? 'bg-sidebar-primary text-primary-foreground'
              : dashed
                ? 'border border-dashed border-sidebar-border text-sidebar-foreground'
                : 'bg-sidebar-accent text-sidebar-primary',
          )}
        >
          {tile}
        </span>
        {badge}
      </span>
      <span className={cn('shell-nav-reveal shell-nav-label type-nav-md', active ? 'text-sidebar-primary' : 'text-sidebar-foreground')}>
        {label}
      </span>
    </Link>
  )
})

/** The launchpad and the staff pages it opens (View archived, Vendor costs, Capacity, Connected apps, Spend). */
const DASHBOARD_PATHS = ['/mission-control', '/mission-control/archived', '/mission-control/costs', '/mission-control/capacity', '/mission-control/connected-apps', '/mission-control/spend']

export function ClientsNav({ open, onNavigate, clients, studioNewCount = 0, isExternal = false, isStaff = false }: ClientsNavProps) {
  const pathname = usePathname()
  const studioActive = pathname?.startsWith('/mission-control/studio') ?? false
  const dashboardActive = pathname ? DASHBOARD_PATHS.includes(pathname) : false
  // ENG-1891: the review list and one test video's page. Checked first: these are under `/ads/` too.
  const reviewActive = pathname === '/mission-control/ads/review' || (pathname?.startsWith('/mission-control/ads/review/') ?? false)
  // ENG-1883: the list and one ad's page (`/mission-control/ads/[adId]`), never the review pages.
  const adsActive =
    !reviewActive && (pathname === '/mission-control/ads' || (pathname?.startsWith('/mission-control/ads/') ?? false))

  return (
    <div className="flex flex-col gap-2" data-testid="clients-nav">
      <Named open={open} label="Dashboard">
        <Row
          href="/mission-control"
          label="Dashboard"
          active={dashboardActive}
          onNavigate={onNavigate}
          tile={<House className="size-5" strokeWidth={1.75} />}
        />
      </Named>

      {!isExternal && (
        <Named open={open} label="Studio">
          <Row
            href="/mission-control/studio"
            label="Studio"
            active={studioActive}
            onNavigate={onNavigate}
            tile={<Clapperboard className="size-5" strokeWidth={1.75} />}
            badge={<CountBadge count={studioNewCount} label={`${studioNewCount} new in Studio`} />}
          />
        </Named>
      )}

      {isStaff && !isExternal && (
        <Named open={open} label="Ad library">
          <Row
            href="/mission-control/ads"
            label="Ad library"
            active={adsActive}
            onNavigate={onNavigate}
            tile={<Megaphone className="size-5" strokeWidth={1.75} />}
          />
        </Named>
      )}

      {isStaff && !isExternal && (
        <Named open={open} label="Ad review">
          <Row
            href="/mission-control/ads/review"
            label="Ad review"
            active={reviewActive}
            onNavigate={onNavigate}
            tile={<ListChecks className="size-5" strokeWidth={1.75} />}
          />
        </Named>
      )}

      <div className="pt-2" aria-hidden="true">
        {open ? (
          <span className="shell-nav-reveal block px-3 type-caption font-semibold uppercase tracking-wider text-muted-foreground">
            Clients
          </span>
        ) : (
          <ShellDivider />
        )}
      </div>

      <ul role="list" aria-label="Clients" className="flex flex-col gap-2">
        {clients.map((ws) => {
          const active = pathname === `/w/${ws.id}` || (pathname?.startsWith(`/w/${ws.id}/`) ?? false)
          const pending = ws.pendingReviewCount ?? 0
          return (
            <li key={ws.id}>
              <Named open={open} label={ws.name}>
                <Row
                  href={`/w/${ws.id}`}
                  label={ws.name}
                  active={active}
                  onNavigate={onNavigate}
                  tile={initials(ws.name)}
                  badge={<CountBadge count={pending} label={`${pending} awaiting review`} />}
                />
              </Named>
            </li>
          )
        })}
      </ul>

      {!isExternal && (
        <Named open={open} label="Add client">
          <Row
            href="/mission-control?action=create"
            label="Add client"
            onNavigate={onNavigate}
            dashed
            tile={<Plus className="size-5" strokeWidth={1.75} />}
          />
        </Named>
      )}
    </div>
  )
}
