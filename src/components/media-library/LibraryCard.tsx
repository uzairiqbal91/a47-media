'use client'

import Image from 'next/image'
import { Check, Heart, ImageIcon, Mic, Play } from 'lucide-react'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { cn } from '@/lib/utils'

function duration(seconds: number | null) { if (seconds === null) return null; return `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}` }

export function LibraryCard({ item, selecting, selected, onSelect, onFavorite, onOpen }: { item: MediaLibraryItem; selecting: boolean; selected: boolean; onSelect: () => void; onFavorite: () => void; onOpen: () => void }) {
  const unavailable = !item.mediaUrl
  return <article className="group relative break-inside-avoid overflow-hidden rounded-lg border border-border bg-card">
    <button type="button" data-media-key={item.key} aria-label={`Open ${item.type}: ${item.title}`} onClick={onOpen} className={cn('relative block w-full overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', item.type === 'voice' ? 'min-h-48 p-4' : 'aspect-[4/5] bg-muted', unavailable && 'opacity-70')}>
      {item.type === 'image' && item.mediaUrl && <Image src={item.mediaUrl} alt={item.title} fill sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw" unoptimized className="object-cover" />}
      {item.type === 'video' && item.mediaUrl && <><video src={item.mediaUrl} poster={item.posterUrl ?? undefined} preload="metadata" muted playsInline aria-hidden="true" className="h-full w-full object-cover" /><span className="absolute bottom-3 left-3 inline-flex h-10 w-10 items-center justify-center rounded-full border border-primary-foreground bg-secondary/80 text-secondary-foreground"><Play className="h-4 w-4 fill-current" aria-hidden="true" /></span>{duration(item.durationSeconds) && <span className="absolute bottom-3 right-3 text-sm font-medium text-primary-foreground">{duration(item.durationSeconds)}</span>}</>}
      {item.type === 'voice' && <VoiceSurface item={item} />}
      {unavailable && item.type !== 'voice' && <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-muted text-muted-foreground"><ImageIcon className="h-7 w-7" aria-hidden="true" /><span className="text-xs font-medium capitalize">{item.status}</span></span>}
      {item.status !== 'completed' && <span className="absolute left-3 top-3 rounded-sm bg-secondary px-2 py-1 text-xs font-medium text-secondary-foreground">{item.refunded ? 'Refunded' : item.status}</span>}
    </button>
    <div className="flex items-center justify-between gap-2 p-3">
      <p className="line-clamp-1 min-w-0 text-sm font-medium text-foreground">{item.title}</p>
      {!selecting && <button type="button" aria-label={`Favourite ${item.title}`} aria-pressed={item.isFavorite} onClick={onFavorite} className={cn('inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', item.isFavorite ? 'text-primary' : 'text-muted-foreground hover:text-primary')}><Heart className={cn('h-4 w-4', item.isFavorite && 'fill-current')} aria-hidden="true" /></button>}
    </div>
    {selecting && <label className="absolute left-3 top-3 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-sm border border-primary-foreground bg-secondary/80 text-secondary-foreground"><input type="checkbox" aria-label={`Select ${item.title}`} checked={selected} onChange={onSelect} className="sr-only" />{selected && <Check className="h-4 w-4" aria-hidden="true" />}</label>}
  </article>
}

function VoiceSurface({ item }: { item: MediaLibraryItem }) { return <div className="flex h-full flex-col justify-between"><div className="flex items-center gap-3"><span className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-border"><Play className="h-4 w-4 fill-current" aria-hidden="true" /></span><div className="flex flex-1 items-center gap-1" aria-hidden="true">{[12, 22, 16, 30, 18, 25, 11, 20, 28, 14, 24].map((height, index) => <span key={index} className="w-0.5 bg-muted-foreground" style={{ height }} />)}</div></div><div><p className="line-clamp-2 text-base font-medium text-foreground">{item.title}</p><div className="mt-3 flex items-center justify-between text-sm text-muted-foreground"><span className="inline-flex items-center gap-1"><Mic className="h-4 w-4" aria-hidden="true" /> Voice</span><span className="font-medium text-primary">{duration(item.durationSeconds) ?? '—'}</span></div></div></div> }
