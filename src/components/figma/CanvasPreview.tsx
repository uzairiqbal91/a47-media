'use client'

import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { Layer } from '@/lib/figma/types'

interface CanvasPreviewProps {
  width: number
  height: number
  layers: Layer[]
  selectedLayerId: string | null
  onSelectLayer: (id: string | null) => void
  onUpdateLayer?: (id: string, updates: Partial<Layer>) => void
  previewUrl?: string
  background?: {
    type: string
    color?: string
    stops?: { position: number; color: string }[]
  }
  zoom?: number
  /** Native template width — used for responsive layer repositioning */
  nativeWidth?: number
  /** Native template height — used for responsive layer repositioning */
  nativeHeight?: number
}

/**
 * Responsive layer adaptation rules:
 *
 * When rendering a template at a different aspect ratio (e.g. native 1080x1350
 * displayed as 1350x1350 for 1:1), layers must be repositioned intelligently.
 *
 * Strategy: The HEIGHT stays the same (canvasH === nativeH when using our
 * height-based sizing). Only the WIDTH changes. So:
 *   - Y positions stay exactly the same
 *   - Layer heights stay exactly the same
 *   - X positions are re-centered: shift by half the width difference
 *   - Layer widths stay the same (content doesn't stretch)
 *   - Background/oversized images: fill the entire canvas with object-fit cover
 *   - Font sizes stay the same (height unchanged)
 */
function adaptLayer(
  layer: Layer,
  canvasW: number,
  canvasH: number,
  nativeW: number,
  nativeH: number,
): { x: number; y: number; w: number; h: number; fontSize: number } {
  // Check if this is an oversized background image (extends beyond frame boundaries
  // or covers >50% of native area). These should fill the entire canvas.
  const isOversizedBg =
    layer.type !== 'text' &&
    (layer.x < -10 || layer.y < -10 ||
     layer.x + layer.width > nativeW + 10 ||
     layer.y + layer.height > nativeH + 10 ||
     (layer.width * layer.height > nativeW * nativeH * 0.5 && !layer.requiresInput))

  if (isOversizedBg) {
    return {
      x: 0,
      y: 0,
      w: canvasW,
      h: canvasH,
      fontSize: layer.fontSize || 16,
    }
  }

  const scaleX = canvasW / nativeW
  const scaleY = canvasH / nativeH

  // Full-width layers (spanning ~full native width) should span full new width
  const isFullWidth = layer.width >= nativeW * 0.85

  // Scale X positions and widths proportionally — works for both
  // narrower canvases (9x16) and wider canvases (1x1).
  // Y scales by scaleY (usually 1.0 for height-matched canvases).
  const fontScale = Math.min(scaleX, scaleY)

  if (isFullWidth) {
    return {
      x: 0,
      y: Math.round(layer.y * scaleY),
      w: canvasW,
      h: Math.round(layer.height * scaleY),
      fontSize: (layer.fontSize || 16) * fontScale,
    }
  }

  return {
    x: Math.round(layer.x * scaleX),
    y: Math.round(layer.y * scaleY),
    w: Math.round(layer.width * scaleX),
    h: Math.round(layer.height * scaleY),
    fontSize: (layer.fontSize || 16) * fontScale,
  }
}

