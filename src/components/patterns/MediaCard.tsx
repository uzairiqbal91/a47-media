'use client'

/**
 * patterns/MediaCard (design system C2, 22 Oct): the one media card, on the ENG-1243 / #1608 card rules
 * (hover, touch, video, Recreate / Download). TemplateCard, UseCaseCard, CreationCard and the Library
 * build on it. `ui/card` stays the plain card. Moved from creation/media-card.tsx in ENG-1714.
 */

import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { AudioWaveform, Download, ImageIcon, Loader2, Sparkles, Video } from 'lucide-react'
import { cn } from '@/lib/utils'
import { VisibleCardVideo } from '@/components/creation/visible-card-video'

/** The own-creation primary action (ENG-1309). Audio passes its format: "Download MP3". */
export interface MediaCardDownload {
  onDownload: () => void
  busy?: boolean
  format?: string
}

export interface MediaCardProps {
  title: string
  detail?: string
  posterSrc?: string | null
  fallbackPosterSrc?: string | null
  videoSrc?: string | null
  kind?: 'image' | 'video' | 'audio'
  aspectRatio?: number
  style?: CSSProperties
  onOpen?: () => void
  onRecreate?: () => void
  /** Own creations get Download in the place Recreate takes on templates. */
  download?: MediaCardDownload
  href?: string
  openLabel?: string
  mediaKey?: string
  templateId?: string
  selected?: boolean
  paused?: boolean
  className?: string
  actions?: ReactNode
  /** Replaces the kind icon in the cover, e.g. the generating tile's bar (ENG-1307). */
  body?: ReactNode
  /**
   * `visible` (ENG-1316 Part B): the still is only requested once the card is within 600 px of the
   * screen. Native `lazy` does not hold back stills that arrive in a streamed (hidden) block.
   */
  coverLoading?: 'eager' | 'lazy' | 'visible'
}

const primaryAction = 'inline-flex min-h-9 items-center gap-1.5 rounded-pill px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent min-[700px]:min-h-8'

export function MediaCard({ title, detail, posterSrc, fallbackPosterSrc, videoSrc, kind = 'image', aspectRatio = 1, style,
  onOpen, onRecreate, download, href, openLabel, mediaKey, templateId, selected, paused, className, actions, body, coverLoading = 'lazy',
}: MediaCardProps) {
  const card = useRef<HTMLElement>(null)
  const pointerType = useRef('')
  const [revealed, setRevealed] = useState(false)
  const [coverStage, setCoverStage] = useState<'poster' | 'fallback' | 'none'>('poster')
  useEffect(() => { setCoverStage('poster') }, [posterSrc, fallbackPosterSrc])
  const showingPoster = coverStage === 'poster' && Boolean(posterSrc)
  const [near, setNear] = useState(coverLoading !== 'visible')
  useEffect(() => {
    if (coverLoading !== 'visible' || near) return
    const target = card.current
    if (!target || typeof IntersectionObserver === 'undefined') { setNear(true); return }
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setNear(true) }, { rootMargin: '600px 0px' })
    observer.observe(target)
    return () => observer.disconnect()
  }, [coverLoading, near])
  const cover = !near
    ? null
    : showingPoster
      ? posterSrc
      : coverStage !== 'none' && fallbackPosterSrc && fallbackPosterSrc !== posterSrc
        ? fallbackPosterSrc
        : null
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
    onClick: open, className: 'media-card-open absolute inset-0 z-10 rounded-[inherit] bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage',
  }
  return <article ref={card} data-revealed={revealed} className={cn('media-card-surface relative isolate min-w-0 rounded-card bg-stage-card text-stage-foreground', selected && 'ring-2 ring-stage-accent ring-offset-2 ring-offset-stage', className)}
    style={{ aspectRatio, ...style }} onPointerDownCapture={event => { pointerType.current = event.pointerType }}
    onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setRevealed(false) }}>
    <div className="absolute inset-0 overflow-hidden rounded-[inherit]">
      {body ?? <span data-cover="placeholder" className="absolute inset-0 flex items-center justify-center bg-muted text-muted-foreground"><Icon aria-hidden="true" className="size-6" strokeWidth={1.75} /></span>}
      {cover && <img src={cover} alt="" loading={coverLoading === 'eager' ? 'eager' : 'lazy'} decoding="async" onError={() => setCoverStage(showingPoster ? 'fallback' : 'none')} className="absolute inset-0 size-full object-cover" />}
      {videoSrc && <VisibleCardVideo key={videoSrc} src={videoSrc} poster={cover} paused={paused} />}
    </div>
    {href ? <Link href={href} {...triggerProps} /> : <button type="button" {...triggerProps} />}
    <div aria-hidden="true" className="media-card-overlay pointer-events-none absolute inset-0 z-20 flex flex-col justify-end rounded-[inherit] bg-gradient-to-t from-black/85 via-black/20 to-transparent p-3">
      <span className="type-title-md line-clamp-2 break-words text-stage-foreground">{title}</span>
      {detail && <span className="type-body-sm mt-1 line-clamp-2 text-stage-muted">{detail}</span>}
    </div>
    {(onRecreate || download || actions) && <div className="media-card-actions absolute inset-x-2 top-2 z-30 flex items-center justify-end gap-1.5">
      {actions}
      {download && <button type="button" data-card-primary onClick={download.onDownload} disabled={download.busy} aria-busy={download.busy || undefined}
        aria-label={`Download ${title}${download.format ? `, ${download.format}` : ''}`} className={cn(primaryAction, 'a47-press-icon bg-black/50 text-white disabled:cursor-progress')}>
        {download.busy ? <Loader2 aria-hidden="true" className="size-4 animate-spin" strokeWidth={1.75} /> : <Download aria-hidden="true" className="size-4" strokeWidth={1.75} />}
        <span className="type-label-sm max-[350px]:sr-only">{download.format ? `Download ${download.format}` : 'Download'}</span>
      </button>}
      {onRecreate && <button type="button" data-card-primary onClick={onRecreate} aria-label={`Recreate ${title}`} className={cn(primaryAction, 'bg-primary-dark text-primary-foreground')}>
        <Sparkles aria-hidden="true" className="size-4" strokeWidth={1.75} /><span className="type-label-sm max-[350px]:sr-only">Recreate</span>
      </button>}
    </div>}
  </article>
}
