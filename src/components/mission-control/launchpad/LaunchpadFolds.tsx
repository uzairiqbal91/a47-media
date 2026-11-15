'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { cn } from '@/lib/utils'
import { OpsAlertsPanel } from '@/components/mission-control/OpsAlertsPanel'
import { NeedsYouFold } from '@/components/mission-control/launchpad/NeedsYouFold'
import { ClientRow } from '@/components/mission-control/launchpad/ClientRow'
import { readFoldState, writeFoldState, type FoldId } from '@/lib/mission-control/fold-state'
import type { LaunchpadClient, NeedsYouModel } from '@/lib/mission-control/launchpad'
import type { OpsAlertList } from '@/lib/mission-control/ops-alerts'
import { isUrgentAlert } from '@/lib/ops/urgent-alerts'

/**
 * The collapsed rows below the tile grid: Needs you, Onboarding, Test clients, Self-serve brands (ENG-2109),
 * Platform alerts.
 *
 * ─── Why the state is read in an effect, not during render ───
 *
 * The server renders every fold closed, and so does the first client render; the remembered state is
 * applied on mount. Reading `localStorage` during render would make the server's HTML and the
 * browser's first pass disagree for anyone who had a fold open, which is a hydration mismatch, not a
 * preference. Same pattern as `ChatPanelWrapper`'s remembered width.
 *
 * ─── Why it is a controlled accordion ───
 *
 * The health-check line's "12 need you" has to be able to OPEN this fold from outside — overriding a
 * remembered closed state — and then scroll to it. An uncontrolled accordion has no seam for that.
 */

