'use client'

import React, { useRef, useState, useEffect, useCallback, useMemo, useImperativeHandle, forwardRef } from 'react'
import { Stage, Layer as KonvaLayer, Group, Image as KonvaImage, Text, Rect } from 'react-konva'
import KonvaLib from 'konva'
import type Konva from 'konva'
import type { Layer } from '@/lib/figma/types'

// --- Types ---

export interface KonvaTemplateRendererProps {
  width: number
  height: number
  /** Native template dimensions — when different from width/height, layers are adapted responsively */
  nativeWidth?: number
  nativeHeight?: number
  layers: Layer[]
  values: Record<string, string>
  background?: {
    type: string
    color?: string
    stops?: { position: number; color: string }[]
  }
  containerWidth: number
  containerHeight: number
  interactive?: boolean
  selectedLayerId?: string | null
  onLayerSelect?: (id: string | null) => void
  onLayerChange?: (id: string, updates: Partial<Layer>) => void
}

export interface KonvaTemplateRendererHandle {
  exportPng: (pixelRatio?: number) => string | null
}

// --- Helpers ---

/**
 * Adapt a layer from native template dimensions to a target canvas size.
 *
 * Strategy: **Anchor-based positioning**
 * 1. Determine which edges each layer is closest to (top/bottom, left/right)
 * 2. Keep the layer anchored to those edges in the new format
 * 3. Scale sizes uniformly to maintain proportions
 * 4. Full-canvas layers (backgrounds, overlays, images) fill the target
 */
function adaptLayerToFormat(
  layer: Layer,
  targetW: number,
  targetH: number,
  nativeW: number,
  nativeH: number,
): { x: number; y: number; w: number; h: number; fontSize: number } {
  const nativeArea = nativeW * nativeH

  // --- Full-canvas layers: fill entire target ---
  const isOversizedBg =
    layer.type !== 'text' &&
    (layer.x < -10 || layer.y < -10 ||
     layer.x + layer.width > nativeW + 10 ||
     layer.y + layer.height > nativeH + 10 ||
     (layer.width * layer.height > nativeArea * 0.5 && !layer.requiresInput))

  if (isOversizedBg) {
    return { x: 0, y: 0, w: targetW, h: targetH, fontSize: layer.fontSize || 16 }
  }

  // Overlays and large image-input layers: fill entire canvas
  if (layer.type === 'overlay' || (layer.type === 'image' && layer.requiresInput)) {
    if (layer.width >= nativeW * 0.8 && layer.height >= nativeH * 0.5) {
      return { x: 0, y: 0, w: targetW, h: targetH, fontSize: layer.fontSize || 16 }
    }
  }

  // --- Scales ---
  const sizeScale = Math.min(targetW / nativeW, targetH / nativeH)
  const scaleX = targetW / nativeW
  const scaleY = targetH / nativeH

  // Edge gaps in native space
  const gapTop = layer.y
  const gapBottom = nativeH - (layer.y + layer.height)
  const gapLeft = layer.x
  const gapRight = nativeW - (layer.x + layer.width)

  const isFullWidth = layer.width >= nativeW * 0.85
  const isTextOrShape = layer.type === 'text' || layer.type === 'shape'

  // --- Width & X ---
  let w: number
  let x: number

  if (isFullWidth) {
    w = targetW
    x = 0
  } else if (isTextOrShape) {
    // Use sizeScale for left margin — keeps all text layers aligned + balanced margins
    const scaledLeft = Math.round(gapLeft * sizeScale)
    const scaledRight = Math.round(gapRight * sizeScale)
    x = scaledLeft
    if (layer.type === 'text' && layer.fillColor) {
      // Banner labels: keep proportional width (compact around text)
      w = Math.round(layer.width * sizeScale)
    } else {
      // Plain text/shapes: fill from left margin to right margin
      w = Math.max(20, targetW - scaledLeft - scaledRight)
    }
  } else if (Math.abs(gapLeft - gapRight) < nativeW * 0.1) {
    w = Math.round(layer.width * sizeScale)
    x = Math.round((targetW - w) / 2)
  } else if (gapLeft <= gapRight) {
    w = Math.round(layer.width * sizeScale)
    x = Math.round(gapLeft * sizeScale)
  } else {
    w = Math.round(layer.width * sizeScale)
    x = targetW - w - Math.round(gapRight * sizeScale)
  }

  // --- Height & Y: anchor-based vertical positioning ---
  let h = Math.round(layer.height * sizeScale)
  const fontSize = Math.max(8, Math.round((layer.fontSize || 16) * sizeScale))

  let y: number
  if (gapTop <= gapBottom) {
    y = Math.round(gapTop * sizeScale)
  } else {
    y = targetH - h - Math.round(gapBottom * sizeScale)
  }

  // Clamp to canvas bounds
  x = Math.max(0, Math.min(x, targetW - w))
  y = Math.max(0, Math.min(y, targetH - h))

  return { x, y, w, h, fontSize }
}

