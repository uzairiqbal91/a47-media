'use client'

import { useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { BottomSheet } from '@/components/dashboard/BottomSheet'
import { useWorkspace } from './WorkspaceProvider'

interface WorkspaceTabsProps {
  workspaceId: string
}

/**
 * The seven workspace destinations, declared once and rendered two ways (ENG-439 U2, ENG-533).
 *
 * The phone split is the DECLARATION — `PRIMARY_TABS` are the three the pill carries,
 * `SECONDARY_TABS` the four behind the overflow control — and the desktop strip's `TABS` is derived
 * by concatenating them. That direction matters: a tab cannot exist in one treatment and not the other, and the
 * active-tab rule cannot drift between them. A second hardcoded array is how two navigations end up
 * disagreeing about where you are.
 *
 * `phoneLabel` exists because the pill's segments are not the desktop words: "Chat + Feed" describes
 * a split pane nobody sees on a phone, and "Content Library" is the desktop name for what the phone
 * simply calls the Feed (KTD11 — on a phone those are one destination, not two).
 */
interface WorkspaceTab {
  label: string
  href: string
  /**
   * ENG-481 — this destination READS on a phone. Its editors may still be desktop-only behind
   * their own wall; what matters here is that the row does not promise a wall it will not show.
   */
  phoneReady?: boolean
}

/** A tab the phone pill carries. `phoneLabel` is required here, so the split cannot silently
 *  lose one and fall back to the desktop wording. */
interface PrimaryTab extends WorkspaceTab {
  phoneLabel: string
}

const PRIMARY_TABS: readonly PrimaryTab[] = [
  /**
   * ENG-533 — FIRST, ahead of the chat.
   *
   * The daily editorial routine's whole premise is that the client's morning is a card they answer
   * in two minutes, not a conversation they start. A destination that only exists behind the chat
   * tab is one the client has to remember to look for, and D7 makes the in-product card the ONLY
   * delivery channel there is — there is no email and no WhatsApp behind it to catch a miss.
   *
   * `href: '/today'` and not `''`: the bare workspace route is the chat's, and `isActive` treats
   * `''` as an exact match on the base path, so two tabs claiming it would both read as current.
   */
  { label: 'Today', phoneLabel: 'Today', href: '/today', phoneReady: true },
  { label: 'Chat + Feed', phoneLabel: 'Chat', href: '' },
  { label: 'Content Library', phoneLabel: 'Feed', href: '/library' },
]

const SECONDARY_TABS: readonly WorkspaceTab[] = [
  { label: 'Brand Setup', href: '/brand', phoneReady: true },
  { label: 'Automations', href: '/automations' },
  { label: 'Connectors', href: '/connectors' },
  { label: 'Agent Config', href: '/config' },
]

/** The desktop strip's source, DERIVED from the two above rather than re-listed — so a tab cannot
 *  exist in one treatment and not the other, and the active-tab rule cannot drift between them. */
const TABS: readonly WorkspaceTab[] = [...PRIMARY_TABS, ...SECONDARY_TABS]

export function WorkspaceTabs({ workspaceId }: WorkspaceTabsProps) {
  const pathname = usePathname()
  const { awaitingReviewCount, isExternalUser } = useWorkspace()
  const [overflowOpen, setOverflowOpen] = useState(false)

  const basePath = `/w/${workspaceId}`

  const isActive = (href: string) =>
    href === '' ? pathname === basePath : Boolean(pathname?.startsWith(`${basePath}${href}`))

  // ENG-885: External users see Content Library plus view-only Brand Setup and Connectors.
  // Primary tabs: library only (not Today or Chat+Feed).
  const visiblePrimaryTabs = isExternalUser
    ? PRIMARY_TABS.filter((tab) => tab.href === '/library')
    : PRIMARY_TABS

  const visibleSecondaryTabs = isExternalUser
    ? SECONDARY_TABS.filter((tab) => tab.href === '/brand' || tab.href === '/connectors')
    : SECONDARY_TABS

  const overflowActive = visibleSecondaryTabs.some((tab) => isActive(tab.href))

  // Desktop tabs = filtered primary + filtered secondary
  const desktopTabs = [...visiblePrimaryTabs, ...visibleSecondaryTabs]

  return (
    <>
      {/* ─── Desktop: the tab strip (filtered for external users) ─── */}
      <div className="hidden lg:flex gap-0 border-b border-border bg-card px-4 lg:px-8 flex-shrink-0">
        {desktopTabs.map((tab) => (
          <Link
            key={tab.label}
            href={`${basePath}${tab.href}`}
            className={cn(
              'shrink-0 flex items-center min-h-[44px] px-4 lg:px-5 py-3 type-label-sm border-b-2 transition-colors',
              isActive(tab.href)
                ? 'text-primary border-primary font-semibold'
                : 'text-muted-foreground border-transparent hover:text-foreground'
            )}
          >
            {tab.label}
          </Link>
        ))}
      </div>

      {/* ─── Phone: a two-option pill plus an overflow control (R1, R2) ───
          Replaces release 1's sideways-scrolling strip, which buried both primary destinations
          among six small targets. ENG-885: filtered for external users. */}
      <div className="lg:hidden flex items-center gap-2 border-b border-border bg-card px-4 py-2 flex-shrink-0">
        <div className="flex flex-1 rounded-full border border-border bg-background p-0.5">
          {visiblePrimaryTabs.map((tab) => {
            const active = isActive(tab.href)
            const showCount = tab.href === '/library' && awaitingReviewCount > 0
            return (
              <Link
                key={tab.label}
                href={`${basePath}${tab.href}`}
                aria-current={active ? 'page' : undefined}
                // Without this the segment reads as "Feed 3", which does not say what the 3 counts.
                aria-label={showCount ? `${tab.phoneLabel}, ${awaitingReviewCount} awaiting review` : undefined}
                className={cn(
                  'flex flex-1 items-center justify-center gap-1.5 min-h-[44px] rounded-full px-3 type-label-sm font-semibold transition-colors',
                  active
                    ? 'bg-card text-foreground border border-border'
                    : 'text-muted-foreground'
                )}
              >
                {tab.phoneLabel}
                {showCount && (
                  <span
                    aria-hidden="true"
                    className="rounded-full bg-primary px-1.5 text-xs font-bold leading-5 text-primary-foreground"
                  >
                    {awaitingReviewCount}
                  </span>
                )}
              </Link>
            )
          })}
        </div>

        {/*
          NOT labelled "More". `MobileTabBar` renders a `More` button opening a sheet titled "More"
          on every screen in this shell, including this one — two controls a thumb apart, one word,
          two different destinations. "Setup" names what these four actually are.
        */}
        {visibleSecondaryTabs.length > 0 && (
        <button
          type="button"
          onClick={() => setOverflowOpen(true)}
          aria-expanded={overflowOpen}
          className={cn(
            'flex min-h-[44px] shrink-0 items-center rounded-lg border px-3 type-label-sm font-semibold transition-colors',
            overflowActive
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border bg-card text-foreground'
          )}
        >
          Setup
        </button>
        )}
      </div>

      {/* ENG-885: Only show overflow sheet if there are visible secondary tabs */}
      {visibleSecondaryTabs.length > 0 && (
        <BottomSheet
          open={overflowOpen}
          onOpenChange={setOverflowOpen}
          className="theme-creator theme-a47"
          title="Set up this client"
          description={isExternalUser
            ? "Brand Setup and Connectors are view only."
            : "Brand Setup reads on a phone. The other three are built for a wide screen."}
        >
          <div className="px-6 pb-2">
            {visibleSecondaryTabs.map((tab) => (
            <Link
              key={tab.label}
              href={`${basePath}${tab.href}`}
              onClick={() => setOverflowOpen(false)}
              className="flex min-h-[44px] items-center gap-3 border-b border-border py-3 type-body-sm last:border-b-0"
            >
              <span className="flex-1 font-medium">{tab.label}</span>
              {/* Marked BEFORE the tap, not after it (R2). A row that looks ordinary and then
                  refuses reads as broken; a row that says so first reads as honest — and a row
                  that opens fine must NOT carry the mark, or the mark stops meaning anything. */}
              {!tab.phoneReady && (
                <span className="rounded border border-border px-1.5 py-0.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                  Desktop
                </span>
              )}
              <span aria-hidden="true" className="text-muted-foreground">
                &rsaquo;
              </span>
            </Link>
          ))}
        </div>
      </BottomSheet>
      )}
    </>
  )
}
