'use client'

import Image from 'next/image'
import { useState } from 'react'
import { Heart, ImageIcon, Play } from 'lucide-react'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { cn } from '@/lib/utils'
import { GenerationWaves } from '@/components/shared/GenerationWaves'
import { useLibraryVideoTile } from './use-library-video-tile'

function duration(seconds: number | null) {
  if (seconds === null) return null
  return `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`
}

export function LibraryCard({ item, onFavorite, onOpen, view = 'grid' }: { item: MediaLibraryItem; onFavorite: () => void; onOpen: () => void; view?: 'grid' | 'list' }) {
  const [previewFailed, setPreviewFailed] = useState(false)
  const [failedThumbnail, setFailedThumbnail] = useState<string | null>(null)
  const imagePreview = item.posterUrl && item.posterUrl !== failedThumbnail ? item.posterUrl : item.mediaUrl
  const unavailable = !item.mediaUrl || previewFailed
  const visual = item.type !== 'voice'
  const isList = view === 'list'
  const isProcessing = visual && ['pending', 'processing', 'downloading'].includes(item.status)
  const showVideo = item.type === 'video' && Boolean(item.mediaUrl) && !isProcessing && !previewFailed
  const videoTile = useLibraryVideoTile(showVideo ? item.mediaUrl : null)

  return <article data-presentation={visual ? 'visual-tile' : 'voice-tile'} className={cn('group relative overflow-hidden rounded-[18px]', isList ? 'flex border border-border bg-card shadow-[0_1px_2px_rgba(20,20,20,0.04)]' : visual ? 'bg-muted' : 'border border-border bg-card shadow-[0_1px_2px_rgba(20,20,20,0.04)]')}>
    <button type="button" data-media-key={item.key} aria-label={`Open ${item.type}: ${item.title}`} onClick={onOpen} className={cn('relative block w-full overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', isList ? 'h-28 w-40 shrink-0' : 'aspect-[4/3]', item.type === 'voice' && (isList ? 'flex items-center' : 'p-4 pr-12'), isProcessing && 'generation-canvas', unavailable && !isProcessing && 'opacity-70')}>
      {isProcessing && <GenerationWaves />}
      {visual && <span className="sr-only">{item.title}</span>}
      {item.type === 'image' && item.mediaUrl && !isProcessing && !previewFailed && <Image src={imagePreview!} alt={item.title} fill sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw" unoptimized onError={() => { if (imagePreview === item.posterUrl) setFailedThumbnail(item.posterUrl ?? null); else setPreviewFailed(true) }} className="object-cover" />}
      {showVideo && <>{videoTile.frame ? <img src={videoTile.frame} alt="" className="h-full w-full object-cover" /> : <video ref={videoTile.ref} crossOrigin="anonymous" src={videoTile.src} poster={item.posterUrl ?? undefined} preload={videoTile.preload} muted playsInline aria-hidden="true" onError={() => { if (videoTile.releasedRef.current) return; setPreviewFailed(true) }} className="h-full w-full object-cover" />}<span className="absolute left-1/2 top-1/2 inline-flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm"><Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" /></span>{duration(item.durationSeconds) && <span className="absolute bottom-3 left-3 rounded-full bg-black/55 px-2 py-1 text-xs font-medium text-white backdrop-blur-sm">{duration(item.durationSeconds)}</span>}</>}
      {item.type === 'voice' && <VoiceSurface item={item} compact={isList} />}
      {unavailable && !isProcessing && item.type !== 'voice' && <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-muted text-muted-foreground"><ImageIcon className="h-7 w-7" aria-hidden="true" /><span className="text-xs font-medium capitalize">{previewFailed ? 'Preview unavailable' : item.status}</span></span>}
      {item.status !== 'completed' && <span className="absolute bottom-3 left-3 rounded-full bg-black/55 px-2 py-1 text-xs font-medium text-white backdrop-blur-sm">{item.refunded ? 'Refunded' : item.status}</span>}
    </button>
    {isList && <div className="flex min-w-0 flex-1 flex-col justify-center p-4 pr-12"><p className="truncate text-sm font-semibold text-foreground">{item.title}</p><p className="mt-1 text-xs capitalize text-muted-foreground">{item.type}{item.status !== 'completed' ? ` · ${item.status}` : ''}</p></div>}

    <button type="button" aria-label={`Favourite ${item.title}`} aria-pressed={item.isFavorite} onClick={onFavorite} className={cn('absolute right-2 top-2 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full bg-card/90 shadow-sm backdrop-blur-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', item.isFavorite ? 'text-primary' : 'text-foreground/70 hover:text-primary')}><Heart className={cn('h-4 w-4', item.isFavorite && 'fill-current')} aria-hidden="true" /></button>
  </article>
}

function VoiceSurface({ item, compact }: { item: MediaLibraryItem; compact: boolean }) {
  const controls = <div className="flex items-center gap-3"><span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" /></span><div className="flex flex-1 items-center gap-1" aria-hidden="true">{[12, 22, 16, 30, 18, 25, 11, 20, 28, 14, 24].map((height, index) => <span key={index} className="w-0.5 rounded-full bg-muted-foreground/70" style={{ height }} />)}</div></div>
  if (compact) return <div className="w-full px-4">{controls}</div>
  return <div className="flex h-full flex-col justify-between">{controls}<div className="mt-8"><p className="line-clamp-2 text-base font-semibold text-foreground">{item.title}</p></div></div>
}
