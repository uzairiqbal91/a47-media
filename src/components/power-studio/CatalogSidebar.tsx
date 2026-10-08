'use client'

import { useState } from 'react'
import { ProviderMark } from '@/components/shared/ProviderMark'
import { cn } from '@/lib/utils'
import {
  CATALOG_CATEGORY_LABEL,
  CATALOG_CATEGORY_SUBTITLE,
  catalogByCategory,
  createDataFromCatalogEntry,
  type CatalogCategory,
  type CatalogEntry,
} from './power-studio-catalog'
import { estimateRunCredits } from './power-studio-run-credits'

const fieldClass =
  'nodrag nopan w-full rounded-control border border-input bg-background px-2.5 py-2 text-sm text-foreground placeholder:text-placeholder'

/** What one Run costs at the block's starting settings: the same number its Run button shows when added. */
function entryCost(entry: CatalogEntry): string | null {
  if (entry.boxKind !== 'imageGen' && entry.boxKind !== 'videoGen') return null
  try {
    const estimate = estimateRunCredits({ ...createDataFromCatalogEntry(entry), kind: entry.boxKind })
    return estimate ? estimate.label : null
  } catch {
    return null
  }
}

export function CatalogSidebar({
  category,
  onCategoryChange,
  onAdd,
  bare = false,
}: {
  category: CatalogCategory
  onCategoryChange: (category: CatalogCategory) => void
  onAdd: (entry: CatalogEntry) => void
  bare?: boolean
}) {
  const [query, setQuery] = useState('')
  const entries = catalogByCategory(category).filter(entry => {
    if (!query.trim()) return true
    const q = query.toLowerCase()
    return (
      entry.title.toLowerCase().includes(q) ||
      (entry.subtitle?.toLowerCase().includes(q) ?? false) ||
      (entry.provider?.toLowerCase().includes(q) ?? false)
    )
  })

  return (
    <aside
      className={cn(
        'flex w-full min-w-0 shrink-0 flex-col gap-3',
        bare ? 'min-h-0 flex-1 overflow-y-auto' : 'order-3 max-h-52 overflow-y-auto border-border bg-card lg:order-none lg:max-h-none lg:min-h-0 lg:w-[312px] lg:border-r',
      )}
      aria-label="Power Studio catalog"
    >
      <div className="flex gap-6 border-b border-border px-6 pt-3" role="tablist" aria-label="Catalog categories">
        {(['tools', 'image', 'video'] as CatalogCategory[]).map(item => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={category === item}
            className={cn(
              'type-label-sm -mb-px border-b-2 pb-2',
              category === item ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
            onClick={() => onCategoryChange(item)}
          >
            {CATALOG_CATEGORY_LABEL[item]}
          </button>
        ))}
      </div>
      <div className="grid gap-3 px-6 pt-1">
        <input
          aria-label="Search catalog"
          className={fieldClass}
          placeholder="Search"
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
        <div>
          <h2 className="text-sm font-semibold text-foreground">
            {category === 'tools' ? 'Tools' : category === 'image' ? 'Image models' : 'Video models'}
          </h2>
          <p className="text-xs text-muted-foreground">{CATALOG_CATEGORY_SUBTITLE[category]}</p>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-4">
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
          {entries.map(entry => {
            const cost = entryCost(entry)
            return (
              <li key={entry.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-3 rounded-card border border-border bg-background px-3 py-2.5 text-left hover:bg-muted"
                  onClick={() => onAdd(entry)}
                >
                  {entry.provider ? <ProviderMark provider={entry.provider} className="h-6 w-6 shrink-0" /> : null}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">{entry.title}</span>
                    {entry.subtitle || entry.provider ? (
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                        {entry.subtitle ?? entry.provider}
                      </span>
                    ) : null}
                  </span>
                  {cost ? <span className="shrink-0 text-xs text-muted-foreground">{cost}</span> : null}
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </aside>
  )
}