export function CanvasPreview({
  width,
  height,
  layers,
  selectedLayerId,
  onSelectLayer,
  onUpdateLayer,
  background,
  zoom: zoomProp,
  nativeWidth,
  nativeHeight,
}: CanvasPreviewProps) {
  const nw = nativeWidth || width
  const nh = nativeHeight || height
  const isAdapted = nw !== width || nh !== height

  // Use zoom prop if provided, otherwise compute a fitted scale (legacy fallback)
  const scale = zoomProp ?? Math.min(500 / width, 700 / height, 1)

  const normalizeFont = useCallback((name: string) => {
    return name.replace(/([a-z])([A-Z])/g, '$1 $2')
  }, [])

  // Dynamically load Google Fonts used by text layers
  useEffect(() => {
    const fontFamilies = Array.from(new Set(
      layers
        .filter(l => l.type === 'text' && l.fontFamily)
        .map(l => {
          const family = normalizeFont(l.fontFamily!).replace(/\s+/g, '+')
          const weight = l.fontWeight || 400
          return `family=${family}:wght@${weight}`
        })
    ))
    if (fontFamilies.length === 0) return

    const linkId = 'figma-google-fonts'
    const existing = document.getElementById(linkId)
    const href = `https://fonts.googleapis.com/css2?${fontFamilies.join('&')}&display=swap`

    if (existing) {
      if (existing.getAttribute('href') === href) return
      existing.remove()
    }

    const link = document.createElement('link')
    link.id = linkId
    link.rel = 'stylesheet'
    link.href = href
    document.head.appendChild(link)
  }, [layers, normalizeFont])

  // When zoom prop is provided, render at 1:1 (viewport handles scaling)
  const renderScale = zoomProp ? 1 : scale
  const displayWidth = width * renderScale
  const displayHeight = height * renderScale

  // Pre-compute adapted positions for all layers
  const adaptedLayers = useMemo(() => {
    if (!isAdapted) return null
    return layers.map(layer => ({
      id: layer.id,
      adapted: adaptLayer(layer, width, height, nw, nh),
    }))
  }, [layers, width, height, nw, nh, isAdapted])

  // Drag state
  const [isDragging, setIsDragging] = useState(false)
  const dragStartRef = useRef<{ mouseX: number; mouseY: number; layerX: number; layerY: number } | null>(null)
  const dragLayerIdRef = useRef<string | null>(null)
  const dragDistanceRef = useRef(0)

  const getLayerColor = (layer: Layer) => {
    switch (layer.type) {
      case 'text':
        return { stroke: '#007367' }
      case 'image':
        return { stroke: '#16a34a' }
      case 'decorative':
      default:
        return { stroke: '#9CA3AF' }
    }
  }

  const bgStyle: React.CSSProperties = {}
  if (background?.type === 'solid' && background.color) {
    bgStyle.backgroundColor = background.color
  } else if (background?.type === 'gradient' && background.stops) {
    const stopStrings = background.stops.map(s => `${s.color} ${s.position * 100}%`)
    bgStyle.background = `linear-gradient(180deg, ${stopStrings.join(', ')})`
  } else {
    bgStyle.backgroundColor = '#F3F4F6'
  }

  // Drag handlers
  const effectiveZoom = zoomProp ?? scale

  const handleMouseDown = useCallback((e: React.MouseEvent, layer: Layer) => {
    if (!onUpdateLayer) return
    if (layer.locked) return
    e.preventDefault()
    e.stopPropagation()

    onSelectLayer(layer.id)
    dragStartRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      layerX: layer.x,
      layerY: layer.y,
    }
    dragLayerIdRef.current = layer.id
    dragDistanceRef.current = 0
    setIsDragging(true)
  }, [onSelectLayer, onUpdateLayer])

  useEffect(() => {
    if (!isDragging || !onUpdateLayer) return

    const handleMouseMove = (e: MouseEvent) => {
      if (!dragStartRef.current || !dragLayerIdRef.current) return

      const deltaX = e.clientX - dragStartRef.current.mouseX
      const deltaY = e.clientY - dragStartRef.current.mouseY
      dragDistanceRef.current = Math.max(dragDistanceRef.current, Math.abs(deltaX) + Math.abs(deltaY))

      if (dragDistanceRef.current < 3) return

      const newX = Math.round(dragStartRef.current.layerX + deltaX / effectiveZoom)
      const newY = Math.round(dragStartRef.current.layerY + deltaY / effectiveZoom)
      onUpdateLayer(dragLayerIdRef.current, { x: newX, y: newY })
    }

    const handleMouseUp = () => {
      setIsDragging(false)
      dragStartRef.current = null
      dragLayerIdRef.current = null
    }

    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)

    return () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
    }
  }, [isDragging, effectiveZoom, onUpdateLayer])

  return (
    <div
      className="relative overflow-hidden"
      onClick={() => onSelectLayer(null)}
      style={{
        width: displayWidth,
        height: displayHeight,
        ...bgStyle,
      }}
    >
      {layers.map((layer, layerIndex) => {
        if (layer.visible === false) return null

        // Get adapted or native positions
        const adapted = adaptedLayers?.find(a => a.id === layer.id)?.adapted
        const lx = adapted ? adapted.x : layer.x
        const ly = adapted ? adapted.y : layer.y
        const lw = adapted ? adapted.w : layer.width
        const lh = adapted ? adapted.h : layer.height
        const lFontSize = adapted ? adapted.fontSize : (layer.fontSize || 16)

        const colors = getLayerColor(layer)
        const isSelected = layer.id === selectedLayerId
        const isBeingDragged = isDragging && dragLayerIdRef.current === layer.id
        const isLocked = layer.locked === true

        const nativeArea = (nativeWidth || width) * (nativeHeight || height)
        const isLargeBackground = layer.type !== 'text' && !layer.requiresInput && (
          layer.x < -10 || layer.y < -10 ||
          layer.x + layer.width > (nativeWidth || width) + 10 ||
          layer.y + layer.height > (nativeHeight || height) + 10 ||
          layer.width * layer.height > nativeArea * 0.5
        )

        const cursor = isLocked
          ? 'default'
          : onUpdateLayer
            ? (isBeingDragged ? 'grabbing' : 'grab')
            : 'pointer'

        return (
          <div
            key={layer.id}
            onMouseDown={(e) => handleMouseDown(e, layer)}
            onClick={(e) => {
              e.stopPropagation()
              if (!onUpdateLayer) onSelectLayer(layer.id)
            }}
            className="absolute"
            style={{
              left: lx * renderScale,
              top: ly * renderScale,
              width: lw * renderScale,
              height: lh * renderScale,
              border: isSelected ? `2px solid ${colors.stroke}` : 'none',
              borderRadius: layer.borderRadius ? layer.borderRadius * renderScale : (isSelected ? 4 : 0),
              opacity: layer.opacity,
              boxShadow: isSelected ? `0 0 0 2px ${colors.stroke}` : 'none',
              transform: layer.rotation ? `rotate(${layer.rotation}deg)` : undefined,
              zIndex: isSelected && !isLargeBackground ? 1000 : layerIndex + 1,
              cursor,
              transition: isBeingDragged ? 'none' : 'box-shadow 0.15s',
              userSelect: 'none',
              pointerEvents: isLargeBackground ? 'none' : 'auto',
              // Render gradient stops as CSS gradient for overlay layers
              ...(layer.type === 'overlay' && layer.gradientStops && layer.gradientStops.length >= 2
                ? {
                    background: `linear-gradient(180deg, ${layer.gradientStops.map(s => `${s.color} ${s.position * 100}%`).join(', ')})`,
                  }
                : {
                    backgroundColor: layer.fillColor || 'transparent',
                  }),
            }}
          >
            {layer.assetUrl && layer.type !== 'text' && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={layer.assetUrl}
                alt={layer.name}
                draggable={false}
                loading="lazy"
                decoding="async"
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  objectFit: 'fill',
                  pointerEvents: 'none',
                }}
              />
            )}

            {layer.type === 'text' && layer.textContent && (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  alignItems: layer.textAlign === 'center' ? 'center' : 'flex-start',
                  justifyContent: layer.textAlign === 'center' ? 'center' : layer.textAlign === 'right' ? 'flex-end' : 'flex-start',
                  fontFamily: normalizeFont(layer.fontFamily || 'Inter'),
                  fontWeight: layer.fontWeight || 400,
                  fontSize: `${lFontSize * renderScale}px`,
                  lineHeight: layer.lineHeight
                    ? (layer.lineHeight > 5 ? `${layer.lineHeight * renderScale}px` : layer.lineHeight)
                    : 1.2,
                  letterSpacing: layer.letterSpacing ? `${layer.letterSpacing * renderScale}px` : undefined,
                  textAlign: layer.textAlign || 'left',
                  color: layer.textColor || '#111827',
                  overflow: 'visible',
                  pointerEvents: 'none',
                  wordBreak: 'break-word',
                  whiteSpace: 'pre-wrap',
                }}
              >
                {layer.textContent}
              </div>
            )}

            {isSelected && (
              <span
                className="absolute -top-5 left-0 text-[10px] font-medium px-1.5 py-0.5 rounded whitespace-nowrap text-white"
                style={{ backgroundColor: colors.stroke }}
              >
                {layer.name?.slice(0, 20)}
                {isLocked && ' (locked)'}
              </span>
            )}

            {layer.requiresInput && isSelected && (
              <span
                className="absolute -top-5 right-0 text-[10px] font-medium px-1.5 py-0.5 rounded whitespace-nowrap flex items-center gap-0.5 bg-primary text-white"
              >
                <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                  <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                </svg>
                {layer.inputName || 'input'}
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}
