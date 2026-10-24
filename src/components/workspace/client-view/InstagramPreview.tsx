'use client'

import { useState, type KeyboardEvent } from 'react'
import { Bookmark, ChevronLeft, ChevronRight, Heart, ImageOff, MessageCircle, MoreHorizontal, Send } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * How a post will look in the Instagram feed (ENG-1073).
 *
 * The media keeps the real aspect ratio of what was made (no Square/Portrait switch, Fish 5 Oct).
 * A carousel gets arrows (hidden at the ends), dots and an "i/n" counter, and Left/Right keys move it
 * while the media has focus.
 */
export interface InstagramPreviewProps {
  /** The connected Instagram handle, without "@". Falls back to the workspace name. */
  username: string | null
  /** The workspace name: the avatar's initials, and the handle when none is connected. */
  displayName: string
  images: string[]
  videoUrl?: string | null
  /** CSS aspect-ratio of the media, e.g. "1080 / 1350". */
  aspectRatio: string
  caption: string
  /** Used for the image alt text. */
  title: string
  /** The version the client asked to change: shown faded. */
  faded?: boolean
}

export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return 'A'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[1][0]).toUpperCase()
}

export function InstagramPreview({
  username,
  displayName,
  images,
  videoUrl,
  aspectRatio,
  caption,
  title,
  faded,
}: InstagramPreviewProps) {
  const pictureKey = images.join('\n')
  const [index, setIndex] = useState(0)
  const [pictureKeySeen, setPictureKeySeen] = useState(pictureKey)
  if (pictureKey !== pictureKeySeen) {
    setPictureKeySeen(pictureKey)
    setIndex(0)
  }
  const count = images.length
  const current = Math.min(index, Math.max(count - 1, 0))
  const isCarousel = count > 1
  const handle = username || displayName

  const go = (delta: number) => setIndex((i) => Math.min(Math.max(i + delta, 0), count - 1))

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!isCarousel) return
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      go(-1)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      go(1)
    }
  }

  let media
  if (videoUrl && count === 0) {
    media = (
      <video src={videoUrl} controls playsInline preload="metadata" className="block size-full bg-black object-contain">
        <track kind="captions" />
      </video>
    )
  } else if (count === 0) {
    media = (
      <div className="flex size-full flex-col items-center justify-center gap-2 bg-muted px-6 text-center text-sm text-muted-foreground">
        <ImageOff className="size-6" aria-hidden />
        The picture for this post is still being made.
      </div>
    )
  } else {
    media = (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={images[current]}
        alt={isCarousel ? `Slide ${current + 1} of ${count}: ${title}` : title}
        // ENG-1591 — contain: an older 4:5 slide in a 3:4 frame shows whole, never cropped.
        className="block size-full object-contain"
      />
    )
  }

  return (
    <figure
      aria-label="Instagram preview"
      className={cn(
        'w-full max-w-[344px] overflow-hidden rounded-control border border-border bg-white text-[13px] text-[#242424] max-md:max-w-none',
        faded && 'opacity-60 saturate-50',
      )}
    >
      <div className="flex items-center gap-2 p-2.5">
        <div
          aria-hidden="true"
          className="grid size-8 shrink-0 place-items-center rounded-full bg-[#37505C] text-[11px] font-semibold text-white"
        >
          {initialsOf(displayName)}
        </div>
        <b className="min-w-0 truncate font-semibold">{handle}</b>
        <MoreHorizontal className="ml-auto size-[18px] shrink-0" aria-hidden />
      </div>

      <div
        className="relative bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        style={{ aspectRatio }}
        {...(isCarousel
          ? {
              role: 'region',
              'aria-roledescription': 'carousel',
              'aria-label': `Carousel, ${count} slides. Use the arrow keys to move.`,
              tabIndex: 0,
              onKeyDown,
            }
          : {})}
      >
        {media}
        {isCarousel ? (
          <>
            <span
              className="absolute right-2.5 top-2.5 rounded-pill bg-[#242424]/75 px-2 py-0.5 text-xs font-semibold text-white"
              aria-live="polite"
            >
              {current + 1}/{count}
            </span>
            {current > 0 ? (
              <button
                type="button"
                onClick={() => go(-1)}
                aria-label="Previous slide"
                className="group absolute left-0.5 top-1/2 grid size-11 -translate-y-1/2 place-items-center focus-visible:outline-none"
              >
                <span className="grid size-7 place-items-center rounded-full bg-white/90 text-[#242424] shadow-[0_1px_4px_rgba(0,0,0,0.25)] group-focus-visible:ring-2 group-focus-visible:ring-ring">
                  <ChevronLeft className="size-4" aria-hidden />
                </span>
              </button>
            ) : null}
            {current < count - 1 ? (
              <button
                type="button"
                onClick={() => go(1)}
                aria-label="Next slide"
                className="group absolute right-0.5 top-1/2 grid size-11 -translate-y-1/2 place-items-center focus-visible:outline-none"
              >
                <span className="grid size-7 place-items-center rounded-full bg-white/90 text-[#242424] shadow-[0_1px_4px_rgba(0,0,0,0.25)] group-focus-visible:ring-2 group-focus-visible:ring-ring">
                  <ChevronRight className="size-4" aria-hidden />
                </span>
              </button>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="relative flex items-center gap-3.5 px-3 pb-1 pt-2.5" aria-hidden="true">
        <Heart className="size-[22px]" />
        <MessageCircle className="size-[22px]" />
        <Send className="size-[22px]" />
        {isCarousel ? (
          <span className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 gap-1" data-testid="carousel-dots">
            {images.map((url, i) => (
              <i
                key={`${i}-${url}`}
                className={cn('block size-1.5 rounded-full', i === current ? 'bg-[#0095F6]' : 'bg-[#C9CDD1]')}
                data-active={i === current ? 'true' : undefined}
              />
            ))}
          </span>
        ) : null}
        <Bookmark className="ml-auto size-[22px]" />
      </div>

      {caption ? (
        <figcaption className="whitespace-pre-line px-3 pb-3.5 pt-0.5 leading-normal">
          <b className="font-semibold">{handle}</b> {caption}
        </figcaption>
      ) : null}
    </figure>
  )
}