/** Proxy external URLs through our API to bypass CORS restrictions */
function proxyUrl(url: string): string {
  if (!url) return url
  // Don't proxy data URLs, blob URLs, or our own Supabase URLs
  if (url.startsWith('data:') || url.startsWith('blob:')) return url
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  if (supabaseUrl && url.startsWith(supabaseUrl)) return url
  // Proxy all external URLs
  return `/api/figma/image-proxy?url=${encodeURIComponent(url)}`
}

function normalizeFont(name: string): string {
  return name.replace(/([a-z])([A-Z])/g, '$1 $2')
}

/** Auto-scale: binary search for largest fontSize where text fits within box */
function fitTextToBox(
  text: string,
  maxWidth: number,
  maxHeight: number,
  fontFamily: string,
  fontWeight: number,
  lineHeight: number,
  maxFontSize: number,
  minFontSize: number = 8,
): number {
  const trimmed = text.trim()
  if (!trimmed) return maxFontSize

  let lo = minFontSize
  let hi = maxFontSize
  const fontStyle = fontWeight >= 700 ? 'bold' : fontWeight >= 500 ? String(fontWeight) : 'normal'
  const measureNode = new KonvaLib.Text({
    text: trimmed,
    width: maxWidth,
    fontFamily,
    fontStyle,
    lineHeight,
  })

  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    measureNode.fontSize(mid)
    if (measureNode.height() <= maxHeight) {
      lo = mid
    } else {
      hi = mid - 1
    }
  }

  measureNode.fontSize(lo)
  const fits = measureNode.height() <= maxHeight
  measureNode.destroy()
  return fits ? lo : Math.max(minFontSize, lo - 1)
}

// --- Font loading ---

function useFontLoader(layers: Layer[]) {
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

    const linkId = 'konva-template-fonts'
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
  }, [layers])
}

// --- Component ---

