'use client'

/** Saved square grid cards share media, hover actions and visible playback; list cards retain their existing presentation. */

import { useCallback, useEffect, useRef, useState } from 'react'
import { AudioWaveform, ImageIcon, Video } from 'lucide-react'
import { cn } from '@/lib/utils'
import { MediaCard, type MediaCardDownload } from './media-card'

export type CreationCardState = 'default' | 'selected' | 'generating' | 'failed'
export type CreationKind = 'image' | 'video' | 'audio'

export interface CreationCardProps {
  /**
   * The media key, `image:<uuid>` (MediaLibraryItem.key). Rendered as data-media-key so the preview can
   * return focus here, and use it as the React key. Today's placeholders get new ids when results land,
   * so the card remounts in the same slot; with a jobs API that keeps one id, it will swap in place.
   */
  id: string
  state: CreationCardState
  title: string
  /** "Seedream 5.0 · 2K" · "1 of 4 · about 20 s" · "4 credits returned" (TBC copy + policy) */
  meta: string
  kind?: CreationKind
  /** Image or poster, kept behind a video until its first playable frame. */
  src?: string | null
  /** Grid clips loop while visible; list thumbnails retain a paused first frame. */
  videoSrc?: string | null
  /**
   * Generating only, 0–1. TBC (jobs API): no real progress yet. Until there is, pass
   * min(elapsed / estimate, 0.95) with the same estimate the meta line shows ("about 20 s").
   */
  progress?: number | null
  onOpen?: () => void
  onRetry?: () => void
  /** Completed with a file only (ENG-1309). Own creations never show Recreate; it lives in the preview. */
  download?: MediaCardDownload
  paused?: boolean
  variant?: 'grid' | 'list'
  className?: string
}

const stageFocus =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage'

const KIND_ICON = { image: ImageIcon, video: Video, audio: AudioWaveform } as const

export function CreationCard({ id, state, title, meta, kind = 'image', src, videoSrc, progress, onOpen, onRetry, download, paused, variant = 'grid', className }: CreationCardProps) {
  const text = (
    <>
      <span className="type-title-md block truncate text-stage-foreground">{title}</span>
      <span className="type-body-sm block truncate text-stage-muted">{meta}</span>
    </>
  )

  if (state === 'generating' || state === 'failed') {
    const failed = state === 'failed'
    const value = Math.min(Math.max(progress ?? 0, 0), 1)
    return (
      <div className={cn('flex flex-col gap-2', className)} aria-busy={failed ? undefined : true}>
        <div className="flex aspect-square w-full flex-col items-center justify-center gap-3 overflow-hidden rounded-card border border-stage-border bg-stage-card">
          <span className={cn('type-body-sm', failed ? 'text-stage-foreground' : 'text-stage-muted')}>
            {failed ? 'Didn’t work' : 'Generating…'}
          </span>
          {failed ? (
            onRetry && (
              <button
                type="button"
                onClick={onRetry}
                aria-label={`Try again: ${title}`}
                className={cn('a47-press type-title-md rounded-control text-stage-accent', stageFocus)}
              >
                Try again
              </button>
            )
          ) : (
            <span
              role="progressbar"
              aria-label={`Generating ${title}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(value * 100)}
              aria-valuetext={meta}
              className="relative block h-1 w-[120px] overflow-hidden rounded-pill bg-stage-control"
            >
              {/* translateX, not width: transform-only, and the rounded end keeps its shape. */}
              <span
                className="absolute inset-0 rounded-pill bg-stage-accent transition-transform duration-1000 ease-linear motion-reduce:transition-none"
                style={{ transform: `translateX(${(value - 1) * 100}%)` }}
              />
            </span>
          )}
        </div>
        {text}
      </div>
    )
  }

  if (variant === 'grid') return <MediaCard title={title} detail={meta} kind={kind} posterSrc={src} videoSrc={videoSrc}
    mediaKey={id} selected={state === 'selected'} aspectRatio={1} onOpen={onOpen} download={download} paused={paused} className={className} />

  const Icon = KIND_ICON[kind]
  return (
    <button
      type="button"
      onClick={onOpen}
      data-media-key={id}
      className={cn('a47-press flex w-full flex-col gap-2 rounded-card text-left', stageFocus, className)}
    >
      <span
        className={cn(
          'relative block aspect-square w-full overflow-hidden rounded-card bg-stage-card',
          state === 'selected' &&
            "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border-2 after:border-stage-accent after:content-['']",
        )}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" />
        ) : videoSrc ? (
          // #t=0.1 asks for the first frame; muted + no autoplay, and hidden from AT (the button names it).
          <video
            src={`${videoSrc}#t=0.1`}
            muted
            playsInline
            preload="metadata"
            aria-hidden="true"
            tabIndex={-1}
            className="pointer-events-none absolute inset-0 size-full object-cover"
          />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center text-stage-muted">
            <Icon aria-hidden="true" className="size-6" strokeWidth={1.75} />
          </span>
        )}
      </span>
      {text}
    </button>
  )
}

/**
 * Polite announcements for a batch (README › A11y): "Generating 4 images", then "4 images ready".
 * Controlled on purpose: the studio knows when a submit is accepted and when its results land
 * (AiImageStudio's submit / poll), so it calls `announce()` at those two moments.
 *
 *   const { message, announce } = useAnnouncer()
 *   announce(generatingCopy('image', 4))            // submit accepted
 *   announce(readyCopy('image', 3, 1))              // batch settled
 *   <LiveRegion message={message} />                // once per stage
 */
export function useAnnouncer() {
  const [message, setMessage] = useState('')
  const frame = useRef<number | null>(null)

  const announce = useCallback((next: string) => {
    // Clear first so the same sentence twice in a row is still read out.
    setMessage('')
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => setMessage(next))
  }, [])

  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
  }, [])

  return { message, announce }
}

export function LiveRegion({ message }: { message: string }) {
  return (
    <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
      {message}
    </p>
  )
}

const plural = (noun: string, count: number) => (count === 1 ? noun : `${noun}s`)

/** "Generating 4 images" (README copy). */
export const generatingCopy = (noun: CreationKind | 'voiceover', count: number) => `Generating ${count} ${plural(noun, count)}`

/**
 * "4 images ready" (README copy). With failures: "3 images ready, 1 didn’t work".
 * TBC (Fish): the failure half is new copy; the README only gives the all-ready sentence.
 */
export const readyCopy = (noun: CreationKind | 'voiceover', ready: number, failed = 0) =>
  failed > 0 ? `${ready} ${plural(noun, ready)} ready, ${failed} didn’t work` : `${ready} ${plural(noun, ready)} ready`
