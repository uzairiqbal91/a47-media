'use client'

import Link from 'next/link'
import { previewTabHref } from '@/lib/mission-control/preview/fixtures'
import type { PreviewClientSlug } from '@/lib/mission-control/preview/types'
import { usePreviewSession } from './PreviewSessionProvider'

export function PreviewToday({ clientSlug }: { clientSlug: PreviewClientSlug }) {
  const { state } = usePreviewSession()
  const client = state.clients[clientSlug]
  const needsReview = client.content.filter((item) => item.status === 'ready_for_review' || item.status === 'needs_edits')
  const scheduled = client.content.filter((item) => item.status === 'scheduled').sort((a, b) => (a.scheduledFor ?? '').localeCompare(b.scheduledFor ?? ''))

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-semibold text-foreground">Today</h2>
        <p className="mt-2 text-sm text-muted-foreground">Your next steps and the content coming up for {client.name}.</p>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        {[
          { title: 'Needs review', items: needsReview, empty: 'You’re all caught up. No content needs review.' },
          { title: 'Scheduled', items: scheduled, empty: 'No content is scheduled yet.' },
        ].map(({ title, items, empty }) => (
          <section key={title} aria-label={title} className="rounded-2xl border border-border bg-card p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-display text-lg font-semibold text-foreground">{title}</h3>
              <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold tabular-nums text-foreground">{items.length}</span>
            </div>
            {items.length ? (
              <ul className="mt-4 divide-y divide-border">
                {items.map((item) => (
                  <li key={item.id} className="py-4">
                    <Link href={previewTabHref(clientSlug, 'content')} className="inline-flex min-h-11 items-center text-sm font-medium text-foreground hover:text-primary hover:underline">{item.title}</Link>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {item.channel === 'linkedin' ? 'LinkedIn' : 'Instagram'}
                      {' · '}
                      {item.scheduledFor ? (
                        <time dateTime={item.scheduledFor}>{new Date(item.scheduledFor).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}</time>
                      ) : item.status === 'needs_edits' ? 'Needs edits' : 'Ready for review'}
                    </p>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-4 text-sm text-muted-foreground">{empty}</p>}
            <Link href={previewTabHref(clientSlug, 'content')} className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:underline">View content</Link>
          </section>
        ))}
      </div>
    </div>
  )
}
