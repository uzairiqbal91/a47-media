'use client'

import { GENJUTSU_RESTYLE_STYLES, genjutsuRestyleStylePreviewUrl } from '@/lib/ai/genjutsu-restyle-styles'
import { cn } from '@/lib/utils'

/** Picture picker for Restyle. The id under each picture is what the job sends. */
export function GenjutsuStyleGrid({
  selectedId,
  onSelect,
}: {
  selectedId: string
  onSelect: (id: string) => void
}) {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  return (
    <div className="grid grid-cols-2 gap-2" role="listbox" aria-label="Restyle styles">
      {GENJUTSU_RESTYLE_STYLES.map(style => {
        const selected = style.id === selectedId
        return (
          <button
            key={style.id}
            type="button"
            role="option"
            aria-selected={selected}
            onClick={() => onSelect(style.id)}
            className={cn(
              'rounded-lg border bg-card p-1 text-left transition-colors',
              selected ? 'border-primary ring-1 ring-primary' : 'border-border hover:border-primary/40',
            )}
          >
            <img
              src={genjutsuRestyleStylePreviewUrl(base, style.id)}
              alt=""
              className="aspect-video w-full rounded-md object-cover"
            />
            <span className="mt-1 block px-0.5 text-[11px] leading-tight text-foreground">{style.name}</span>
          </button>
        )
      })}
    </div>
  )
}
