'use client'

import { InspirationPlaceholder } from '@/components/dashboard/InspirationPlaceholder'
import type { InspirationItem } from '@/lib/dashboard/inspiration-catalog'

interface InspirationGalleryProps {
  items: readonly InspirationItem[]
  onSelect: (item: InspirationItem) => void
}

export function InspirationGallery({ items, onSelect }: InspirationGalleryProps) {
  if (items.length === 0) return <p className="py-12 text-center text-sm text-muted-foreground">No inspiration matches that search.</p>

  return <div className="columns-2 gap-3 sm:columns-3 sm:gap-4 xl:columns-4" aria-label="Inspiration gallery">
    {items.map((item, index) => (
      <article
        key={item.id}
        aria-label={index === 0 ? 'Featured inspiration' : undefined}
        className="mb-3 break-inside-avoid sm:mb-4"
      >
        <button
          type="button"
          aria-label={`Make something like ${item.title}`}
          onClick={() => onSelect(item)}
          className="block w-full rounded-[14px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <InspirationPlaceholder
            type={item.type}
            title={item.title}
            alt={item.alt}
            previewSrc={item.type === 'audio' ? undefined : item.previewSrc}
            posterSrc={item.type === 'image' ? undefined : item.posterSrc}
            width={item.width}
            height={item.height}
            featured={index === 0}
          />
        </button>
      </article>
    ))}
  </div>
}