export function LaunchpadFolds({
  userId,
  needsYou,
  onboarding,
  testClients,
  selfServeBrands = [],
  opsAlerts,
  registerOpenNeedsYou,
  isExternal = false,
  reviewableWorkspaceIds = [],
}: {
  userId: string
  needsYou: NeedsYouModel
  onboarding: LaunchpadClient[]
  testClients: LaunchpadClient[]
  /** ENG-2109: brands made in chat. Staff only; never agency clients. */
  selfServeBrands?: LaunchpadClient[]
  opsAlerts: OpsAlertList
  registerOpenNeedsYou?: (open: () => void) => void
  isExternal?: boolean
  reviewableWorkspaceIds?: string[]
}) {
  const [open, setOpen] = useState<string[]>([])
  const needsYouRef = useRef<HTMLDivElement | null>(null)
  const pendingScroll = useRef(false)

  /**
   * The ops-alert list lives HERE, not inside the panel, for two reasons the panel cannot solve on
   * its own:
   *
   *  1. Radix unmounts closed accordion content. With the list in the panel, collapsing this fold
   *     discarded every ack and resolve and re-seeded from the page-load snapshot — resolved alerts
   *     came back as Open.
   *  2. This component stays mounted across a `router.refresh()`, so a `useState` initialiser here
   *     would freeze at the page-load count. The `key` below re-seeds it from the server whenever a
   *     refresh delivers a genuinely different snapshot, so a NEW alert appears instead of the
   *     header sitting at its old number forever.
   */
  const [alerts, setAlerts] = useState(opsAlerts.alerts)
  const serverSnapshot = useRef(opsAlerts)
  if (serverSnapshot.current !== opsAlerts) {
    serverSnapshot.current = opsAlerts
    setAlerts(opsAlerts.alerts)
  }

  // Alerts beyond the per-status cap are invisible to the loaded list but still unresolved, so the
  // header counts what it can see plus what it knows was outside the page at load. Derived, not
  // pushed up through an effect — the count and the list can never disagree this way.
  const unresolvedBeyondCap =
    (opsAlerts?.totals?.open ?? 0) +
    (opsAlerts?.totals?.acked ?? 0) -
    (opsAlerts?.alerts?.filter((a) => a.status !== 'resolved').length ?? 0)
  const alertCount =
    alerts.filter((a) => a.status !== 'resolved').length + Math.max(0, unresolvedBeyondCap)
  // ENG-1321 — an open urgent alert (one that emails and rings the bell) turns the count red.
  const urgentOpen = alerts.some((a) => a.status === 'open' && isUrgentAlert(a))

  useEffect(() => {
    setOpen(readFoldState(userId))
  }, [userId])

  const change = useCallback(
    (next: string[]) => {
      setOpen(next)
      writeFoldState(userId, next)
    },
    [userId],
  )

  // The current open set, mirrored into a ref so `openNeedsYou` can read it without a functional
  // updater. A state updater must be PURE — persisting inside one means the write happens again
  // every time React re-invokes it, and `change` two lines up already does it the other way.
  const openRef = useRef(open)
  openRef.current = open

  const openNeedsYou = useCallback(() => {
    // Already open: there is nothing to expand and no state change to wait for, so scroll now. The
    // deferred path below hangs off an `open` CHANGE, which would never fire here — and the health
    // line's "N need you" has to take you to the fold every time, not only the first time.
    if (openRef.current.includes('needs-you')) {
      needsYouRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      return
    }
    pendingScroll.current = true
    const next = [...openRef.current, 'needs-you']
    setOpen(next)
    writeFoldState(userId, next)
  }, [userId])

  useEffect(() => {
    registerOpenNeedsYou?.(openNeedsYou)
  }, [registerOpenNeedsYou, openNeedsYou])

  // Scroll AFTER the accordion has expanded. Scrolling in the same tick lands on the collapsed
  // header's position and the content then pushes the page out from under the reader.
  useEffect(() => {
    if (!pendingScroll.current || !open.includes('needs-you')) return
    const id = window.setTimeout(() => {
      // Cleared HERE, not before the timer. Any accordion trigger changes `open`, which re-runs this
      // effect and its cleanup — so consuming the flag up front meant a tap on another fold within
      // the 220ms window cancelled the scroll and then found nothing left to reschedule.
      pendingScroll.current = false
      needsYouRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 220)
    return () => window.clearTimeout(id)
  }, [open])

  return (
    <Accordion
      type="multiple"
      value={open}
      onValueChange={change}
      className="rounded-lg border border-border bg-card"
    >
      <FoldItem
        id="needs-you"
        title="Needs you"
        count={needsYou.partial ? null : needsYou.total}
        accent={needsYou.total > 0 || needsYou.partial}
        ref={needsYouRef}
      >
        <NeedsYouFold needsYou={needsYou} />
      </FoldItem>

      <FoldItem id="onboarding" title="Onboarding" count={onboarding.length}>
        {onboarding.length === 0 ? (
          <p className="px-5 pb-4 text-sm text-muted-foreground">
            Nobody is mid-onboarding. A new client appears here until its onboarding is complete.
          </p>
        ) : (
          <ul className="border-t border-border">
            {onboarding.map((client) => (
              <ClientRow
                key={client.id}
                client={client}
                isExternal={isExternal}
                canReview={!isExternal || reviewableWorkspaceIds.includes(client.id)}
              />
            ))}
          </ul>
        )}
      </FoldItem>

      <FoldItem id="test-clients" title="Test clients" count={testClients.length}>
        {testClients.length === 0 ? (
          <p className="px-5 pb-4 text-sm text-muted-foreground">
            No workspaces are flagged as test clients. Flag one from its Edit client dialog to file
            it away from the grid and the totals.
          </p>
        ) : (
          <ul className="border-t border-border">
            {testClients.map((client) => (
              <ClientRow
                key={client.id}
                client={client}
                isExternal={isExternal}
                canReview={!isExternal || reviewableWorkspaceIds.includes(client.id)}
              />
            ))}
          </ul>
        )}
      </FoldItem>

      {/* ENG-2109 — brands customers (and staff testers) made in chat. Absent at zero: before launch
          there are none, and an empty section would only add noise. */}
      {selfServeBrands.length > 0 && (
        <FoldItem id="self-serve-brands" title="Self-serve brands" count={selfServeBrands.length}>
          <p className="px-5 pb-3 text-sm text-muted-foreground">
            Brands made in Claude or ChatGPT with add_brand: customers&rsquo; own brands and staff test brands. Not agency clients.
          </p>
          <ul className="border-t border-border">
            {selfServeBrands.map((client) => (
              <ClientRow key={client.id} client={client} isExternal={false} canReview />
            ))}
          </ul>
        </FoldItem>
      )}

      {/*
        Absent at zero: nothing operational is broken, so the page says nothing. But an alert read
        that FAILED is not zero — it renders the row with no number rather than vanishing, because a
        missing row and a healthy platform must not be the same screen.
      */}
      {(alertCount > 0 || (opsAlerts?.partial ?? false)) && (
        <FoldItem
          id="platform-alerts"
          title="Platform alerts"
          count={(opsAlerts?.partial ?? false) ? null : alertCount}
          urgent={urgentOpen}
        >
          <div className="px-5 pb-4">
            {(opsAlerts?.partial ?? false) ? (
              <p className="text-sm text-muted-foreground">
                Platform alerts could not be loaded. This is not the same as none — reload to try
                again.
              </p>
            ) : (
              <OpsAlertsPanel initial={opsAlerts} alerts={alerts} onAlertsChange={setAlerts} />
            )}
          </div>
        </FoldItem>
      )}
    </Accordion>
  )
}

function FoldItem({
  id,
  title,
  count,
  accent,
  urgent,
  children,
  ref,
}: {
  id: FoldId
  title: string
  /** `null` renders no number — used when the count could not be established. */
  count: number | null
  accent?: boolean
  /** ENG-1321 — red count: something urgent is open. */
  urgent?: boolean
  children: React.ReactNode
  ref?: React.Ref<HTMLDivElement>
}) {
  return (
    <AccordionItem value={id} className="border-b border-border last:border-b-0">
      <div ref={ref}>
        <AccordionTrigger className="px-5 hover:no-underline">
          <span className="flex items-baseline gap-2">
            <span className="type-title-md text-foreground">{title}</span>
            {count !== null && (
              <span
                className={cn(
                  'text-sm tabular-nums',
                  urgent
                    ? 'font-semibold text-destructive'
                    : accent ? 'font-semibold text-primary' : 'text-muted-foreground',
                )}
              >
                {count.toLocaleString()}
              </span>
            )}
          </span>
        </AccordionTrigger>
      </div>
      <AccordionContent className="pb-0 pt-0">{children}</AccordionContent>
    </AccordionItem>
  )
}
