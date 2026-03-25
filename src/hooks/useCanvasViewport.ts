'use client'

import { useState, useRef, useCallback, useEffect } from 'react'

const MIN_ZOOM = 0.25
const MAX_ZOOM = 3.0
const ZOOM_STEP = 1.25

interface ViewportState {
  zoom: number
  offset: { x: number; y: number }
}

export function useCanvasViewport(canvasWidth: number, canvasHeight: number) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 })
  const [state, setState] = useState<ViewportState>({ zoom: 1, offset: { x: 0, y: 0 } })
  const [isPanning, setIsPanning] = useState(false)
  const panStartRef = useRef<{ x: number; y: number; offsetX: number; offsetY: number } | null>(null)

  // Track container size with ResizeObserver
  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) {
        setContainerSize({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        })
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Compute fit zoom
  const fitZoom = containerSize.width > 0 && containerSize.height > 0
    ? Math.min(
        (containerSize.width - 80) / canvasWidth,
        (containerSize.height - 80) / canvasHeight,
        1,
      )
    : 0.5

  // Auto-fit on first render
  const hasAutoFit = useRef(false)
  useEffect(() => {
    if (fitZoom > 0 && !hasAutoFit.current) {
      hasAutoFit.current = true
      setState({ zoom: fitZoom, offset: { x: 0, y: 0 } })
    }
  }, [fitZoom])

  const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))

  const zoomIn = useCallback(() => {
    setState(s => ({ ...s, zoom: clampZoom(s.zoom * ZOOM_STEP) }))
  }, [])

  const zoomOut = useCallback(() => {
    setState(s => ({ ...s, zoom: clampZoom(s.zoom / ZOOM_STEP) }))
  }, [])

  const zoomToFit = useCallback(() => {
    setState({ zoom: fitZoom, offset: { x: 0, y: 0 } })
  }, [fitZoom])

  const onWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault()

    if (e.ctrlKey || e.metaKey) {
      // Zoom
      const delta = e.deltaY > 0 ? 1 / ZOOM_STEP : ZOOM_STEP
      setState(s => ({ ...s, zoom: clampZoom(s.zoom * delta) }))
    } else {
      // Pan
      setState(s => ({
        ...s,
        offset: {
          x: s.offset.x - e.deltaX,
          y: s.offset.y - e.deltaY,
        },
      }))
    }
  }, [])

  // Middle-mouse pan
  const onMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button === 1) {
      // Middle mouse button
      e.preventDefault()
      setIsPanning(true)
      panStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        offsetX: state.offset.x,
        offsetY: state.offset.y,
      }
    }
  }, [state.offset])

  useEffect(() => {
    if (!isPanning) return

    const handleMouseMove = (e: MouseEvent) => {
      if (!panStartRef.current) return
      setState(s => ({
        ...s,
        offset: {
          x: panStartRef.current!.offsetX + (e.clientX - panStartRef.current!.x),
          y: panStartRef.current!.offsetY + (e.clientY - panStartRef.current!.y),
        },
      }))
    }

    const handleMouseUp = () => {
      setIsPanning(false)
      panStartRef.current = null
    }

    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)
    return () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
    }
  }, [isPanning])

  return {
    zoom: state.zoom,
    offset: state.offset,
    containerRef,
    containerSize,
    fitZoom,
    isPanning,
    zoomIn,
    zoomOut,
    zoomToFit,
    onWheel,
    onMouseDown,
  }
}
