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
    attempt?.then(() => { if (!allowedRef.current) video.pause() }).catch(() => setReady(false))
    return () => video.pause()
  }, [allowed, loaded, src])

  return <video ref={ref} src={loaded ? src : undefined} poster={poster || undefined} muted loop playsInline
    preload={loaded && reduced && !poster ? 'metadata' : 'none'} aria-hidden="true" tabIndex={-1}
    onPlaying={event => setReady(event.currentTarget.videoWidth > 0)}
    onLoadedData={event => { if (reduced && !poster) setReady(event.currentTarget.videoWidth > 0) }}
    onError={() => setReady(false)}
    className={cn('pointer-events-none absolute inset-0 size-full object-cover', ready && (!reduced || !poster) ? 'opacity-100' : 'opacity-0', className)} />
}