export const KonvaTemplateRenderer = forwardRef<KonvaTemplateRendererHandle, KonvaTemplateRendererProps>(
  function KonvaTemplateRenderer(
    {
      width,
      height,
      nativeWidth,
      nativeHeight,
      layers,
      values,
      background,
      containerWidth,
      containerHeight,
      interactive = false,
      selectedLayerId,
      onLayerSelect,
      onLayerChange,
    },
    ref,
  ) {
    const stageRef = useRef<Konva.Stage>(null)
    const autoScaleCacheRef = useRef<Map<string, number>>(new Map())

    // Responsive adaptation: when rendering at different dimensions than native
    const nw = nativeWidth || width
    const nh = nativeHeight || height
    const isAdapted = nw !== width || nh !== height

    // Load Google Fonts
    useFontLoader(layers)

    // Collect image URLs — stabilize with JSON serialization so text typing doesn't cancel loads
    const imageUrlsJson = useMemo(() => {
      const urls: Record<string, string> = {}
      for (const l of layers) {
        if (l.assetUrl) urls[l.id] = l.assetUrl
        if (l.type === 'image' && l.requiresInput && values[l.id]) {
          urls[`input_${l.id}`] = values[l.id]
        }
      }
      return JSON.stringify(urls)
    }, [layers, values])

    // Track loaded images
    const [loadedImages, setLoadedImages] = useState<Record<string, HTMLImageElement>>({})
    // Cache: proxied URL → HTMLImageElement (persists across strict mode double-fires)
    const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map())

    useEffect(() => {
      const imageUrls: Record<string, string> = JSON.parse(imageUrlsJson)
      const entries = Object.entries(imageUrls)

      if (entries.length === 0) {
        setLoadedImages({})
        return
      }

      let cancelled = false

      // Clean up removed entries
      setLoadedImages(prev => {
        const next = { ...prev }
        let changed = false
        for (const key of Object.keys(next)) {
          if (!imageUrls[key]) {
            delete next[key]
            changed = true
          }
        }
        return changed ? next : prev
      })

      for (const [key, url] of entries) {
        // Use proxy for external URLs to bypass CORS
        const isUserInput = key.startsWith('input_')
        const loadUrl = isUserInput ? proxyUrl(url) : proxyUrl(url)

        // Check cache first (survives strict mode double-fire)
        const cached = imageCacheRef.current.get(loadUrl)
        if (cached) {
          if (!cancelled) setLoadedImages(prev => prev[key] === cached ? prev : { ...prev, [key]: cached })
          continue
        }

        const img = new window.Image()
        img.crossOrigin = 'anonymous'
        img.onload = () => {
          imageCacheRef.current.set(loadUrl, img)
          if (!cancelled) setLoadedImages(prev => ({ ...prev, [key]: img }))
        }
        img.onerror = () => {
          console.warn(`[KonvaRenderer] Failed to load image: ${url.substring(0, 100)}`)
        }
        img.src = loadUrl
      }

      return () => { cancelled = true }
    }, [imageUrlsJson])

    // Scale to fit container
    const scaleX = containerWidth / width
    const scaleY = containerHeight / height
    const scale = Math.min(scaleX, scaleY, 1)
    const stageWidth = width * scale
    const stageHeight = height * scale

    // Export PNG at exact template dimensions
    // Stage is scaled down for display, so we compute the ratio to get full resolution
    useImperativeHandle(ref, () => ({
      exportPng(requestedRatio = 1) {
        const stage = stageRef.current
        if (!stage) return null
        // Scale stage renders at `scale`, so to get 1:1 template pixels: pixelRatio = 1/scale
        // requestedRatio allows supersampling (2 = 2x template size)
        const pixelRatio = (1 / scale) * requestedRatio
        return stage.toDataURL({ pixelRatio })
      },
    }))

    const handleStageClick = useCallback((e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
      if (!interactive) return
      if (e.target === e.target.getStage()) {
        onLayerSelect?.(null)
      }
    }, [interactive, onLayerSelect])

    const handleDragEnd = useCallback((layerId: string, e: Konva.KonvaEventObject<DragEvent>) => {
      if (!interactive || !onLayerChange) return
      const node = e.target
      onLayerChange(layerId, {
        x: Math.round(node.x()),
        y: Math.round(node.y()),
      })
    }, [interactive, onLayerChange])

    // Build background style
    const bgFillProps = useMemo(() => {
      if (!background) return { fill: '#F3F4F6' }
      if (background.type === 'solid' && background.color) {
        return { fill: background.color }
      }
      if (background.type === 'gradient' && background.stops && background.stops.length >= 2) {
        const colorStops: (number | string)[] = []
        for (const stop of background.stops) {
          colorStops.push(stop.position, stop.color)
        }
        return {
          fillLinearGradientStartPoint: { x: 0, y: 0 },
          fillLinearGradientEndPoint: { x: 0, y: height },
          fillLinearGradientColorStops: colorStops,
        }
      }
      return { fill: '#F3F4F6' }
    }, [background, height])

    // Sort layers by z-index (layer order = array index)
    const sortedLayers = useMemo(() =>
      layers.filter(l => l.visible !== false),
    [layers])

    return (
      <div
        className="flex items-center justify-center"
        style={{ width: containerWidth, height: containerHeight }}
      >
        <Stage
          ref={stageRef}
          width={stageWidth}
          height={stageHeight}
          scaleX={scale}
          scaleY={scale}
          onClick={handleStageClick}
          onTap={handleStageClick}
          style={{ borderRadius: 6, overflow: 'hidden' }}
        >
          {/* Background layer */}
          <KonvaLayer>
            <Rect
              x={0}
              y={0}
              width={width}
              height={height}
              listening={false}
              {...bgFillProps}
            />
          </KonvaLayer>

          {/* Content layers */}
          <KonvaLayer>
            {sortedLayers.map((layer) => {
              const isSelected = interactive && selectedLayerId === layer.id

              // Adapt layer position/size for format
              const a = isAdapted ? adaptLayerToFormat(layer, width, height, nw, nh) : null
              const lx = a ? a.x : layer.x
              const ly = a ? a.y : layer.y
              const lw = a ? a.w : layer.width
              const lh = a ? a.h : layer.height
              const lFontSize = a ? a.fontSize : (layer.fontSize || 16)

              // --- Shape layer ---
              if (layer.type === 'shape') {
                return (
                  <Rect
                    key={layer.id}
                    x={lx}
                    y={ly}
                    width={lw}
                    height={lh}
                    fill={layer.fillColor || 'transparent'}
                    opacity={layer.opacity}
                    cornerRadius={layer.borderRadius ? Math.round(layer.borderRadius * (a ? Math.min(lw / layer.width, lh / layer.height) : 1)) : 0}
                    rotation={layer.rotation || 0}
                    draggable={interactive}
                    stroke={isSelected ? '#007367' : undefined}
                    strokeWidth={isSelected ? 2 : 0}
                    onClick={() => onLayerSelect?.(layer.id)}
                    onTap={() => onLayerSelect?.(layer.id)}
                    onDragEnd={(e) => handleDragEnd(layer.id, e)}
                  />
                )
              }

              // --- Overlay layer (gradient) ---
              if (layer.type === 'overlay') {
                const overlayProps: any = {
                  x: lx,
                  y: ly,
                  width: lw,
                  height: lh,
                  opacity: layer.opacity,
                  rotation: layer.rotation || 0,
                  listening: interactive,
                }

                if (layer.gradientStops && layer.gradientStops.length >= 2) {
                  const colorStops: (number | string)[] = []
                  for (const stop of layer.gradientStops) {
                    colorStops.push(stop.position, stop.color)
                  }
                  overlayProps.fillLinearGradientStartPoint = { x: 0, y: 0 }
                  overlayProps.fillLinearGradientEndPoint = { x: 0, y: lh }
                  overlayProps.fillLinearGradientColorStops = colorStops
                } else if (layer.fillColor) {
                  overlayProps.fill = layer.fillColor
                }

                return (
                  <Rect
                    key={layer.id}
                    {...overlayProps}
                    draggable={interactive}
                    stroke={isSelected ? '#007367' : undefined}
                    strokeWidth={isSelected ? 2 : 0}
                    onClick={() => onLayerSelect?.(layer.id)}
                    onTap={() => onLayerSelect?.(layer.id)}
                    onDragEnd={(e) => handleDragEnd(layer.id, e)}
                  />
                )
              }

              // --- Decorative layer (static PNG) ---
              if (layer.type === 'decorative') {
                const img = loadedImages[layer.id]
                if (!img) {
                  return (
                    <Rect
                      key={layer.id}
                      x={lx}
                      y={ly}
                      width={lw}
                      height={lh}
                      opacity={0}
                      listening={interactive}
                      draggable={interactive}
                      onClick={() => onLayerSelect?.(layer.id)}
                      onTap={() => onLayerSelect?.(layer.id)}
                      onDragEnd={(e) => handleDragEnd(layer.id, e)}
                    />
                  )
                }
                return (
                  <KonvaImage
                    key={layer.id}
                    image={img}
                    x={lx}
                    y={ly}
                    width={lw}
                    height={lh}
                    opacity={layer.opacity}
                    rotation={layer.rotation || 0}
                    draggable={interactive}
                    stroke={isSelected ? '#9CA3AF' : undefined}
                    strokeWidth={isSelected ? 2 : 0}
                    onClick={() => onLayerSelect?.(layer.id)}
                    onTap={() => onLayerSelect?.(layer.id)}
                    onDragEnd={(e) => handleDragEnd(layer.id, e)}
                  />
                )
              }

              // --- Image layer (user-fillable) ---
              if (layer.type === 'image') {
                const inputImg = loadedImages[`input_${layer.id}`]
                const assetImg = loadedImages[layer.id]
                const img = inputImg || assetImg
                const isUserImage = !!inputImg

                // Visible area: clip adapted layer bounds to canvas
                const visX = Math.max(0, lx)
                const visY = Math.max(0, ly)
                const visRight = Math.min(width, lx + lw)
                const visBottom = Math.min(height, ly + lh)
                const visW = Math.max(0, visRight - visX)
                const visH = Math.max(0, visBottom - visY)

                if (!img) {
                  return (
                    <Rect
                      key={layer.id}
                      x={visX}
                      y={visY}
                      width={visW}
                      height={visH}
                      fill="#E5E7EB"
                      opacity={layer.opacity}
                      stroke={isSelected ? '#16a34a' : '#D1D5DB'}
                      strokeWidth={isSelected ? 2 : 1}
                      dash={isSelected ? undefined : [6, 3]}
                      draggable={interactive}
                      onClick={() => onLayerSelect?.(layer.id)}
                      onTap={() => onLayerSelect?.(layer.id)}
                      onDragEnd={(e) => handleDragEnd(layer.id, e)}
                    />
                  )
                }

                const natW = img.naturalWidth || img.width
                const natH = img.naturalHeight || img.height

                if (!isUserImage) {
                  // Default asset: position within adapted visible area
                  return (
                    <Group
                      key={layer.id}
                      clipX={visX}
                      clipY={visY}
                      clipWidth={visW}
                      clipHeight={visH}
                    >
                      <KonvaImage
                        image={img}
                        x={lx}
                        y={ly}
                        width={lw}
                        height={lh}
                        opacity={layer.opacity}
                        listening={interactive}
                      />
                    </Group>
                  )
                }

                // User image: fill-crop within visible area (1.5x max zoom)
                const scaleToFill = Math.max(visW / natW, visH / natH)
                const scaleToFit = Math.min(visW / natW, visH / natH)
                const maxImgScale = scaleToFit * 1.5
                const finalImgScale = Math.min(scaleToFill, maxImgScale)
                const imgW = Math.round(natW * finalImgScale)
                const imgH = Math.round(natH * finalImgScale)
                const imgX = visX + Math.round((visW - imgW) / 2)
                const imgY = visY + Math.round((visH - imgH) / 2)

                return (
                  <Group
                    key={layer.id}
                    clipX={visX}
                    clipY={visY}
                    clipWidth={visW}
                    clipHeight={visH}
                  >
                    <KonvaImage
                      image={img}
                      x={imgX}
                      y={imgY}
                      width={imgW}
                      height={imgH}
                      opacity={layer.opacity}
                      draggable={interactive}
                      onClick={() => onLayerSelect?.(layer.id)}
                      onTap={() => onLayerSelect?.(layer.id)}
                      onDragEnd={(e) => handleDragEnd(layer.id, e)}
                    />
                  </Group>
                )
              }

              // --- Text layer ---
              if (layer.type === 'text') {
                const inputValue = layer.requiresInput ? values[layer.id] : undefined
                const text = inputValue ?? layer.textContent ?? ''

                const fontFamily = normalizeFont(layer.fontFamily || 'Inter')
                const fontWeight = layer.fontWeight || 400
                const baseFontSize = lFontSize
                const lineHeightVal = layer.lineHeight || 1.2
                const fontStyle = fontWeight >= 700 ? 'bold' : fontWeight >= 500 ? String(fontWeight) : 'normal'

                // Auto-scale text to fit box
                const cacheKey = `${layer.id}:${text}:${lw}:${lh}:${fontFamily}:${fontStyle}:${baseFontSize}`
                let fontSize = autoScaleCacheRef.current.get(cacheKey)
                if (fontSize === undefined) {
                  const maxFs = Math.round(baseFontSize * 1.5)
                  const minFs = Math.max(8, Math.round(baseFontSize * 0.3))
                  fontSize = fitTextToBox(
                    text,
                    lw,
                    lh,
                    fontFamily,
                    fontWeight,
                    lineHeightVal,
                    maxFs,
                    minFs,
                  )
                  autoScaleCacheRef.current.set(cacheKey, fontSize)
                }

                const scaledRadius = layer.borderRadius
                  ? Math.round(layer.borderRadius * (a ? Math.min(lw / layer.width, lh / layer.height) : 1))
                  : 0

                return (
                  <React.Fragment key={layer.id}>
                    {layer.fillColor && (
                      <Rect
                        x={lx}
                        y={ly}
                        width={lw}
                        height={lh}
                        fill={layer.fillColor}
                        cornerRadius={scaledRadius}
                        listening={false}
                      />
                    )}
                    <Text
                      x={lx}
                      y={ly}
                      width={lw}
                      height={lh}
                      text={text}
                      fontSize={fontSize}
                      fontFamily={fontFamily}
                      fontStyle={fontStyle}
                      fill={layer.textColor || '#000000'}
                      opacity={layer.opacity}
                      align={layer.textAlign || 'left'}
                      verticalAlign="top"
                      lineHeight={lineHeightVal}
                      letterSpacing={layer.letterSpacing || 0}
                      rotation={layer.rotation || 0}
                      draggable={interactive}
                      stroke={isSelected ? '#007367' : undefined}
                      strokeWidth={isSelected ? 1 : 0}
                      hitFunc={interactive ? (context, shape) => {
                        context.beginPath()
                        context.rect(0, 0, shape.width(), shape.height())
                        context.closePath()
                        context.fillStrokeShape(shape)
                      } : undefined}
                      onClick={() => onLayerSelect?.(layer.id)}
                      onTap={() => onLayerSelect?.(layer.id)}
                      onDragEnd={(e) => handleDragEnd(layer.id, e)}
                    />
                  </React.Fragment>
                )
              }

              return null
            })}
          </KonvaLayer>
        </Stage>
      </div>
    )
  },
)
