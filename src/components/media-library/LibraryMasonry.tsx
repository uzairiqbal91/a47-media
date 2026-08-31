'use client'

import type { MediaLibraryItem } from '@/lib/media-library/types'
import { LibraryCard } from './LibraryCard'

function groupLabel(date: string) { const today = new Date(); const value = new Date(date); return today.toDateString() === value.toDateString() ? 'Today' : 'Earlier' }

export function LibraryMasonry({ items, selecting, selectedKeys, onSelect, onFavorite, onOpen }: { items: MediaLibraryItem[]; selecting: boolean; selectedKeys: Set<string>; onSelect: (item: MediaLibraryItem) => void; onFavorite: (item: MediaLibraryItem) => void; onOpen: (item: MediaLibraryItem) => void }) {
  const groups = items.reduce<Record<string, MediaLibraryItem[]>>((all, item) => { const label = groupLabel(item.createdAt); (all[label] ??= []).push(item); return all }, {})
  return <div className="space-y-8">{Object.entries(groups).map(([label, group]) => <section key={label} aria-labelledby={`library-${label.toLowerCase()}`}><h2 id={`library-${label.toLowerCase()}`} className="mb-3 text-lg font-semibold text-foreground">{label}</h2><div aria-label="Library masonry" className="columns-2 gap-3 sm:columns-3 lg:columns-5">{group.map((item) => <LibraryCard key={item.key} item={item} selecting={selecting} selected={selectedKeys.has(item.key)} onSelect={() => onSelect(item)} onFavorite={() => onFavorite(item)} onOpen={() => onOpen(item)} />)}</div></section>)}</div>
}
