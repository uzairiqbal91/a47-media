'use client'

import { InspirationPlaceholder } from '@/components/dashboard/InspirationPlaceholder'
import type { InspirationItem } from '@/lib/dashboard/inspiration-catalog'

interface InspirationGalleryProps { items: readonly InspirationItem[]; onSelect: (item: InspirationItem) => void }

function desktopTileClass(item: InspirationItem, index: number) {
  if (index === 0) return 'lg:col-span-6 lg:row-span-4'
  if (item.width > item.height) return 'lg:col-span-6 lg:row-span-3'
  if (item.width === item.height) return 'lg:col-span-3 lg:row-span-3'
  return 'lg:col-span-3 lg:row-span-4'
}

export function InspirationGallery({ items, onSelect }: InspirationGalleryProps) {
  if (items.length === 0) return <p className="py-12 text-center text-sm text-muted-foreground">No inspiration matches that search.</p>
  return <div className="columns-2 gap-3 sm:columns-3 lg:grid lg:auto-rows-[84px] lg:grid-cols-12 lg:gap-4 lg:[grid-auto-flow:dense]" aria-label="Inspiration gallery">
    {items.map((item, index) => <article key={item.id} aria-label={index === 0 ? 'Featured inspiration' : undefined} className={`mb-3 break-inside-avoid lg:mb-0 lg:h-full ${desktopTileClass(item, index)}`}><button type="button" aria-label={`Make something like ${item.title}`} onClick={() => onSelect(item)} className="block w-full rounded-[14px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 lg:h-full"><InspirationPlaceholder type={item.type} title={item.title} alt={item.alt} previewSrc={item.previewSrc} posterSrc={item.posterSrc} width={item.width} height={item.height} featured={index === 0} /></button></article>)}
  </div>
}
