'use client'

import type { MediaLibraryItem } from '@/lib/media-library/types'
import { LibraryCard } from './LibraryCard'

function groupLabel(date: string) {
  const today = new Date()
  const value = new Date(date)
  return today.toDateString() === value.toDateString() ? 'Today' : 'Earlier'
}

interface LibraryGridProps {
  items: MediaLibraryItem[]
  onFavorite: (item: MediaLibraryItem) => void
  onOpen: (item: MediaLibraryItem) => void
}

export function LibraryGrid({ items, onFavorite, onOpen }: LibraryGridProps) {
  const groups = items.reduce<Record<string, MediaLibraryItem[]>>((all, item) => {
    const label = groupLabel(item.createdAt)
    const group = all[label] ?? []
    group.push(item)
    all[label] = group
    return all
  }, {})

  return (
    <div className="space-y-8">
      {Object.entries(groups).map(([label, group]) => (
        <section key={label} aria-labelledby={`library-${label.toLowerCase()}`}>
          <h2 id={`library-${label.toLowerCase()}`} className="mb-3 text-lg font-semibold text-foreground">
            {label}
          </h2>
          <div aria-label="Library grid" className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {group.map((item) => (
              <LibraryCard
                key={item.key}
                item={item}
                onFavorite={() => onFavorite(item)}
                onOpen={() => onOpen(item)}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
