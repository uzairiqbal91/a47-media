'use client'

import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { previewClientHref } from '@/lib/mission-control/preview/fixtures'
import { previewOverviewTotals } from '@/lib/mission-control/preview/state'
import { usePreviewSession } from './PreviewSessionProvider'

export function PreviewOverview() {
  const { state } = usePreviewSession()
  const totals = previewOverviewTotals(state)

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <header className="py-4 sm:py-8">
        <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-primary">Mission Control</p>
        <h1 className="max-w-2xl font-display text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
          Mission Control is coming soon
        </h1>
        <p className="mt-4 max-w-xl text-sm leading-relaxed text-muted-foreground">
          One place for your clients, their content, and the work ahead. Explore a client to see how it comes together.
        </p>
      </header>

      <section aria-label="At a glance" className="grid grid-cols-3 gap-3 sm:gap-4">
        {[
          { label: 'Active clients', value: totals.activeClients },
          { label: 'Needs review', value: totals.needsReview },
          { label: 'Scheduled', value: totals.scheduled },
        ].map(({ label, value }) => (
          <div key={label} className="rounded-2xl border border-border bg-card p-4 sm:p-6">
            <p className="font-display text-3xl font-semibold tabular-nums text-foreground">{value}</p>
            <p className="mt-2 text-xs text-muted-foreground sm:text-sm">{label}</p>
          </div>
        ))}
      </section>

      <section aria-labelledby="preview-clients-heading">
        <h2 id="preview-clients-heading" className="font-display text-xl font-semibold text-foreground">Your clients</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {Object.values(state.clients).map((client) => (
            <article key={client.slug} className="flex flex-col rounded-2xl border border-border bg-card p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-display text-lg font-semibold text-foreground">{client.name}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{client.industry}</p>
                </div>
                <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-foreground">{client.health}</span>
              </div>
              <p className="my-6 text-sm leading-relaxed text-muted-foreground">{client.brand.audience}</p>
              <Link
                href={previewClientHref(client.slug)}
                aria-label={`Open client: ${client.name}`}
                className="mt-auto inline-flex min-h-11 items-center justify-between gap-2 border-t border-border pt-4 text-sm font-semibold text-primary hover:underline"
              >
                Open client <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </article>
          ))}
        </div>
      </section>
    </div>
  )
}
