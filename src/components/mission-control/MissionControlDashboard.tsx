'use client'

import { useCallback, useRef } from 'react'
import { HealthLine } from '@/components/mission-control/launchpad/HealthLine'
import { ClientTileGrid } from '@/components/mission-control/launchpad/ClientTileGrid'
import { LaunchpadFolds } from '@/components/mission-control/launchpad/LaunchpadFolds'
import { ByTheNumbers } from '@/components/mission-control/launchpad/ByTheNumbers'
import { SlopTellsTile } from '@/components/mission-control/launchpad/SlopTellsTile'
import { StaffOnlyNotice } from '@/components/mission-control/launchpad/StaffOnlyNotice'
import { Button } from '@/components/ui/button'
import type { LaunchpadModel } from '@/lib/mission-control/launchpad'
import type { SlopTellsModel } from '@/lib/mission-control/slop-tells'
import type { OpsAlertList } from '@/lib/mission-control/ops-alerts'

/**
 * The Mission Control launchpad — the composition root.
 *
 * Reads top to bottom as: health check → tile grid → four folds → by the numbers. That order IS the
 * feature. The page this replaces put the 224-item exception queue and four stat cards above the
 * client list, so an account manager who opened it to get into a client's workspace scrolled past
 * everything else in the business first; the sidebar was faster than the page.
 *
 * Everything here comes from one model built out of the loads the page already did — see
 * `src/lib/mission-control/launchpad.ts`. This component holds no data logic, only layout and the
 * one wire between the health line and the Needs you fold.
 */

/**
 * The empty alert list, held here rather than imported from `ops-alerts.ts`, which has an identical
 * one. That module is `server-only` (it imports `createServiceClient`), so importing a VALUE from it
 * pulls the whole thing into the client bundle and breaks the build — the `type` import above is
 * erased at compile time and is fine. `tsc --noEmit` passes either way; only the bundler sees it.
 */
const EMPTY_ALERTS: OpsAlertList = {
  alerts: [],
  totals: { open: 0, acked: 0, resolved: 0 },
  partial: false,
}

/** Used only when the client query failed — the exception load is independent and may still be good. */
const EMPTY_NEEDS_YOU = { groups: [], shown: 0, total: 0, partial: false }

export function MissionControlDashboard({
  isStaff,
  isExternal = false,
  isMcPlaceholder = false,
  reviewableWorkspaceIds = [],
  ownWorkspaceIds = [],
  userId,
  model,
  opsAlerts = EMPTY_ALERTS,
  slopTells,
  abuseWatch = false,
  isOwner = false,
}: {
  isStaff: boolean
  isExternal?: boolean
  /** ENG-930: confirmed email, no allowlist mapping — empty shell only. */
  isMcPlaceholder?: boolean
  /** ENG-885: workspaces this external user may approve/reject. Empty for staff (all). */
  reviewableWorkspaceIds?: string[]
  /** Exact-email mappings. Empty for staff; used to mark this login's own client (ENG-954). */
  ownWorkspaceIds?: string[]
  userId: string
  /** Present for staff and external users. */
  model?: LaunchpadModel
  opsAlerts?: OpsAlertList
  slopTells?: SlopTellsModel
  /** ENG-1412: show the Abuse watch link (named reviewers only, see canOpenAbuseWatch). */
  abuseWatch?: boolean
  /** ENG-1242: Andre or Ken. Shows the "Spending" link; the page re-checks on the server. */
  isOwner?: boolean
}) {
  // The folds own the accordion state; the health line needs to be able to open one. The callback
  // is registered upward on mount rather than lifting the whole accordion state into this component,
  // which would put localStorage persistence two levels away from the thing it persists.
  const openNeedsYou = useRef<(() => void) | null>(null)
  const registerOpenNeedsYou = useCallback((fn: () => void) => {
    openNeedsYou.current = fn
  }, [])

  // An external user only receives their allowlisted workspaces. Approve/reject is on those.
  if (isMcPlaceholder || (!isStaff && !isExternal)) {
    return (
      <div className="p-4 lg:p-8">
        <StaffOnlyNotice />
      </div>
    )
  }

  // A failed client query is NOT a failed page. The exception stream and the ops alerts are separate
  // loads (`page.tsx` runs all three in one `Promise.all`), and the Needs you grouping takes its
  // client names from the exception rows, not from the query that failed. Blanking the whole page
  // would hide the work queue — the one thing an operator opens this page to find — because a
  // different query broke. So the failure replaces the CLIENT surfaces only.
  const clientsFailed = !model || model.queryFailed
  const needsYou = model?.needsYou ?? EMPTY_NEEDS_YOU

  return (
    <div className="space-y-6 p-4 lg:p-8">
      {isExternal && (
        <p className="rounded-lg border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          You only see your own workspace. Approve and reject there.
        </p>
      )}
      {clientsFailed ? (
        <div className="rounded-lg border border-border bg-card p-8">
          <h2 className="type-title-lg text-foreground">
            Couldn&rsquo;t load clients
          </h2>
          <p className="mt-2 max-w-prose text-sm text-muted-foreground">
            Something went wrong reading the client list. Nothing has changed — this is a display
            problem, not a data one. Anything waiting on a human is still listed below.
          </p>
          <Button
            type="button"
            className="mt-4"
            onClick={() => window.location.reload()}
          >
            Retry
          </Button>
        </div>
      ) : (
        <>
          <HealthLine
            liveClients={model.totals.clients}
            needsYou={needsYou.total}
            partial={needsYou.partial}
            produced={model.totals.produced}
            onOpenNeedsYou={() => openNeedsYou.current?.()}
          />

          <ClientTileGrid
            clients={model.live}
            isExternal={isExternal}
            reviewableWorkspaceIds={reviewableWorkspaceIds}
            ownWorkspaceIds={ownWorkspaceIds}
            abuseWatch={abuseWatch}
            showSpending={isOwner}
          />
        </>
      )}

      <LaunchpadFolds
        userId={userId}
        needsYou={needsYou}
        onboarding={model?.onboarding ?? []}
        testClients={model?.test ?? []}
        selfServeBrands={isExternal ? [] : model?.selfServe ?? []}
        opsAlerts={opsAlerts}
        registerOpenNeedsYou={registerOpenNeedsYou}
        isExternal={isExternal}
        reviewableWorkspaceIds={reviewableWorkspaceIds}
      />

      {!clientsFailed && <ByTheNumbers totals={model.totals} clients={model.live} />}

      {/* ENG-447 U8 (R17) — beside the other totals, at the bottom. The dashboard's order exists so
          an account manager reaches the client list without scrolling past stat cards; F4's check
          ("is the number falling?") is one scroll to the strip they already come here for.

          Rendered from its OWN load, so a failure in it cannot blank the client surfaces and a
          failure in the client query cannot silently zero it. */}
      {slopTells && <SlopTellsTile model={slopTells} />}
    </div>
  )
}
