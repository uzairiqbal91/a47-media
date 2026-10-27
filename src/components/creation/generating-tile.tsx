'use client'

/**
 * ENG-1307 · The generating tile for Image, Video and the Library: a square MediaCard (same size, overlay and
 * focus as its neighbours) with "Generating…", a 120×4 bar and one time line inside. The bar fills with time
 * (`generationProgress`), counted from the row's created_at so a reload keeps its place.
 *
 * One 1 s clock per page drives every tile (`useGenerationNow`) and pauses while the tab is hidden. Reduced
 * motion steps the fill every 5 s with no transition and skips the 100% finish; the time line carries the state.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { MediaCard } from '@/components/patterns/MediaCard'
import { generationProgress, generationTimeCopy } from '@/lib/studio/generation-estimate'
import { useReducedMotion } from '@/hooks/useReducedMotion'

const listeners = new Set<() => void>()
let now = 0
let timer: ReturnType<typeof setInterval> | null = null

function tick() {
  now = Date.now()
  listeners.forEach(listener => listener())
}

function syncTimer() {
  const run = listeners.size > 0 && document.visibilityState !== 'hidden'
  if (run && !timer) {
    tick()
    timer = setInterval(tick, 1000)
  } else if (!run && timer) {
    clearInterval(timer)
    timer = null
  }
  if (listeners.size === 0) now = 0
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) document.addEventListener('visibilitychange', syncTimer)
  syncTimer()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) document.removeEventListener('visibilitychange', syncTimer)
    syncTimer()
  }
}

const subscribeIdle = () => () => {}

/** Milliseconds since the epoch, updated once a second while a generating row is on the page and the tab is visible. */
export function useGenerationNow(active = true): number {
  return useSyncExternalStore(
    active ? subscribe : subscribeIdle,
    () => (active ? (now ||= Date.now()) : 0),
    () => 0,
  )
}

export interface GeneratingTileProps {
  /** The media key (`video:<uuid>`), so the preview can return focus here. */
  id: string
  title: string
  kind?: 'image' | 'video' | 'audio'
  /** The row's created_at (ISO). */
  startedAt: string
  estimateSeconds: number
  /** Set for ~200 ms when the job finishes: the bar runs to 100% before the media replaces the tile. */
  finishing?: boolean
  /** Real progress (0–1) once a provider reports it; the time-based fill until then. */
  progress?: number | null
  /** Leads the time line, e.g. "1 of 4" for an image batch. */
  lead?: string
  selected?: boolean
  /** Opens the preview, where Cancel stays reachable. */
  onOpen?: () => void
  className?: string
}

export function GeneratingTile({ id, title, kind = 'image', startedAt, estimateSeconds, finishing = false, progress, lead, selected, onOpen, className }: GeneratingTileProps) {
  const current = useGenerationNow()
  const reduced = useReducedMotion()
  const started = Date.parse(startedAt)
  const elapsedMs = Number.isFinite(started) && current > 0 ? Math.max(0, current - started) : 0
  const elapsed = (reduced ? Math.floor(elapsedMs / 5000) * 5 : elapsedMs / 1000)
  const value = finishing && !reduced ? 1 : typeof progress === 'number' ? Math.min(Math.max(progress, 0), 1) : generationProgress(elapsed, estimateSeconds)
  const copy = [lead, generationTimeCopy(elapsedMs / 1000, estimateSeconds)].filter(Boolean).join(' · ')

  return <MediaCard title={title} kind={kind} aspectRatio={1} mediaKey={id} selected={selected} onOpen={onOpen}
    openLabel={`Open ${title}, generating`} className={className}
    body={<div aria-busy="true" className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-4 text-center">
      <span className="type-body-sm text-stage-muted">Generating…</span>
      <span
        role="progressbar"
        aria-label={`Generating ${title}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(value * 100)}
        aria-valuetext={copy}
        className="relative block h-1 w-[120px] overflow-hidden rounded-pill bg-stage-control"
      >
        {/* translateX, not width: transform-only, and the rounded end keeps its shape. */}
        <span
          className={reduced ? 'absolute inset-0 rounded-pill bg-stage-accent' : `absolute inset-0 rounded-pill bg-stage-accent transition-transform ease-linear ${finishing ? 'duration-200' : 'duration-1000'}`}
          style={{ transform: `translateX(${(value - 1) * 100}%)` }}
        />
      </span>
      <span className="type-caption text-stage-muted">{copy}</span>
    </div>} />
}

/**
 * Tracks items leaving the generating state. A finished item stays a tile with `finishing` for 200 ms (none
 * under reduced motion) so its bar can reach 100%, and "{title} is ready" is announced once. Image Studio swaps
 * its placeholders for rows with new ids, so a ready row that appears as placeholders leave also counts (no
 * finish run: it is a new element).
 */
export function useGenerationFinish<T extends { id: string }>(items: readonly T[], isGenerating: (item: T) => boolean, isReady: (item: T) => boolean, titleOf: (item: T) => string, announce: (message: string) => void) {
  const reduced = useReducedMotion()
  const previous = useRef<{ all: Set<string>; generating: Set<string> } | null>(null)
  const [finishing, setFinishing] = useState<ReadonlySet<string>>(() => new Set())
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  const latest = useRef({ isGenerating, isReady, titleOf, announce })
  latest.current = { isGenerating, isReady, titleOf, announce }

  useEffect(() => {
    const pending = timers.current
    return () => pending.forEach(clearTimeout)
  }, [])

  useEffect(() => {
    const { isGenerating: running, isReady: ready, titleOf: title, announce: say } = latest.current
    const before = previous.current
    previous.current = { all: new Set(items.map(item => item.id)), generating: new Set(items.filter(running).map(item => item.id)) }
    if (!before) return
    const finished = items.filter(item => before.generating.has(item.id) && ready(item))
    const left = [...before.generating].filter(id => !previous.current!.all.has(id)).length
    const replaced = left > 0 ? items.filter(item => !before.all.has(item.id) && ready(item)).slice(0, left) : []
    const done = [...finished, ...replaced]
    if (done.length === 0) return
    say(done.length === 1 ? `${title(done[0])} is ready` : `${done.length} creations are ready`)
    if (reduced || finished.length === 0) return
    const ids = finished.map(item => item.id)
    setFinishing(current => new Set([...current, ...ids]))
    const timeout = setTimeout(() => {
      timers.current.delete(timeout)
      setFinishing(current => new Set([...current].filter(id => !ids.includes(id))))
    }, 200)
    timers.current.add(timeout)
  }, [items, reduced])

  return useCallback((id: string) => finishing.has(id), [finishing])
}
