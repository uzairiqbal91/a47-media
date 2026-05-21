'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

export interface DemoModalProps {
  /** Video source (e.g. the A47 demo MP4). */
  src: string
  /** Poster shown until the video can play. */
  poster?: string
  /** External fallback (e.g. YouTube) shown if the video fails to load. */
  fallbackUrl?: string
  /** Trigger label. */
  label?: string
  className?: string
}

/**
 * "Watch the demo" — a secondary text-link trigger that opens a full-screen
 * overlay with the demo video (native controls, sound on). The video is not
 * requested until the modal opens (preload="none"). Closes on Esc / click-outside
 * / X, traps focus, and pauses on close. On a fatal load error, shows the poster
 * plus a "Watch on YouTube" link.
 */
export function DemoModal({
  src,
  poster,
  fallbackUrl,
  label = 'Watch the demo (90s)',
  className,
}: DemoModalProps) {
  const [open, setOpen] = useState(false)
  const [errored, setErrored] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const close = useCallback(() => {
    const video = videoRef.current
    if (video) video.pause()
    setOpen(false)
    triggerRef.current?.focus()
  }, [])

  // Esc to close + focus trap while open.
  useEffect(() => {
    if (!open) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        close()
        return
      }
      if (e.key !== 'Tab') return
      const focusables = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button, [href], video, [tabindex]:not([tabindex="-1"])'
      )
      if (!focusables || focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, close])

  // Move focus into the dialog when it opens.
  useEffect(() => {
    if (open) dialogRef.current?.focus()
  }, [open])

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setErrored(false)
          setOpen(true)
        }}
        className={cn(
          'group inline-flex items-center gap-1.5 font-editorial-sans text-[15px] font-medium text-editorial-ink transition-colors hover:text-editorial-rust focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-editorial-rust focus-visible:ring-offset-2 focus-visible:ring-offset-editorial-bg',
          className
        )}
      >
        {label}
        <span aria-hidden="true" className="transition-transform duration-150 group-hover:translate-x-1">
          &rarr;
        </span>
      </button>

      {open && (
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label="A47 product demo"
          tabIndex={-1}
          onMouseDown={(e) => {
            // click-outside (on the backdrop) closes
            if (e.target === e.currentTarget) close()
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-editorial-ink/90 p-4 sm:p-8"
        >
          <div className="relative w-full max-w-[1280px]">
            <button
              type="button"
              onClick={close}
              aria-label="Close demo"
              className="absolute -top-10 right-0 inline-flex h-11 w-11 items-center justify-center rounded-sm text-white/90 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <span aria-hidden="true" className="text-2xl leading-none">&times;</span>
            </button>

            {errored ? (
              <div className="flex aspect-video w-full flex-col items-center justify-center gap-4 rounded-sm bg-editorial-callout text-center">
                <p className="font-editorial-sans text-[15px] text-editorial-muted">
                  The demo couldn&apos;t load here.
                </p>
                {fallbackUrl ? (
                  <a
                    href={fallbackUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-editorial-sans text-[15px] font-medium text-editorial-rust hover:text-editorial-rust-hover"
                  >
                    Watch on YouTube &rarr;
                  </a>
                ) : null}
              </div>
            ) : (
              <video
                ref={videoRef}
                src={src}
                poster={poster}
                controls
                autoPlay
                playsInline
                preload="none"
                onError={() => setErrored(true)}
                className="aspect-video w-full rounded-sm bg-black"
              />
            )}
          </div>
        </div>
      )}
    </>
  )
}
