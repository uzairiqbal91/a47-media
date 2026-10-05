'use client'

import { useState } from 'react'
import { ProviderMark } from '@/components/shared/ProviderMark'
import { cn } from '@/lib/utils'
import {
  CATALOG_CATEGORY_LABEL,
  CATALOG_CATEGORY_SUBTITLE,
  catalogByCategory,
  type CatalogCategory,
  type CatalogEntry,
} from './power-studio-catalog'

const fieldClass =
  'nodrag nopan w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm text-foreground'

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
        'flex w-full shrink-0 flex-col gap-3 bg-background',
        bare ? 'min-h-0 flex-1 overflow-y-auto' : 'order-3 max-h-52 overflow-y-auto border-border lg:order-none lg:max-h-none lg:min-h-0 lg:w-72 lg:border-r',
      )}
      aria-label="Power Studio catalog"
    >
      <div className="flex gap-1 p-2" role="tablist" aria-label="Catalog categories">
        {(['tools', 'image', 'video'] as CatalogCategory[]).map(item => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={category === item}
            className={cn(
              'flex-1 rounded-md px-2 py-1.5 text-xs font-medium',
              category === item ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60',
            )}
            onClick={() => onCategoryChange(item)}
          >
            {CATALOG_CATEGORY_LABEL[item]}
          </button>
        ))}
      </div>
      <div className="grid gap-2 px-3">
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
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {category === 'tools' ? (
          <ul className="grid gap-2">
            {entries.map(entry => (
              <li key={entry.id}>
                <button
                  type="button"
                  className="w-full rounded-md border border-border bg-background px-3 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => onAdd(entry)}
                >
                  <span className="font-medium text-foreground">{entry.title}</span>
                  {entry.subtitle ? (
                    <span className="mt-0.5 block text-xs text-muted-foreground">{entry.subtitle}</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {entries.map(entry => (
              <button
                key={entry.id}
                type="button"
                className="flex flex-col gap-2 rounded-md border border-border bg-background p-2 text-left hover:bg-muted"
                onClick={() => onAdd(entry)}
              >
                {entry.provider ? <ProviderMark provider={entry.provider} className="h-8 w-8" /> : null}
                <span className="block text-xs font-medium leading-snug text-foreground">{entry.title}</span>
                {entry.provider ? (
                  <span className="block text-[10px] text-muted-foreground">{entry.provider}</span>
                ) : null}
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  )
}
