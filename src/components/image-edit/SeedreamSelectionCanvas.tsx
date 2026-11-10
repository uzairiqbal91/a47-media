'use client'

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Expand, Hand, LocateFixed, Minus, Plus, ScanLine, ShieldCheck } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  SEEDREAM_EDIT_MAX_AREAS,
  type SeedreamAreaSelection,
  type SeedreamBoundingBoxSelection,
} from '@/lib/content/carousel-seedream-edit'
import { cn } from '@/lib/utils'

import {
  containedImageRect,
  normalizeBox,
  normalizePoint,
  selectionStyle,
  type Point,
} from './seedream-selection-math'

export type SeedreamSelectionMode = 'point' | 'bbox' | 'whole' | 'protect' | 'pan'

type Drag = {
  pointerId: number
  start: Point
  current: Point
  startPan: Point
}

/**
 * ENG-2012 — every point or box ADDS a numbered area (up to five) instead of replacing the last
 * one; areas are removed from the edit panel. "Whole image/slide" targets the entire picture.
 */
export function SeedreamSelectionCanvas({
  imageUrl,
  imageAlt,
  areas,
  wholeImage,
  wholeLabel = 'Whole image',
  protectedAreas,
  onAreaAdd,
  onWholeImageChange,
  onProtectedAreasChange,
}: {
  imageUrl: string
  imageAlt: string
  areas: SeedreamAreaSelection[]
  wholeImage: boolean
  wholeLabel?: string
  protectedAreas: SeedreamBoundingBoxSelection[]
  onAreaAdd: (area: SeedreamAreaSelection) => void
  onWholeImageChange: (wholeImage: boolean) => void
  onProtectedAreasChange: (areas: SeedreamBoundingBoxSelection[]) => void
}) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  const [natural, setNatural] = useState({ width: 0, height: 0 })
  const [mode, setMode] = useState<SeedreamSelectionMode>('point')
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 })
  const [drag, setDrag] = useState<Drag | null>(null)

  useEffect(() => {
    const element = viewportRef.current
    if (!element) return
    const update = () => setViewport({ width: element.clientWidth, height: element.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
    setDrag(null)
  }, [imageUrl])

  // The editor was reset (or reopened) while the Whole tool was active: fall back to Point.
  useEffect(() => {
    if (!wholeImage) setMode(current => (current === 'whole' ? 'point' : current))
  }, [wholeImage])

  const areasFull = areas.length >= SEEDREAM_EDIT_MAX_AREAS

  const imageRect = useMemo(() => containedImageRect({
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
    imageWidth: natural.width,
    imageHeight: natural.height,
    zoom,
    pan,
  }), [natural.height, natural.width, pan, viewport.height, viewport.width, zoom])

  const localPoint = (event: ReactPointerEvent): Point => {
    const bounds = viewportRef.current?.getBoundingClientRect()
    return { x: event.clientX - (bounds?.left ?? 0), y: event.clientY - (bounds?.top ?? 0) }
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!natural.width) return
    const point = localPoint(event)
    if (mode === 'whole') return
    if (mode === 'point') {
      const normalized = normalizePoint(point, imageRect)
      if (normalized && !areasFull) onAreaAdd({ type: 'point', ...normalized })
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ pointerId: event.pointerId, start: point, current: point, startPan: pan })
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag || drag.pointerId !== event.pointerId) return
    const point = localPoint(event)
    if (mode === 'pan') {
      setPan({
        x: drag.startPan.x + point.x - drag.start.x,
        y: drag.startPan.y + point.y - drag.start.y,
      })
    }
    setDrag(current => current ? { ...current, current: point } : null)
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag || drag.pointerId !== event.pointerId) return
    event.currentTarget.releasePointerCapture(event.pointerId)
    if (mode === 'bbox' || mode === 'protect') {
      const box = normalizeBox(drag.start, localPoint(event), imageRect)
      if (box && mode === 'bbox' && !areasFull) onAreaAdd(box)
      if (box && mode === 'protect' && protectedAreas.length < 5) {
        onProtectedAreasChange([...protectedAreas, box])
      }
    }
    setDrag(null)
  }

  const draft = drag && ((mode === 'bbox' && !areasFull) || mode === 'protect')
    ? normalizeBox(drag.start, drag.current, imageRect, 0)
    : null

  const choose = (value: SeedreamSelectionMode) => {
    setMode(value)
    setDrag(null)
    if (value === 'whole') onWholeImageChange(true)
    if (value === 'point' || value === 'bbox') onWholeImageChange(false)
  }

  const tool = (value: SeedreamSelectionMode, label: string, Icon: typeof LocateFixed) => {
    const pressed = value === 'whole' ? wholeImage : mode === value
    return (
    <Button
      type="button"
      size="sm"
      variant={pressed ? 'default' : 'outline'}
      aria-pressed={pressed}
      onClick={() => choose(value)}
      className="min-h-11 rounded-control"
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      {label}
    </Button>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2" aria-label="Selection tools">
        {tool('point', 'Point', LocateFixed)}
        {tool('bbox', 'Box', ScanLine)}
        {tool('whole', wholeLabel, Expand)}
        {tool('protect', `Keep unchanged${protectedAreas.length ? ` (${protectedAreas.length}/5)` : ''}`, ShieldCheck)}
        {tool('pan', 'Pan', Hand)}
        <div className="ml-auto flex items-center gap-1">
          <Button type="button" size="icon" variant="outline" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom(value => Math.max(1, value - 0.25))} className="h-11 w-11 rounded-control"><Minus className="h-4 w-4" /></Button>
          <span className="min-w-12 text-center text-xs text-muted-foreground">{Math.round(zoom * 100)}%</span>
          <Button type="button" size="icon" variant="outline" aria-label="Zoom in" disabled={zoom >= 4} onClick={() => setZoom(value => Math.min(4, value + 0.25))} className="h-11 w-11 rounded-control"><Plus className="h-4 w-4" /></Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }) }} className="min-h-11 rounded-control">Fit</Button>
        </div>
      </div>
      <div
        ref={viewportRef}
        data-testid="seedream-selection-viewport"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
        className={cn(
          'relative min-h-[20rem] flex-1 overflow-hidden rounded-card bg-stage touch-none select-none',
          mode === 'pan' && 'cursor-grab active:cursor-grabbing',
          mode === 'whole' && 'cursor-default',
          (mode === 'point' || mode === 'bbox') && (areasFull ? 'cursor-not-allowed' : 'cursor-crosshair'),
          mode === 'protect' && 'cursor-crosshair',
        )}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imageUrl}
          alt={imageAlt}
          draggable={false}
          onLoad={(event) => setNatural({
            width: event.currentTarget.naturalWidth,
            height: event.currentTarget.naturalHeight,
          })}
          className="pointer-events-none absolute"
          style={imageRect}
        />
        <div className="pointer-events-none absolute" style={imageRect} aria-hidden="true">
          {wholeImage ? (
            <span data-testid="seedream-whole-image-target" className="absolute inset-0 border-[3px] border-primary bg-primary/10 ring-1 ring-white" />
          ) : areas.map((area, index) => (
            area.type === 'point' ? (
              <span
                key={`point-${area.x}-${area.y}-${index}`}
                data-testid="seedream-area-marker"
                className="absolute grid h-6 w-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-white bg-primary type-micro font-semibold leading-none text-primary-foreground ring-[3px] ring-black/45"
                style={selectionStyle(area)}
              >
                {index + 1}
              </span>
            ) : (
              <span
                key={`bbox-${area.x1}-${area.y1}-${index}`}
                data-testid="seedream-area-marker"
                className="absolute border-2 border-primary bg-primary/15 ring-1 ring-white"
                style={selectionStyle(area)}
              >
                <span className="absolute -left-0.5 -top-0.5 grid h-5 min-w-5 place-items-center bg-primary px-1 type-micro font-semibold leading-none text-primary-foreground">
                  {index + 1}
                </span>
              </span>
            )
          ))}
          {protectedAreas.map((area, index) => (
            <span key={`${area.x1}-${area.y1}-${index}`} className="absolute border-2 border-success bg-success/10" style={selectionStyle(area)} />
          ))}
          {draft && (
            <span className={cn('absolute border-2 border-dashed', mode === 'protect' ? 'border-success bg-success/10' : 'border-primary bg-primary/10')} style={selectionStyle(draft)} />
          )}
        </div>
        {!natural.width && <div className="absolute inset-0 grid place-items-center text-sm text-stage-muted">Loading source image…</div>}
      </div>
    </div>
  )
}
