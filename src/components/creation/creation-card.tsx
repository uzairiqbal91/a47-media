'use client'

/**
 * A47 New Direction · Creation card (Figma 26:421: State = Default / Selected / Generating / Failed)
 * + the polite live region for generating / ready (README › A11y).
 * Goes to: src/components/creation/creation-card.tsx
 * Replaces: src/components/ai-images/ImageCard.tsx in grid view (desktop). ImageCard's hover toolbar
 *           (download / retry / delete on the card) has no place in the new design: those actions live in
 *           the preview panel. TBC (Fish): confirm the card loses them.
 *
 * Card: flex column, gap 8: square media (radius/card) · title (title/md, 1 line …) · meta (body/sm, muted).
 *   default    the media; the whole card is a button that opens the preview; focus moves into the dialog.
 *   selected   the item open in the preview: 2 px accent/on-stage ring on the media (inside the edge, so
 *              the image doesn't shift). Not the newest item (critique 25 Sep: ring only while open).
 *   generating the pending card, first in the grid, replaced IN PLACE when done (keep the same React key).
 *              surface/stage-raised + 1 px border/on-stage; "Generating…" + a 120 × 4 bar that fills,
 *              linear. Nothing pulses, no shimmer. Meta: "1 of 4 · about 20 s".
 *   failed     "Didn't work" + "Try again" (re-runs the same prompt and settings). Meta: credits returned
 *              (refund policy is open question 5: Build note).
 * Missing thumbnail / slow image: surface/stage-raised at the same ratio, media-type icon centred in
 *   text/on-stage-muted (Icon/image, video, wave). No shimmer.
 * States: press .97. Focus: 2 px accent/on-stage ring, 2 px gap (drawn around the whole card).
 * TBC: hover (none drawn). List view (not drawn).
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { AudioWaveform, ImageIcon, Video } from 'lucide-react'
import { cn } from '@/lib/utils'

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
  /** Image, or a video's poster frame. Clips never autoplay here. */
  src?: string | null
  /**
   * Video with no poster image (AI videos store none): the clip's first frame, drawn by a paused
   * <video preload="metadata">. Never plays on the card. Ignored when `src` is set.
   */
  videoSrc?: string | null
  /**
   * Generating only, 0–1. TBC (jobs API): no real progress yet. Until there is, pass
   * min(elapsed / estimate, 0.95) with the same estimate the meta line shows ("about 20 s").
   */
  progress?: number | null
  onOpen?: () => void
  onRetry?: () => void
  className?: string
}

const stageFocus =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage'

const KIND_ICON = { image: ImageIcon, video: Video, audio: AudioWaveform } as const

export function CreationCard({ id, state, title, meta, kind = 'image', src, videoSrc, progress, onOpen, onRetry, className }: CreationCardProps) {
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
