'use client'

import { InspirationPlaceholder } from '@/components/dashboard/InspirationPlaceholder'
import type { InspirationItem } from '@/lib/dashboard/inspiration-catalog'

interface InspirationGalleryProps { items: readonly InspirationItem[]; onSelect: (item: InspirationItem) => void }

export function InspirationGallery({ items, onSelect }: InspirationGalleryProps) {
  if (items.length === 0) return <p className="py-12 text-center text-sm text-muted-foreground">No inspiration matches that search.</p>
  return <div className="columns-2 gap-3 sm:columns-3 lg:columns-4 2xl:columns-5" aria-label="Inspiration gallery">
    {items.map((item) => <article key={item.id} className="mb-3 break-inside-avoid"><button type="button" aria-label={`Make something like ${item.title}`} onClick={() => onSelect(item)} className="block w-full rounded-[14px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"><InspirationPlaceholder type={item.type} title={item.title} alt={item.alt} previewSrc={item.previewSrc} posterSrc={item.posterSrc} width={item.width} height={item.height} /></button></article>)}
  </div>
}
