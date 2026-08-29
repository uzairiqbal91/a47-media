'use client'

import Link from 'next/link'
import type { LaunchpadClient, LaunchpadTotals } from '@/lib/mission-control/launchpad'

/**
 * By the numbers — four totals over LIVE clients, then the same four per client.
 *
 * Last on the page, deliberately. An account manager opens Mission Control to get into a client's
 * workspace; the numbers are what they scroll to when they want detail, not what they have to scroll
 * PAST to reach the thing they came for. That inversion is most of what this rebuild is.
 *
 * Test and onboarding clients are absent by construction — `computeTotals` only sees the live
 * partition. That is the whole point of the test switch: a sandbox's throwaway drafts stop inflating
 * the number anyone quotes.
 */

const COLUMNS = [
  { key: 'produced', label: 'Produced' },
  { key: 'awaitingReview', label: 'Awaiting review' },
  { key: 'approved', label: 'Approved' },
  { key: 'published', label: 'Published' },
] as const

export function ByTheNumbers({
  totals,
  clients,
}: {
  totals: LaunchpadTotals
  clients: LaunchpadClient[]
}) {
  const rows = [...clients].sort((a, b) => b.produced - a.produced || a.name.localeCompare(b.name))

  return (
    <section aria-labelledby="by-the-numbers-heading">
      <h2
        id="by-the-numbers-heading"
        className="font-display text-sm font-semibold text-foreground"
      >
        By the numbers
      </h2>

      <div className="mt-3 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {COLUMNS.map((column) => (
          <div key={column.key} className="rounded-lg border border-border bg-card p-5">
            <div className="font-display text-3xl font-bold tabular-nums text-foreground">
              {totals[column.key].toLocaleString()}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">{column.label}</div>
          </div>
        ))}
      </div>

      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          No clients are live yet. A client appears here as soon as its onboarding is complete.
        </p>
      ) : (
        <ul className="mt-4 rounded-lg border border-border bg-card">
          {rows.map((client) => (
            <li key={client.id} className="border-b border-border last:border-b-0">
              <Link
                href={`/w/${client.id}`}
                className="flex items-center gap-4 px-5 py-3 transition-colors hover:bg-muted/40"
              >
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                  {client.name}
                </span>
                <span className="hidden gap-6 text-xs tabular-nums text-muted-foreground sm:flex">
                  <span className="w-16 text-right">{client.counts.awaitingReview}</span>
                  <span className="w-16 text-right">{client.counts.approved}</span>
                  <span className="w-16 text-right">{client.counts.published}</span>
                </span>
                <span className="w-12 text-right font-display text-sm font-semibold tabular-nums text-foreground">
                  {client.produced}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
