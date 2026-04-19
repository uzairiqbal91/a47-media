'use client'

import React, { useRef, useState, useEffect, useCallback, useMemo, useImperativeHandle, forwardRef } from 'react'
import { Stage, Layer as KonvaLayer, Group, Image as KonvaImage, Text, Rect } from 'react-konva'
import KonvaLib from 'konva'
import type Konva from 'konva'
import type { Layer } from '@/lib/figma/types'
import { computeClipArea } from '@/lib/figma/types'

// --- Types ---

interface MaskedImage {
  canvas: HTMLCanvasElement
  visX: number
  visY: number
  visW: number
  visH: number
}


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
  /** Figma composite preview — renders as base image for pixel-perfect static elements */
  previewUrl?: string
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
 * Strategy: **Pure proportional mapping**
 * Every layer maintains the same relative position and size in the canvas.
 * X coords/widths scale by scaleX, Y coords/heights scale by scaleY.
 * Oversized layers (extending beyond canvas) keep their proportional position —
 * the Konva canvas naturally clips the visible portion.
 * Decoratives & banners use uniform sizeScale to preserve aspect ratio.
 */
function adaptLayerToFormat(
  layer: Layer,
  targetW: number,
  targetH: number,
  nativeW: number,
  nativeH: number,
): { x: number; y: number; w: number; h: number; fontSize: number } {
  const scaleX = targetW / nativeW
  const scaleY = targetH / nativeH
  const sizeScale = Math.min(scaleX, scaleY)
  const fontSize = Math.max(8, Math.round((layer.fontSize || 16) * sizeScale))

  // Proportional per-axis — every layer maintains its relative canvas position.
  // Oversized layers get negative coords / large sizes — canvas clips naturally.
  const x = Math.round(layer.x * scaleX)
  const y = Math.round(layer.y * scaleY)
  let w = Math.round(layer.width * scaleX)
  let h = Math.round(layer.height * scaleY)

  // Small decoratives/shapes (logos, icons): uniform scale to preserve aspect ratio.
  // Large decoratives/shapes (background graphics extending beyond canvas): per-axis to fill canvas area.
  // Text banners: always uniform.
  const isSmall = layer.width <= nativeW * 0.5 && layer.height <= nativeH * 0.5
  if ((layer.type === 'decorative' || layer.type === 'shape') && isSmall) {
    w = Math.round(layer.width * sizeScale)
    h = Math.round(layer.height * sizeScale)
  } else if (layer.type === 'text' && layer.fillColor) {
    w = Math.round(layer.width * sizeScale)
    h = Math.round(layer.height * sizeScale)
  }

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
    wrap: 'word',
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
      previewUrl,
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
    const contentLayerRef = useRef<Konva.Layer>(null)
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
        if (l.type === 'image' && values[l.id]) {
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
        const loadUrl = proxyUrl(url)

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
          // CORS may block crossOrigin=anonymous on some URLs.
          // Retry through the proxy if we weren't already using it.
          const proxyFallback = `/api/figma/image-proxy?url=${encodeURIComponent(url)}`
          if (loadUrl !== proxyFallback) {
            const retryImg = new window.Image()
            retryImg.crossOrigin = 'anonymous'
            retryImg.onload = () => {
              imageCacheRef.current.set(proxyFallback, retryImg)
              if (!cancelled) setLoadedImages(prev => ({ ...prev, [key]: retryImg }))
            }
            retryImg.onerror = () => {
              console.warn(`[KonvaRenderer] Failed to load image (even via proxy): ${url.substring(0, 100)}`)
            }
            retryImg.src = proxyFallback
          } else {
            console.warn(`[KonvaRenderer] Failed to load image: ${url.substring(0, 100)}`)
          }
        }
        img.src = loadUrl
      }

      return () => { cancelled = true }
    }, [imageUrlsJson])

    // Set high-quality image smoothing on content layer (stable ref, no re-mount)
    useEffect(() => {
      const layer = contentLayerRef.current
      if (!layer) return
      const ctx = (layer.getCanvas() as any)?.getContext()?._context as CanvasRenderingContext2D | undefined
      if (ctx) ctx.imageSmoothingQuality = 'high'
    })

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

    const dragStartRef = useRef<{ x: number; y: number } | null>(null)

    const handleDragStart = useCallback((e: Konva.KonvaEventObject<DragEvent>) => {
      dragStartRef.current = { x: e.target.x(), y: e.target.y() }
    }, [])

    const handleDragEnd = useCallback((layerId: string, canvasX: number, canvasY: number, e: Konva.KonvaEventObject<DragEvent>) => {
      // Always clear start ref so a cancelled or no-op drag doesn't leak state into the next drag.
      const start = dragStartRef.current
      dragStartRef.current = null
      if (!interactive || !onLayerChange) return
      const node = e.target
      if (!start) {
        onLayerChange(layerId, { x: Math.round(canvasX), y: Math.round(canvasY) })
        return
      }
      const deltaX = node.x() - start.x
      const deltaY = node.y() - start.y
      onLayerChange(layerId, {
        x: Math.round(canvasX + deltaX),
        y: Math.round(canvasY + deltaY),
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

    // Compute masked images: when user provides an image for a layer that has an asset PNG
    // (exported by Figma with mask/clip baked in), apply the asset's alpha channel as a mask
    // to the user image. This preserves clip shapes that Figma doesn't export as data.
    // Canvas is sized to the VISIBLE area (not full oversized layer) so cover-crop is correct.
    // Per-layer caching: only recomputes when a specific layer's inputs change.
    const maskedCacheRef = useRef<Map<string, { key: string; image: MaskedImage }>>(new Map())

    const maskedImages = useMemo(() => {
      const result: Record<string, MaskedImage> = {}
      for (const layer of layers) {
        if (layer.type !== 'image') continue
        const userImg = loadedImages[`input_${layer.id}`]
        const assetImg = loadedImages[layer.id]
        if (!userImg || !assetImg) continue

        const aw = assetImg.naturalWidth || assetImg.width
        const ah = assetImg.naturalHeight || assetImg.height
        if (aw < 1 || ah < 1) continue

        // Per-layer cache key
        const cacheKey = `${layer.id}:${userImg.src}:${assetImg.src}:${width}:${height}`
        const cached = maskedCacheRef.current.get(layer.id)
        if (cached && cached.key === cacheKey) {
          result[layer.id] = cached.image
          continue
        }

        // Compute adapted layer bounds
        const adapted = isAdapted ? adaptLayerToFormat(layer, width, height, nw, nh) : null
        const lx = adapted ? adapted.x : layer.x
        const ly = adapted ? adapted.y : layer.y
        const lw = adapted ? adapted.w : layer.width
        const lh = adapted ? adapted.h : layer.height

        // Compute visible area using shared helper
        const clip = computeClipArea(layer.clipBounds, isAdapted, width, height, nw, nh)
        const visX = Math.max(clip.x0, lx)
        const visY = Math.max(clip.y0, ly)
        const visW = Math.max(1, Math.min(clip.x1, lx + lw) - visX)
        const visH = Math.max(1, Math.min(clip.y1, ly + lh) - visY)

        // Map visible area back to asset pixel coordinates
        const srcX = lw > 0 ? ((visX - lx) / lw) * aw : 0
        const srcY = lh > 0 ? ((visY - ly) / lh) * ah : 0
        const srcW = lw > 0 ? (visW / lw) * aw : aw
        const srcH = lh > 0 ? (visH / lh) * ah : ah

        // Check if asset has meaningful transparency in the visible area
        const checkCanvas = document.createElement('canvas')
        const checkW = Math.min(Math.round(visW), 200)
        const checkH = Math.min(Math.round(visH), 200)
        checkCanvas.width = checkW
        checkCanvas.height = checkH
        const checkCtx = checkCanvas.getContext('2d')
        if (!checkCtx) continue
        checkCtx.drawImage(assetImg, srcX, srcY, srcW, srcH, 0, 0, checkW, checkH)
        const checkData = checkCtx.getImageData(0, 0, checkW, checkH).data
        let transparentPixels = 0
        const totalPixels = checkW * checkH
        for (let i = 3; i < checkData.length; i += 16) {
          if (checkData[i] < 128) transparentPixels++
        }
        const transparentRatio = transparentPixels / Math.ceil(totalPixels / 4)
        const cW = Math.round(visW)
        const cH = Math.round(visH)

        if (transparentRatio < 0.05) {
          continue
        }

        // User image cover-crop values
        const natW = userImg.naturalWidth || userImg.width
        const natH = userImg.naturalHeight || userImg.height
        const coverScale = Math.max(visW / natW, visH / natH)
        const drawW = Math.round(natW * coverScale)
        const drawH = Math.round(natH * coverScale)
        const drawX = Math.round((visW - drawW) / 2)
        const drawY = Math.round((visH - drawH) / 2)

        // Create canvas at visible area dimensions
        const canvas = document.createElement('canvas')
        canvas.width = cW
        canvas.height = cH
        const ctx = canvas.getContext('2d')
        if (!ctx) continue

        ctx.drawImage(userImg, drawX, drawY, drawW, drawH)
        ctx.globalCompositeOperation = 'destination-in'
        ctx.drawImage(assetImg, srcX, srcY, srcW, srcH, 0, 0, visW, visH)

        const masked: MaskedImage = { canvas, visX, visY, visW, visH }
        maskedCacheRef.current.set(layer.id, { key: cacheKey, image: masked })
        result[layer.id] = masked
      }
      return result
    }, [layers, loadedImages, width, height, nw, nh, isAdapted])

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
          <KonvaLayer ref={contentLayerRef}>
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
                // Prefer exported PNG if available (may have complex visual effects)
                const shapeImg = loadedImages[layer.id]
                if (shapeImg) {
                  return (
                    <KonvaImage
                      key={layer.id}
                      image={shapeImg}
                      x={lx}
                      y={ly}
                      width={lw}
                      height={lh}
                      opacity={layer.opacity}
                      rotation={layer.rotation || 0}
                      draggable={isSelected}
                      stroke={isSelected ? '#007367' : undefined}
                      strokeWidth={isSelected ? 2 : 0}
                      onClick={() => onLayerSelect?.(layer.id)}
                      onTap={() => onLayerSelect?.(layer.id)}
                      onDragStart={handleDragStart}
                      onDragEnd={(e) => handleDragEnd(layer.id, lx, ly, e)}
                    />
                  )
                }

                // Fallback: simple rect with fill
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
                    draggable={isSelected}
                    stroke={isSelected ? '#007367' : undefined}
                    strokeWidth={isSelected ? 2 : 0}
                    onClick={() => onLayerSelect?.(layer.id)}
                    onTap={() => onLayerSelect?.(layer.id)}
                    onDragStart={handleDragStart}
                    onDragEnd={(e) => handleDragEnd(layer.id, lx, ly, e)}
                  />
                )
              }

              // --- Overlay layer (gradient / complex shape PNG) ---
              if (layer.type === 'overlay') {
                // Prefer the exported PNG — it preserves complex shapes, clip paths,
                // and transparency cutouts that a simple gradient Rect cannot replicate.
                const overlayImg = loadedImages[layer.id]
                if (overlayImg) {
                  return (
                    <KonvaImage
                      key={layer.id}
                      image={overlayImg}
                      x={lx}
                      y={ly}
                      width={lw}
                      height={lh}
                      opacity={layer.opacity}
                      rotation={layer.rotation || 0}
                      draggable={isSelected}
                      stroke={isSelected ? '#007367' : undefined}
                      strokeWidth={isSelected ? 2 : 0}
                      onClick={() => onLayerSelect?.(layer.id)}
                      onTap={() => onLayerSelect?.(layer.id)}
                      onDragStart={handleDragStart}
                      onDragEnd={(e) => handleDragEnd(layer.id, lx, ly, e)}
                    />
                  )
                }

                // Fallback: render as gradient/solid rect if no image available
                const overlayProps: Record<string, number | string | boolean | { x: number; y: number } | (number | string)[]> = {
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
                    draggable={isSelected}
                    stroke={isSelected ? '#007367' : undefined}
                    strokeWidth={isSelected ? 2 : 0}
                    onClick={() => onLayerSelect?.(layer.id)}
                    onTap={() => onLayerSelect?.(layer.id)}
                    onDragStart={handleDragStart}
                    onDragEnd={(e) => handleDragEnd(layer.id, lx, ly, e)}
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
                      draggable={isSelected}
                      onClick={() => onLayerSelect?.(layer.id)}
                      onTap={() => onLayerSelect?.(layer.id)}
                      onDragStart={handleDragStart}
                      onDragEnd={(e) => handleDragEnd(layer.id, lx, ly, e)}
                    />
                  )
                }

                // Stretch to fill layer bounds (matches CSS objectFit: fill)
                // Assets are pre-rendered PNGs at correct dimensions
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
                    draggable={isSelected}
                    stroke={isSelected ? '#9CA3AF' : undefined}
                    strokeWidth={isSelected ? 2 : 0}
                    onClick={() => onLayerSelect?.(layer.id)}
                    onTap={() => onLayerSelect?.(layer.id)}
                    onDragStart={handleDragStart}
                    onDragEnd={(e) => handleDragEnd(layer.id, lx, ly, e)}
                  />
                )
              }

              // --- Image layer (user-fillable) ---
              if (layer.type === 'image') {
                const inputImg = loadedImages[`input_${layer.id}`]
                const assetImg = loadedImages[layer.id]
                const img = inputImg || assetImg
                const isUserImage = !!inputImg

                // Clip area using shared helper
                const clip = computeClipArea(layer.clipBounds, isAdapted, width, height, nw, nh)

                // Visible area: intersect layer bounds with clip area
                const visX = Math.max(clip.x0, lx)
                const visY = Math.max(clip.y0, ly)
                const visRight = Math.min(clip.x1, lx + lw)
                const visBottom = Math.min(clip.y1, ly + lh)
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
                      draggable={isSelected}
                      onClick={() => onLayerSelect?.(layer.id)}
                      onTap={() => onLayerSelect?.(layer.id)}
                      onDragStart={handleDragStart}
                      onDragEnd={(e) => handleDragEnd(layer.id, lx, ly, e)}
                    />
                  )
                }

                if (isUserImage) {
                  // Check for masked version (asset alpha applied to user image)
                  // This preserves clip/mask shapes from the Figma design
                  const masked = maskedImages[layer.id]
                  if (masked) {
                    return (
                      <KonvaImage
                        key={layer.id}
                        image={masked.canvas}
                        x={masked.visX}
                        y={masked.visY}
                        width={masked.visW}
                        height={masked.visH}
                        opacity={layer.opacity}
                        draggable={isSelected}
                        onClick={() => onLayerSelect?.(layer.id)}
                        onTap={() => onLayerSelect?.(layer.id)}
                        onDragStart={handleDragStart}
                        onDragEnd={(e) => handleDragEnd(layer.id, lx, ly, e)}
                      />
                    )
                  }

                  // Fallback: no asset mask — cover-crop user image to visible area
                  const natW = img.naturalWidth || img.width
                  const natH = img.naturalHeight || img.height
                  const coverScale = Math.max(visW / natW, visH / natH)
                  const imgW = Math.round(natW * coverScale)
                  const imgH = Math.round(natH * coverScale)
                  const imgX = visX + Math.round((visW - imgW) / 2)
                  const imgY = visY + Math.round((visH - imgH) / 2)

                  return (
                    <Group
                      key={layer.id}
                      x={0}
                      y={0}
                      clipX={visX}
                      clipY={visY}
                      clipWidth={visW}
                      clipHeight={visH}
                      draggable={isSelected}
                      onClick={() => onLayerSelect?.(layer.id)}
                      onTap={() => onLayerSelect?.(layer.id)}
                      onDragStart={handleDragStart}
                      onDragEnd={(e) => handleDragEnd(layer.id, lx, ly, e)}
                    >
                      <KonvaImage
                        image={img}
                        x={imgX}
                        y={imgY}
                        width={imgW}
                        height={imgH}
                        opacity={layer.opacity}
                      />
                    </Group>
                  )
                }

                // Asset image (default): render at full layer bounds, clip to visible area
                // Asset PNGs are pre-rendered by Figma with masks/clips baked in
                return (
                  <Group
                    key={layer.id}
                    x={0}
                    y={0}
                    clipX={visX}
                    clipY={visY}
                    clipWidth={visW}
                    clipHeight={visH}
                    draggable={isSelected}
                    onClick={() => onLayerSelect?.(layer.id)}
                    onTap={() => onLayerSelect?.(layer.id)}
                    onDragStart={handleDragStart}
                    onDragEnd={(e) => handleDragEnd(layer.id, lx, ly, e)}
                  >
                    <KonvaImage
                      image={img}
                      x={lx}
                      y={ly}
                      width={lw}
                      height={lh}
                      opacity={layer.opacity}
                    />
                  </Group>
                )
              }

              // --- Text layer ---
              if (layer.type === 'text') {
                // Use provided value if available (regardless of requiresInput),
                // otherwise fall back to textContent for template preview mode
                const inputValue = values[layer.id] !== undefined ? values[layer.id] : undefined
                const text = inputValue ?? layer.textContent ?? ''

                const fontFamily = normalizeFont(layer.fontFamily || 'Inter')
                const fontWeight = layer.fontWeight || 400
                const baseFontSize = lFontSize
                const lineHeightVal = layer.lineHeight || 1.2
                const fontStyle = fontWeight >= 700 ? 'bold' : fontWeight >= 500 ? String(fontWeight) : 'normal'

                // Auto-scale text to fit box (only shrinks — never grows beyond designed font size)
                const cacheKey = `${layer.id}:${text}:${lw}:${lh}:${fontFamily}:${fontStyle}:${baseFontSize}`
                let fontSize = autoScaleCacheRef.current.get(cacheKey)
                if (fontSize === undefined) {
                  const maxFs = baseFontSize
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

                // Clip text to layer bounds so it never overflows
                return (
                  <Group
                    key={layer.id}
                    x={lx}
                    y={ly}
                    clipX={0}
                    clipY={0}
                    clipWidth={lw}
                    clipHeight={lh}
                    rotation={layer.rotation || 0}
                    draggable={isSelected}
                    onClick={() => onLayerSelect?.(layer.id)}
                    onTap={() => onLayerSelect?.(layer.id)}
                    onDragStart={handleDragStart}
                    onDragEnd={(e) => handleDragEnd(layer.id, lx, ly, e)}
                  >
                    {layer.fillColor && (
                      <Rect
                        width={lw}
                        height={lh}
                        fill={layer.fillColor}
                        cornerRadius={scaledRadius}
                        listening={false}
                      />
                    )}
                    <Text
                      width={lw}
                      height={lh}
                      text={text}
                      wrap="word"
                      fontSize={fontSize}
                      fontFamily={fontFamily}
                      fontStyle={fontStyle}
                      fill={layer.textColor || '#000000'}
                      opacity={layer.opacity}
                      align={layer.textAlign || 'left'}
                      verticalAlign="top"
                      lineHeight={lineHeightVal}
                      letterSpacing={layer.letterSpacing || 0}
                      stroke={isSelected ? '#007367' : undefined}
                      strokeWidth={isSelected ? 1 : 0}
                      hitFunc={interactive ? (context, shape) => {
                        context.beginPath()
                        context.rect(0, 0, shape.width(), shape.height())
                        context.closePath()
                        context.fillStrokeShape(shape)
                      } : undefined}
                    />
                  </Group>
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
