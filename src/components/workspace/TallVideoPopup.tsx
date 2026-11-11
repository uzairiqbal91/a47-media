'use client'

/**
 * ENG-2039 — a review card's clip, opened big. The browser's own full screen fills a landscape
 * screen and keeps the card's `object-cover`, so a vertical clip came out sideways and cropped. This
 * pop-up is as tall as the window on a dark backdrop (GetYourGuide's story viewer), shows the whole
 * frame whatever its shape, and plays with sound: the person opened it to watch and read it.
 *
 * With `startSeconds`/`endSeconds` it plays only that part (the seconds a plan uses): it starts
 * there, stops at the end, and starts over from the beginning of the part when played again.
 */
import { useRef } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

export interface TallVideoPopupProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  src: string
  poster?: string
  /** Says what the video is, above it (e.g. "Original clip from @apnews"). */
  title: string
  /** A second line under the title. */
  note?: string
  startSeconds?: number
  endSeconds?: number
}

/** The `#t=` media fragment for a part of a video; none when the whole video plays. PURE. */
export function partFragment(start?: number, end?: number): string {
  if (start == null && end == null) return ''
  if (end != null && end > (start ?? 0)) return `#t=${start ?? 0},${end}`
  return start ? `#t=${start}` : ''
}

/** The see-through area around the clip and its words. */
function isBackdrop(target: EventTarget): boolean {
  return target instanceof HTMLElement && target.hasAttribute('data-popup-backdrop')
}

export function TallVideoPopup({ open, onOpenChange, src, poster, title, note, startSeconds, endSeconds }: TallVideoPopupProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  // A drag of the bar that ends beside the video clicks the backdrop: close only when the press began there too.
  const pressedBackdrop = useRef(false)
  const start = startSeconds ?? 0
  const end = endSeconds != null && endSeconds > start ? endSeconds : null

  // The fragment starts and stops the part; these keep a drag of the bar inside it too.
  const keepInPart = () => {
    const video = videoRef.current
    if (!video || end == null) return
    // Moved only when clearly outside, so the move's own `seeked` does not move it again.
    if (video.currentTime > end + 0.05) { video.pause(); video.currentTime = end }
    else if (video.currentTime >= end && !video.paused) video.pause()
    else if (video.currentTime < start - 0.25) video.currentTime = start
  }
  const replayPart = () => {
    const video = videoRef.current
    if (video && end != null && video.currentTime >= end - 0.05) video.currentTime = start
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The whole window, see-through: the clip sits on the dark overlay; a click beside it closes. */}
      <DialogContent
        overlayClassName="bg-black/85"
        // `animate-none`: the base slides in by half its own size, which is the whole window here. The last
        // child is the dialog's own ✕, drawn for a light card: light on the dark overlay here.
        className="theme-creator left-0 top-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col items-center justify-center gap-2 border-0 bg-transparent p-4 shadow-none data-[state=closed]:animate-none data-[state=open]:animate-none sm:rounded-none [&>button:last-child]:rounded-full [&>button:last-child]:bg-white/15 [&>button:last-child]:text-white [&>button:last-child]:opacity-100 [&>button:last-child:hover]:bg-white/25"
        data-popup-backdrop
        onPointerDown={(e) => { pressedBackdrop.current = isBackdrop(e.target) }}
        onClick={(e) => { if (isBackdrop(e.target) && pressedBackdrop.current) onOpenChange(false) }}
        data-testid="tall-video-popup"
      >
        <div className="max-w-[min(100%,560px)] shrink-0 pr-12 text-center text-white">
          <DialogTitle className="text-sm font-semibold text-white">{title}</DialogTitle>
          {note
            ? <DialogDescription className="text-xs text-white/75">{note}</DialogDescription>
            : <DialogDescription className="sr-only">The video, shown whole.</DialogDescription>}
        </div>
        {/* Height-led: a tall clip fills the height the words leave, a wide one is held by the width; never cropped. */}
        <div className="flex min-h-0 w-full flex-1 items-center justify-center" data-popup-backdrop>
          <video
            ref={videoRef}
            src={`${src}${partFragment(startSeconds, endSeconds)}`}
            poster={poster}
            className="h-full w-auto max-w-full rounded-lg bg-black object-contain"
            controls
            autoPlay
            playsInline
            preload="auto"
            onTimeUpdate={keepInPart}
            onSeeked={keepInPart}
            onPlay={replayPart}
          />
        </div>
      </DialogContent>
    </Dialog>
  )
}
