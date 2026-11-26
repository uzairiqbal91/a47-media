'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Archive, Gauge, Plug, Plus, Receipt, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AddClientDialog } from '@/components/clients/AddClientDialog'
import { ClientTile } from '@/components/mission-control/launchpad/ClientTile'
import type { LaunchpadClient } from '@/lib/mission-control/launchpad'
import { ABUSE_WATCH_HREF } from '@/lib/abuse-watch/reviewers'

const OPS_LINK = 'min-h-[44px] text-muted-foreground sm:min-h-0'

/**
 * The launchpad grid: one tile per live client, "Add client" as the last cell.
 *
 * Three across on desktop, one column on a phone. Andre expects under fifteen real clients within a
 * year, which is why there is no search and no filter — every client fits on one or two screens, and
 * a search box over eight rows is furniture.
 *
 * "Add client" is a cell in the grid rather than a button in the header because it belongs to the
 * same list it extends, and because the header's only rust element should be nothing at all
 * (the health line's "need you" owns rust on this page).
 */
export function ClientTileGrid({ 
  clients,
  isExternal = false,
  reviewableWorkspaceIds = [],
  ownWorkspaceIds = [],
  abuseWatch = false,
  showSpending = false,
}: {
  clients: LaunchpadClient[]
  isExternal?: boolean
  reviewableWorkspaceIds?: string[]
  /** Exact-email mappings. Used only to mark this login's own client (ENG-954). */
  ownWorkspaceIds?: string[]
  /** ENG-1412: this login is one of the named Abuse watch reviewers. */
  abuseWatch?: boolean
  /** ENG-1242: Andre and Ken only. Other logins never see the link; the page also re-checks. */
  showSpending?: boolean
}) {
  const [adding, setAdding] = useState(false)
  const searchParams = useSearchParams()

  // The sidebar's "Add client" link routes here with `?action=create`. Staff only.
  const wantsCreate = !isExternal && searchParams?.get('action') === 'create'
  useEffect(() => {
    if (wantsCreate) setAdding(true)
  }, [wantsCreate])

  const own = new Set(ownWorkspaceIds)
  const markCompanyShare = isExternal && clients.some((client) => !own.has(client.id))
  const ordered = markCompanyShare
    ? [...clients].sort((a, b) => Number(own.has(b.id)) - Number(own.has(a.id)))
    : clients

  return (
    <div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {ordered.map((client, i) => (
          <ClientTile
            key={client.id}
            client={client}
            toneIndex={i}
            isExternal={isExternal}
            canReview={!isExternal || reviewableWorkspaceIds.includes(client.id)}
            isOwnClient={markCompanyShare && own.has(client.id)}
          />
        ))}

        {clients.length === 0 && (
          <div className="rounded-lg border border-border bg-card p-5 sm:col-span-2 lg:col-span-2">
            <p className="text-sm text-muted-foreground">
              No clients are live yet. A client appears here as soon as its onboarding is complete —
              until then it sits under Onboarding below.
            </p>
          </div>
        )}

        {!isExternal && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex min-h-[7.5rem] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-transparent p-5 text-sm text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground focus-visible:outline-none focus-visible:border-foreground/40"
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
            Add client
          </button>
        )}
      </div>

      {!isExternal && (
        <div className="mt-3 flex flex-wrap gap-2">
          {/* Real destinations, so 44px tall on a phone (R20); the compact size from `sm` up. */}
          <Button asChild variant="outline" size="sm" className={OPS_LINK}>
            <Link href="/mission-control/archived">
              <Archive aria-hidden="true" />
              View archived
            </Link>
          </Button>
          {/* ENG-1141 — staff only, like the archived list: the page gates on `is_staff` itself. */}
          <Button asChild variant="outline" size="sm" className={OPS_LINK}>
            <Link href="/mission-control/costs">
              <Receipt aria-hidden="true" />
              Vendor costs
            </Link>
          </Button>
          {/* ENG-1262 — staff only, no dollars: the page gates on `is_staff` itself. */}
          <Button asChild variant="outline" size="sm" className={OPS_LINK}>
            <Link href="/mission-control/capacity">
              <Gauge aria-hidden="true" />
              Capacity
            </Link>
          </Button>
          {/* ENG-2103 — staff only: disconnect a person's MCP apps. The page and its API gate on `is_staff`. */}
          <Button asChild variant="outline" size="sm" className={OPS_LINK}>
            <Link href="/mission-control/connected-apps">
              <Plug aria-hidden="true" />
              Connected apps
            </Link>
          </Button>
          {/* ENG-1412 — named reviewers only, not all staff: other staff would be bounced to /dashboard. */}
          {abuseWatch && (
            <Button asChild variant="outline" size="sm" className={OPS_LINK}>
              <Link href={ABUSE_WATCH_HREF}>
                <ShieldAlert aria-hidden="true" />
                Abuse watch
              </Link>
            </Button>
          )}
          {/* ENG-1242 — Andre and Ken only. The page re-checks; other staff never see the link. */}
          {showSpending && (
            <Button asChild variant="outline" size="sm" className={OPS_LINK}>
              <Link href="/mission-control/spend">
                Spending
              </Link>
            </Button>
          )}
        </div>
      )}

      <AddClientDialog open={adding} onClose={() => setAdding(false)} />
    </div>
  )
}
