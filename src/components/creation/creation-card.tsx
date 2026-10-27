'use client'

/** Saved square grid cards share media, hover actions and visible playback. List view is CreationRow (ENG-1311). */

import { useCallback, useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { MediaCard, type MediaCardDownload } from '@/components/patterns/MediaCard'
import { GeneratingTile } from './generating-tile'
import { PlainButton } from '@/components/ui/plain-button'

export type CreationCardState = 'default' | 'selected' | 'generating' | 'failed' | 'cancelled'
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
  fallbackSrc?: string | null
  /** Grid clips loop while visible (list view uses CreationRow, ENG-1311). */
  videoSrc?: string | null
  /** Generating only: real progress (0–1) from a jobs API. Without it the bar fills with time (ENG-1307). */
  progress?: number | null
  /** Generating only: the row's created_at and the usual duration (`estimateGenerationSeconds`). */
  startedAt?: string
  estimateSeconds?: number
  /** Generating only: the 200 ms run to 100% before the media replaces the tile. */
  finishing?: boolean
  /** Generating only: leads the time line, e.g. "1 of 4". */
  lead?: string
  /** Cancelled only: the credits came back (`credits_refunded`), read from the row after the cancel. */
  refunded?: boolean
  /** The preview is open on this card. Ready cards also treat `state="selected"` as on. */
  selected?: boolean
  onOpen?: () => void
  onRetry?: () => void
  /** Completed with a file only (ENG-1309). Own creations never show Recreate; it lives in the preview. */
  download?: MediaCardDownload
  paused?: boolean
  className?: string
}

const stageFocus =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage'


export function CreationCard({ id, state, title, meta, kind = 'image', src, fallbackSrc, videoSrc, progress, startedAt, estimateSeconds = 60, finishing, lead, refunded = false, selected = false, onOpen, onRetry, download, paused, className }: CreationCardProps) {
  const text = (
    <>
      <span className="type-title-md block truncate text-stage-foreground">{title}</span>
      <span className="type-body-sm block truncate text-stage-muted">{meta}</span>
    </>
  )

  if (state === 'generating') return <GeneratingTile id={id} title={title} kind={kind} startedAt={startedAt ?? ''}
    estimateSeconds={estimateSeconds} finishing={finishing} progress={progress} lead={lead} selected={selected} onOpen={onOpen} className={className} />

  // ENG-1308: a still tile with no bar. It opens the preview, which offers "Create again"; no Download.
  if (state === 'cancelled') return <MediaCard title={title} kind={kind} aspectRatio={1} mediaKey={id} selected={selected} onOpen={onOpen}
    openLabel={`Open ${title}, cancelled`} className={className}
    body={<span className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-4 text-center">
      <span className="type-title-md text-stage-foreground">Cancelled</span>
      {refunded && <span className="type-body-sm text-stage-muted">Credits returned</span>}
    </span>} />

  if (state === 'failed') {
    return (
      <div className={cn('flex flex-col gap-2', className)}>
        <div className="flex aspect-square w-full flex-col items-center justify-center gap-3 overflow-hidden rounded-card border border-stage-border bg-stage-card">
          <span className="type-body-sm text-stage-foreground">Didn’t work</span>
          {onRetry && (
            <PlainButton
              onClick={onRetry}
              aria-label={`Try again: ${title}`}
              className={cn('a47-press type-title-md rounded-control text-stage-accent', stageFocus)}
            >
              Try again
            </PlainButton>
          )}
        </div>
        {text}
      </div>
    )
  }

  return <MediaCard title={title} detail={meta} kind={kind} posterSrc={src} fallbackPosterSrc={fallbackSrc} videoSrc={videoSrc}
    mediaKey={id} selected={selected || state === 'selected'} aspectRatio={1} onOpen={onOpen} download={download} paused={paused} className={className} />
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
