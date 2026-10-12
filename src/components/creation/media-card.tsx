'use client'

import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { AudioWaveform, ImageIcon, Sparkles, Video } from 'lucide-react'
import { cn } from '@/lib/utils'
import { VisibleCardVideo } from './visible-card-video'

export interface MediaCardProps {
  title: string
  detail?: string
  posterSrc?: string | null
  videoSrc?: string | null
  kind?: 'image' | 'video' | 'audio'
  aspectRatio?: number
  style?: CSSProperties
  onOpen?: () => void
  onRecreate?: () => void
  href?: string
  openLabel?: string
  mediaKey?: string
  templateId?: string
  selected?: boolean
  paused?: boolean
  className?: string
  actions?: ReactNode
  coverLoading?: 'eager' | 'lazy'
}

export function MediaCard({ title, detail, posterSrc, videoSrc, kind = 'image', aspectRatio = 1, style,
  onOpen, onRecreate, href, openLabel, mediaKey, templateId, selected, paused, className, actions, coverLoading = 'lazy',
}: MediaCardProps) {
  const card = useRef<HTMLElement>(null)
  const pointerType = useRef('')
  const [revealed, setRevealed] = useState(false)
  useEffect(() => {
    if (!revealed) return
    const outside = (event: PointerEvent) => { if (!card.current?.contains(event.target as Node)) setRevealed(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [revealed])
  const open = (event: MouseEvent<HTMLButtonElement | HTMLAnchorElement>) => {
    const touch = pointerType.current === 'touch' || window.matchMedia('(hover: none), (pointer: coarse)').matches
    if (touch && event.detail !== 0 && !revealed) { event.preventDefault(); setRevealed(true); return }
    onOpen?.()
  }
  const Icon = { image: ImageIcon, video: Video, audio: AudioWaveform }[kind]
  const triggerProps = {
    'data-media-key': mediaKey, 'data-template-id': templateId,
    'aria-label': openLabel || `Preview ${title}`, 'aria-expanded': revealed, 'aria-current': selected ? 'true' as const : undefined,
    onClick: open, className: 'absolute inset-0 z-10 rounded-[inherit] bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage',
  }
  return <article ref={card} data-revealed={revealed} className={cn('media-card-surface relative isolate min-w-0 rounded-card bg-stage-card text-stage-foreground', selected && 'ring-2 ring-stage-accent ring-offset-2 ring-offset-stage', className)}
    style={{ aspectRatio, ...style }} onPointerDownCapture={event => { pointerType.current = event.pointerType }}
    onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setRevealed(false) }}>
    <div className="absolute inset-0 overflow-hidden rounded-[inherit]">
      <span className="absolute inset-0 flex items-center justify-center text-stage-muted"><Icon aria-hidden="true" className="size-6" strokeWidth={1.75} /></span>
      {posterSrc && <img src={posterSrc} alt="" loading={coverLoading} decoding="async" className="absolute inset-0 size-full object-cover" />}
      {videoSrc && <VisibleCardVideo key={videoSrc} src={videoSrc} poster={posterSrc} paused={paused} />}
    </div>
    {href ? <Link href={href} {...triggerProps} /> : <button type="button" {...triggerProps} />}
    <div aria-hidden="true" className="media-card-overlay pointer-events-none absolute inset-0 z-20 flex flex-col justify-end rounded-[inherit] bg-gradient-to-t from-black/85 via-black/20 to-transparent p-3">
      <span className="type-title-md line-clamp-2 break-words text-stage-foreground">{title}</span>
      {detail && <span className="type-body-sm mt-1 line-clamp-2 text-stage-muted">{detail}</span>}
    </div>
    {(onRecreate || actions) && <div className="media-card-actions absolute inset-x-2 top-2 z-30 flex items-center justify-end gap-1.5">
      {actions}
      {onRecreate && <button type="button" data-card-recreate onClick={onRecreate} aria-label={`Recreate ${title}`} className="inline-flex min-h-9 items-center gap-1.5 rounded-pill bg-primary-dark px-3 py-2 text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent min-[700px]:min-h-8">
        <Sparkles aria-hidden="true" className="size-4" strokeWidth={1.75} /><span className="type-label-sm max-[350px]:sr-only">Recreate</span>
      </button>}
    </div>}
  </article>
}
