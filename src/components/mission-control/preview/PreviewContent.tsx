'use client'

import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { PREVIEW_CONTENT_STATUSES } from '@/lib/mission-control/preview/types'
import type { PreviewClientSlug } from '@/lib/mission-control/preview/types'
import { PreviewContentDetail, previewStatusLabels } from './PreviewContentDetail'
import { usePreviewSession } from './PreviewSessionProvider'

export function PreviewContent({ clientSlug }: { clientSlug: PreviewClientSlug }) {
  return <ContentList key={clientSlug} clientSlug={clientSlug} />
}

function ContentList({ clientSlug }: { clientSlug: PreviewClientSlug }) {
  const { state } = usePreviewSession()
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const client = state.clients[clientSlug]
  const items = client.content.filter((item) => (filter === 'all' || item.status === filter)
    && item.title.toLowerCase().includes(search.trim().toLowerCase()))
  const selected = client.content.find((item) => item.id === selectedId)

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-semibold text-foreground">Content</h2>
        <p className="mt-2 text-sm text-muted-foreground">Plan and prepare content for {client.name}. Changes stay in this preview session.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <label htmlFor="preview-content-search" className="text-sm font-medium">Search content</label>
          <Input id="preview-content-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by title" />
        </div>
        <div className="space-y-2">
          <label htmlFor="preview-content-filter" className="text-sm font-medium">Filter by status</label>
          <select id="preview-content-filter" value={filter} onChange={(event) => setFilter(event.target.value)} className="min-h-11 w-full rounded-sm border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <option value="all">All statuses</option>
            {PREVIEW_CONTENT_STATUSES.map((status) => <option key={status} value={status}>{previewStatusLabels[status]}</option>)}
          </select>
        </div>
      </div>
      {items.length ? (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-card px-5 sm:px-6">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
              <div className="min-w-0 flex-1">
                <button type="button" onClick={() => setSelectedId(item.id)} className="min-h-11 text-left text-sm font-medium text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{item.title}</button>
                <p className="text-xs text-muted-foreground">
                  {item.channel === 'linkedin' ? 'LinkedIn' : 'Instagram'}
                  {item.scheduledFor && <> · <time dateTime={item.scheduledFor}>{new Date(item.scheduledFor).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })} UTC</time></>}
                </p>
              </div>
              <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-foreground">{previewStatusLabels[item.status]}</span>
            </li>
          ))}
        </ul>
      ) : <p className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">No content matches your filters.</p>}
      {selected && <PreviewContentDetail key={selected.id} content={selected} onClose={() => setSelectedId(null)} />}
    </div>
  )
}
