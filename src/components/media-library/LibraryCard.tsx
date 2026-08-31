'use client'

import Image from 'next/image'
import { Check, Heart, ImageIcon, Mic, Play } from 'lucide-react'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { cn } from '@/lib/utils'

function duration(seconds: number | null) {
  if (seconds === null) return null
  return `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`
}

function imageAspect(item: MediaLibraryItem) {
  const variant = Number.parseInt(item.id.slice(-1), 16) % 3
  return ['aspect-[4/5]', 'aspect-square', 'aspect-[3/2]'][Number.isNaN(variant) ? 0 : variant]
}

function videoAspect(item: MediaLibraryItem) {
  const ratio = item.videoOptions?.ratio
  if (ratio === '9:16') return 'aspect-[9/16]'
  if (ratio === '1:1') return 'aspect-square'
  if (ratio === '4:3') return 'aspect-[4/3]'
  return 'aspect-video'
}

export function LibraryCard({ item, selecting, selected, onSelect, onFavorite, onOpen }: { item: MediaLibraryItem; selecting: boolean; selected: boolean; onSelect: () => void; onFavorite: () => void; onOpen: () => void }) {
  const unavailable = !item.mediaUrl
  const visual = item.type !== 'voice'
  const aspect = item.type === 'image' ? imageAspect(item) : item.type === 'video' ? videoAspect(item) : undefined

  return <article data-presentation={visual ? 'visual-tile' : 'voice-tile'} className={cn('group relative mb-3 break-inside-avoid overflow-hidden rounded-[14px]', visual ? 'bg-muted' : 'border border-border bg-card shadow-[0_1px_2px_rgba(20,20,20,0.04)]')}>
    <button type="button" data-media-key={item.key} aria-label={`Open ${item.type}: ${item.title}`} onClick={onOpen} className={cn('relative block w-full overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', item.type === 'voice' ? 'min-h-48 p-4 pr-12' : aspect, unavailable && 'opacity-70')}>
      {visual && <span className="sr-only">{item.title}</span>}
      {item.type === 'image' && item.mediaUrl && <Image src={item.mediaUrl} alt={item.title} fill sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 20vw" unoptimized className="object-cover transition-transform duration-300 group-hover:scale-[1.015]" />}
      {item.type === 'video' && item.mediaUrl && <><video src={item.mediaUrl} poster={item.posterUrl ?? undefined} preload="metadata" muted playsInline aria-hidden="true" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.015]" /><span className="absolute left-1/2 top-1/2 inline-flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm"><Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" /></span>{duration(item.durationSeconds) && <span className="absolute bottom-3 left-3 rounded-full bg-black/55 px-2 py-1 text-xs font-medium text-white backdrop-blur-sm">{duration(item.durationSeconds)}</span>}</>}
      {item.type === 'voice' && <VoiceSurface item={item} />}
      {unavailable && item.type !== 'voice' && <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-muted text-muted-foreground"><ImageIcon className="h-7 w-7" aria-hidden="true" /><span className="text-xs font-medium capitalize">{item.status}</span></span>}
      {item.status !== 'completed' && <span className="absolute bottom-3 left-3 rounded-full bg-black/55 px-2 py-1 text-xs font-medium text-white backdrop-blur-sm">{item.refunded ? 'Refunded' : item.status}</span>}
    </button>

    {!selecting && <button type="button" aria-label={`Favourite ${item.title}`} aria-pressed={item.isFavorite} onClick={onFavorite} className={cn('absolute right-2 top-2 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full bg-card/90 shadow-sm backdrop-blur-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', item.isFavorite ? 'text-primary' : 'text-foreground/70 hover:text-primary')}><Heart className={cn('h-4 w-4', item.isFavorite && 'fill-current')} aria-hidden="true" /></button>}
    {selecting && <label className="absolute left-2 top-2 z-10 inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-white/70 bg-black/55 text-white backdrop-blur-sm"><input type="checkbox" aria-label={`Select ${item.title}`} checked={selected} onChange={onSelect} className="sr-only" />{selected && <Check className="h-4 w-4" aria-hidden="true" />}</label>}
  </article>
}

function VoiceSurface({ item }: { item: MediaLibraryItem }) {
  return <div className="flex h-full flex-col justify-between"><div className="flex items-center gap-3"><span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary"><Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" /></span><div className="flex flex-1 items-center gap-1" aria-hidden="true">{[12, 22, 16, 30, 18, 25, 11, 20, 28, 14, 24].map((height, index) => <span key={index} className="w-0.5 rounded-full bg-muted-foreground/70" style={{ height }} />)}</div></div><div className="mt-8"><p className="line-clamp-2 text-base font-semibold text-foreground">{item.title}</p><div className="mt-3 flex items-center justify-between text-sm text-muted-foreground"><span className="inline-flex items-center gap-1"><Mic className="h-4 w-4" aria-hidden="true" /> Voice</span><span className="font-medium text-primary">{duration(item.durationSeconds) ?? '—'}</span></div></div></div>
}
