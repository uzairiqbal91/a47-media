'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { cn } from '@/lib/utils'

const modalListeners = new Set<() => void>()
let modalObserver: MutationObserver | null = null
let modalOpen = false
const readModal = () => Boolean(document.querySelector('[role="dialog"][data-state="open"], dialog[open], [role="alertdialog"][data-state="open"]'))
function subscribeModal(listener: () => void) {
  modalListeners.add(listener)
  if (!modalObserver) {
    modalOpen = readModal()
    modalObserver = new MutationObserver(() => {
      const next = readModal()
      if (next === modalOpen) return
      modalOpen = next
      modalListeners.forEach(notify => notify())
    })
    modalObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-state', 'open', 'role'] })
  }
  return () => {
    modalListeners.delete(listener)
    if (modalListeners.size === 0) { modalObserver?.disconnect(); modalObserver = null; modalOpen = false }
  }
}

/** Seek a tenth of a second in so a posterless card paints a frame instead of staying empty. */
export function cardVideoFrameSrc(src: string, hasPoster: boolean): string {
  if (hasPoster || src.includes('#')) return src
  return `${src}#t=0.1`
}

/**
 * Chrome reports a 16px box when the clip has no picture to draw.
 * That box is not a frame: stretched with object-cover it becomes a solid black tile.
 */
export function cardVideoHasFrame(video: { videoWidth: number; videoHeight: number }): boolean {
  return video.videoWidth > 16 && video.videoHeight > 16
}

export function VisibleCardVideo({ src, poster, paused = false, className }: {
  src: string; poster?: string | null; paused?: boolean; className?: string
}) {
  const ref = useRef<HTMLVideoElement>(null)
  const reduced = useReducedMotion()
  const covered = useSyncExternalStore(subscribeModal, () => modalOpen, () => false)
  const [visible, setVisible] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [ready, setReady] = useState(false)
  const [pageVisible, setPageVisible] = useState(true)
  const allowed = visible && pageVisible && !reduced && !paused && !covered
  const allowedRef = useRef(allowed)
  allowedRef.current = allowed

  useEffect(() => {
    const video = ref.current
    if (!video) return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting && entry.intersectionRatio >= 0.15), { threshold: [0, 0.15] })
    observer.observe(video)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const change = () => setPageVisible(!document.hidden)
    change(); document.addEventListener('visibilitychange', change)
    return () => document.removeEventListener('visibilitychange', change)
  }, [])
  useEffect(() => { setLoaded(false); setReady(false) }, [src])
  useEffect(() => { if (visible && (!reduced || !poster)) setLoaded(true) }, [visible, reduced, poster, src])
  useEffect(() => {
    const video = ref.current
    if (!video) return
    if (!allowed || !loaded) { video.pause(); return }
    const attempt = video.play()
    // ENG-1376 — a refused or interrupted play() (scrolled away, a menu opened, Low Power Mode) is not a
    // broken clip: keep the first frame `loadeddata`/`seeked` already painted, or the tile falls back to
    // the grey placeholder and nothing repaints it while the video stays paused.
    attempt?.then(() => { if (!allowedRef.current) video.pause() })
      .catch(() => setReady(video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && cardVideoHasFrame(video)))
    return () => video.pause()
  }, [allowed, loaded, src])

  const showFrame = !poster
  const paintFrame = (video: HTMLVideoElement) => setReady(cardVideoHasFrame(video))

  return <video ref={ref} src={loaded ? cardVideoFrameSrc(src, Boolean(poster)) : undefined} poster={poster || undefined} muted loop playsInline
    preload={loaded && showFrame ? 'metadata' : 'none'} aria-hidden="true" tabIndex={-1}
    onPlaying={event => paintFrame(event.currentTarget)}
    onLoadedData={event => paintFrame(event.currentTarget)}
    onSeeked={event => paintFrame(event.currentTarget)}
    onResize={event => paintFrame(event.currentTarget)}
    onError={() => setReady(false)}
    className={cn('pointer-events-none absolute inset-0 h-full w-full object-cover', ready && (!reduced || !poster) ? 'opacity-100' : 'opacity-0', className)} />
}
