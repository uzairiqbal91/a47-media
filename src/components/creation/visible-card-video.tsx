'use client'

import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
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

/**
 * ENG-1316 Part B: at most `max` card videos load and play at once inside a `CardPlaybackLimit`.
 * The first cards to ask (the ones on screen first) get a turn; a card leaving the screen passes
 * its turn to the next one waiting. Pages without the provider keep the old unlimited behaviour.
 */
export class CardPlaybackSlots {
  private readonly granted = new Set<string>()
  private readonly waiting: string[] = []
  private readonly listeners = new Set<() => void>()
  constructor(readonly max: number) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  has = (id: string) => this.granted.has(id)
  want(id: string) {
    if (this.granted.has(id) || this.waiting.includes(id)) return
    if (this.granted.size < this.max) this.granted.add(id)
    else this.waiting.push(id)
    this.notify()
  }
  release(id: string) {
    const index = this.waiting.indexOf(id)
    if (index >= 0) this.waiting.splice(index, 1)
    if (!this.granted.delete(id)) return
    const next = this.waiting.shift()
    if (next) this.granted.add(next)
    this.notify()
  }
  private notify() { this.listeners.forEach((listener) => listener()) }
}

type PlaybackLimit = { slots: CardPlaybackSlots; postersOnly: boolean }
const PlaybackLimitContext = createContext<PlaybackLimit | null>(null)

/** Data Saver on (`navigator.connection.saveData`): cards show their stills and never load video. */
function prefersSaveData(): boolean {
  if (typeof navigator === 'undefined') return false
  return (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true
}

export function CardPlaybackLimit({ max = 4, children }: { max?: number; children: ReactNode }) {
  const [slots] = useState(() => new CardPlaybackSlots(max))
  const [postersOnly, setPostersOnly] = useState(false)
  useEffect(() => { setPostersOnly(prefersSaveData()) }, [])
  const value = useMemo<PlaybackLimit>(() => ({ slots, postersOnly }), [slots, postersOnly])
  return <PlaybackLimitContext.Provider value={value}>{children}</PlaybackLimitContext.Provider>
}

const noSlots = () => () => {}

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
  const id = useId()
  const limit = useContext(PlaybackLimitContext)
  const turn = useSyncExternalStore(limit?.slots.subscribe ?? noSlots, () => limit ? limit.slots.has(id) : true, () => !limit)
  const reduced = useReducedMotion() || Boolean(limit?.postersOnly && poster)
  const covered = useSyncExternalStore(subscribeModal, () => modalOpen, () => false)
  const [visible, setVisible] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [ready, setReady] = useState(false)
  const [pageVisible, setPageVisible] = useState(true)
  const wanted = visible && pageVisible && !reduced && !paused && !covered
  const allowed = wanted && turn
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
  useEffect(() => {
    if (!limit) return
    if (wanted) limit.slots.want(id)
    else limit.slots.release(id)
  }, [limit, wanted, id])
  useEffect(() => () => limit?.slots.release(id), [limit, id])
  useEffect(() => { setLoaded(false); setReady(false) }, [src])
  // Under a playback limit a card only starts its download once it has a turn.
  useEffect(() => { if (visible && turn && (!reduced || !poster)) setLoaded(true) }, [visible, turn, reduced, poster, src])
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

  // ENG-1316 Part B: a video's poster is fetched at once, never lazily. The card's <img> already
  // shows the still underneath, so the poster attribute waits until this card loads its video.
  return <video ref={ref} src={loaded ? cardVideoFrameSrc(src, Boolean(poster)) : undefined} poster={loaded ? poster || undefined : undefined} muted loop playsInline
    preload={loaded && showFrame ? 'metadata' : 'none'} aria-hidden="true" tabIndex={-1}
    onPlaying={event => paintFrame(event.currentTarget)}
    onLoadedData={event => paintFrame(event.currentTarget)}
    onSeeked={event => paintFrame(event.currentTarget)}
    onResize={event => paintFrame(event.currentTarget)}
    onError={() => setReady(false)}
    className={cn('pointer-events-none absolute inset-0 h-full w-full object-cover', ready && (!reduced || !poster) ? 'opacity-100' : 'opacity-0', className)} />
}
