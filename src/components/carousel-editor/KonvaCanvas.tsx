'use client'

import React, { useRef, useState, useEffect, useCallback } from 'react'
import { Stage, Layer, Group, Image as KonvaImage, Text, Rect, Transformer, Label, Tag } from 'react-konva'
import KonvaLib from 'konva'
import type Konva from 'konva'
import { CANVAS_WIDTH, CANVAS_HEIGHT, getTemplateLayers } from '@/lib/carousel/template-layers'
import type { TemplateLayerDef } from '@/lib/carousel/template-layers'
import type { SlideLayerOverride } from '@/types/database'

interface KonvaCanvasProps {
  imageUrl: string
  templateId: string
  slideContent: Record<string, string>
  layerOverrides: Record<string, SlideLayerOverride> | undefined
  containerWidth: number
  containerHeight: number
  onLayerChange: (layerName: string, override: SlideLayerOverride) => void
  onLayerSelect: (layerName: string | null) => void
  selectedLayer: string | null
  isLiveTextMode: boolean
  onThumbnailUpdate?: (dataUrl: string) => void
}

/** Map CSS font-weight strings to Konva fontStyle values.
 *  Konva accepts numeric weights ('500', '600') in fontStyle — they pass through
 *  to ctx.font which the browser Canvas API interprets correctly. */
function toKonvaFontStyle(weight?: string): string {
  if (!weight) return 'normal'
  const w = weight.toLowerCase()
  // Pass numeric weights directly (500, 600, 700, 800)
  if (/^\d{3}$/.test(w)) return w
  if (w === 'bold') return '700'
  return 'normal'
}

/** Map template font family names to self-hosted carousel font families.
 *  We self-host the exact same .ttf files from the VPS so Konva text wrapping
 *  matches ComfyUI pixel-for-pixel. */
function toCarouselFontFamily(family?: string): string {
  if (!family) return 'Montserrat Carousel'
  if (family.toLowerCase().includes('saira')) return 'Saira SemiCondensed Carousel'
  if (family.toLowerCase().includes('montserrat')) return 'Montserrat Carousel'
  return family
}

/** Auto-scale: find the largest fontSize where text fits within maxWidth x maxHeight.
 *  Uses binary search on a temporary Konva.Text node for measurement (7 iterations max). */
function fitTextToBox(
  text: string,
  maxWidth: number,
  maxHeight: number,
  fontFamily: string,
  fontStyle: string,
  lineHeight: number,
  maxFontSize: number,
  minFontSize: number = 12,
): number {
  const trimmed = text.trim()
  if (!trimmed) return maxFontSize // empty → use default (no scaling)

  let lo = minFontSize
  let hi = maxFontSize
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

  // Final check at lo
  measureNode.fontSize(lo)
  const fits = measureNode.height() <= maxHeight
  measureNode.destroy()
  return fits ? lo : Math.max(minFontSize, lo - 1)
}

/** Hook to load an image for Konva */
function useImage(src: string): [HTMLImageElement | undefined, 'loading' | 'loaded' | 'error'] {
  const [image, setImage] = useState<HTMLImageElement | undefined>()
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading')

  useEffect(() => {
    if (!src) return
    setStatus('loading')
    const img = new window.Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      setImage(img)
      setStatus('loaded')
    }
    img.onerror = () => setStatus('error')
    img.src = src
    return () => {
      img.onload = null
      img.onerror = null
    }
  }, [src])

  return [image, status]
}

/** Resolve a layer's effective position/size by merging defaults with overrides */
function resolveLayer(def: TemplateLayerDef, override?: SlideLayerOverride) {
  return {
    x: override?.x ?? def.defaultPosition.x,
    y: override?.y ?? def.defaultPosition.y,
    width: override?.width ?? def.defaultSize.width,
    height: override?.height ?? def.defaultSize.height,
    fontSize: override?.fontSize ?? def.defaultFontSize,
    opacity: override?.opacity ?? def.defaultOpacity ?? 1,
  }
}

/** Compute label Y position — above the layer, or inside if near top/bottom edge */
function getLabelY(layerY: number, layerHeight: number, labelOffset: number): number {
  // If label would go above canvas, position inside the layer top
  if (layerY - labelOffset < 0) return layerY + 4
  // If layer is near bottom edge, position inside the layer top
  if (layerY + layerHeight > CANVAS_HEIGHT - 20) return layerY + 4
  return layerY - labelOffset
}

export function KonvaCanvas({
  imageUrl,
  templateId,
  slideContent,
  layerOverrides,
  containerWidth,
  containerHeight,
  onLayerChange,
  onLayerSelect,
  selectedLayer,
  isLiveTextMode,
  onThumbnailUpdate,
}: KonvaCanvasProps) {
  const stageRef = useRef<Konva.Stage>(null)
  const transformerRef = useRef<Konva.Transformer>(null)
  const layerNodeRefs = useRef<Map<string, Konva.Node>>(new Map())

  // Auto-scale: cache to avoid recalculating when inputs haven't changed
  const autoScaleCacheRef = useRef<Map<string, number>>(new Map())
  // Auto-scale: debounce timer for writing fontSize to layer_overrides
  const autoScaleTimerRef = useRef<Map<string, NodeJS.Timeout>>(new Map())

  // Cleanup auto-scale debounce timers on unmount
  useEffect(() => {
    const timers = autoScaleTimerRef.current
    return () => { timers.forEach(t => clearTimeout(t)); timers.clear() }
  }, [])

  // Thumbnail export: debounced stage snapshot for SlideStrip
  const thumbnailTimerRef = useRef<NodeJS.Timeout | null>(null)
  useEffect(() => {
    if (!onThumbnailUpdate || !isLiveTextMode) return
    const stage = stageRef.current
    if (!stage) return

    if (thumbnailTimerRef.current) clearTimeout(thumbnailTimerRef.current)
    thumbnailTimerRef.current = setTimeout(() => {
      try {
        const dataUrl = stage.toDataURL({ pixelRatio: 0.5 })
        onThumbnailUpdate(dataUrl)
      } catch { /* canvas tainted or not ready */ }
    }, 300)

    return () => {
      if (thumbnailTimerRef.current) clearTimeout(thumbnailTimerRef.current)
    }
  }, [isLiveTextMode, onThumbnailUpdate, slideContent, layerOverrides])

  const [bgImage] = useImage(imageUrl)
  // Only load the raw input image in baked mode (no text-free BG).
  // In live text mode the VPS-rendered background already composites the image.
  const inputImageUrl = !isLiveTextMode ? (slideContent.image_url ?? '') : ''
  const [inputImage] = useImage(inputImageUrl)
  const [hoveredLayer, setHoveredLayer] = useState<string | null>(null)
  const layers = getTemplateLayers(templateId)

  // Scale to fit container while maintaining aspect ratio
  const scaleX = containerWidth / CANVAS_WIDTH
  const scaleY = containerHeight / CANVAS_HEIGHT
  const scale = Math.min(scaleX, scaleY, 1) // never scale up beyond 1:1

  const stageWidth = CANVAS_WIDTH * scale
  const stageHeight = CANVAS_HEIGHT * scale

  // Label offset in canvas coordinates (compensated for scale)
  const labelOffset = 24 / scale

  // Attach transformer to selected node
  useEffect(() => {
    const tr = transformerRef.current
    if (!tr) return

    if (selectedLayer) {
      const node = layerNodeRefs.current.get(selectedLayer)
      if (node) {
        tr.nodes([node])
        tr.getLayer()?.batchDraw()
        return
      }
    }
    tr.nodes([])
    tr.getLayer()?.batchDraw()
  }, [selectedLayer])

  // Derived: is the selected layer an image layer? (used for Transformer config)
  const selectedDef = selectedLayer ? layers.find(d => d.name === selectedLayer) : null
  const isSelectedImageLayer = selectedDef?.type === 'image' && selectedDef?.imageSource === 'input'

  const handleDragEnd = useCallback((layerName: string, e: Konva.KonvaEventObject<DragEvent>) => {
    const node = e.target
    onLayerChange(layerName, {
      x: Math.round(node.x()),
      y: Math.round(node.y()),
      width: Math.round(node.width()),
      height: Math.round(node.height()),
    })
  }, [onLayerChange])

  const handleTransformEnd = useCallback((layerName: string, e: Konva.KonvaEventObject<Event>) => {
    const node = e.target
    const scaleNodeX = node.scaleX()
    const scaleNodeY = node.scaleY()

    // Reset scale, bake into width/height (critical Konva pattern)
    node.scaleX(1)
    node.scaleY(1)

    const newWidth = Math.round(node.width() * scaleNodeX)
    const newHeight = Math.round(node.height() * scaleNodeY)
    node.width(newWidth)
    node.height(newHeight)

    onLayerChange(layerName, {
      x: Math.round(node.x()),
      y: Math.round(node.y()),
      width: newWidth,
      height: newHeight,
    })
  }, [onLayerChange])

  const handleStageClick = useCallback((e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    // Click on empty space deselects
    if (e.target === e.target.getStage()) {
      onLayerSelect(null)
    }
  }, [onLayerSelect])

  const registerRef = useCallback((name: string, node: Konva.Node | null) => {
    if (node) {
      layerNodeRefs.current.set(name, node)
    } else {
      layerNodeRefs.current.delete(name)
    }
  }, [])

  const handleMouseEnter = useCallback((layerName: string, cursorType: 'move' | 'grab' = 'move') => {
    setHoveredLayer(layerName)
    const stage = stageRef.current
    if (stage) stage.container().style.cursor = cursorType
  }, [])

  const handleMouseLeave = useCallback(() => {
    setHoveredLayer(null)
    const stage = stageRef.current
    if (stage) stage.container().style.cursor = 'default'
  }, [])

  /** Drag bound function for image layer — ensures image always covers the frame */
  const makeImageDragBound = useCallback((frameDef: TemplateLayerDef) => {
    return function dragBoundFunc(this: Konva.Node, pos: { x: number; y: number }) {
      const imgW = this.width()
      const imgH = this.height()
      const frameX = frameDef.defaultPosition.x
      const frameY = frameDef.defaultPosition.y
      const frameW = frameDef.defaultSize.width
      const frameH = frameDef.defaultSize.height

      // Image top-left can go as far left/up as needed, but must cover frame
      // Max x: image left edge <= frame left edge
      // Min x: image right edge >= frame right edge → x >= frameX + frameW - imgW
      const maxX = frameX
      const minX = frameX + frameW - imgW
      const maxY = frameY
      const minY = frameY + frameH - imgH

      return {
        x: Math.min(maxX, Math.max(minX, pos.x)),
        y: Math.min(maxY, Math.max(minY, pos.y)),
      }
    }
  }, [])

  /** Render outline rect + label for a layer */
  function renderLayerChrome(
    def: TemplateLayerDef,
    resolved: ReturnType<typeof resolveLayer>,
    isSelected: boolean,
    isHovered: boolean,
  ) {
    const labelY = getLabelY(resolved.y, resolved.height, labelOffset)
    const labelOpacity = isSelected ? 1 : isHovered ? 0.9 : 0.6

    return (
      <React.Fragment key={`chrome-${def.name}`}>
        {/* Always-visible outline */}
        <Rect
          x={resolved.x}
          y={resolved.y}
          width={resolved.width}
          height={resolved.height}
          stroke={
            isSelected
              ? '#007367'
              : isHovered
                ? 'rgba(0,115,103,0.5)'
                : 'rgba(0,115,103,0.15)'
          }
          strokeWidth={isSelected ? 2 : 1}
          dash={isSelected ? undefined : [6, 3]}
          fill={
            isSelected
              ? 'rgba(0,115,103,0.08)'
              : isHovered
                ? 'rgba(0,115,103,0.04)'
                : undefined
          }
          listening={false}
        />
        {/* Layer name label */}
        <Label
          x={resolved.x}
          y={labelY}
          opacity={labelOpacity}
          scaleX={1 / scale}
          scaleY={1 / scale}
          listening={false}
        >
          <Tag
            fill={isSelected ? '#007367' : 'rgba(0,115,103,0.75)'}
            cornerRadius={3}
          />
          <Text
            text={def.name}
            fontSize={11}
            fontFamily="Inter"
            fontStyle={isSelected ? 'bold' : 'normal'}
            fill="#fff"
            padding={3}
          />
        </Label>
      </React.Fragment>
    )
  }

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
        style={{ background: '#1a1a2e', borderRadius: 8, overflow: 'hidden' }}
      >
        {/* Background layer (non-interactive) */}
        <Layer>
          {bgImage && (
            <KonvaImage
              image={bgImage}
              x={0}
              y={0}
              width={CANVAS_WIDTH}
              height={CANVAS_HEIGHT}
              listening={false}
            />
          )}
        </Layer>

        {/* Interactive layers */}
        <Layer>
          {layers
            .filter(def => def.editable)
            .sort((a, b) => a.zIndex - b.zIndex)
            .map(def => {
              // Skip hidden layers
              if (layerOverrides?.[def.name]?.hidden) return null

              const resolved = resolveLayer(def, layerOverrides?.[def.name])
              const isSelected = selectedLayer === def.name
              const isHovered = hoveredLayer === def.name

              if (def.type === 'text' && def.contentKey) {
                const text = slideContent[def.contentKey] ?? ''
                // In live text mode: render visible text with actual colors/fonts
                // In baked mode: transparent text for hit detection only
                const textFill = isLiveTextMode ? (def.defaultColor ?? '#FFFFFF') : 'transparent'
                const fontStyle = isLiveTextMode ? toKonvaFontStyle(def.defaultFontWeight) : 'normal'
                const fontFamily = isLiveTextMode ? toCarouselFontFamily(def.defaultFontFamily) : (def.defaultFontFamily ?? 'Inter')
                const lineHeight = isLiveTextMode && def.defaultLineHeight ? def.defaultLineHeight : undefined

                // Auto-scale fontSize in live text mode (skip credits and non-editable layers)
                let fontSize = resolved.fontSize ?? 48
                const skipAutoScale = def.contentKey === 'credit' || !def.editable
                if (isLiveTextMode && !skipAutoScale) {
                  const defaultFs = def.defaultFontSize ?? 48
                  const maxFs = def.maxFontSize ?? Math.round(defaultFs * 1.5)
                  const minFs = def.minFontSize ?? Math.max(12, Math.round(defaultFs * 0.3))

                  // Cache key to avoid recalculating when inputs haven't changed
                  const cacheKey = `${def.name}:${text}:${resolved.width}:${resolved.height}:${fontFamily}:${fontStyle}:${maxFs}`
                  const cached = autoScaleCacheRef.current.get(cacheKey)
                  if (cached !== undefined) {
                    fontSize = cached
                  } else {
                    fontSize = fitTextToBox(
                      text,
                      resolved.width,
                      resolved.height,
                      fontFamily,
                      fontStyle,
                      def.defaultLineHeight ?? 1.2,
                      maxFs,
                      minFs,
                    )
                    autoScaleCacheRef.current.set(cacheKey, fontSize)
                  }

                  // Write computed fontSize to layer_overrides (debounced, only if different)
                  const currentOverrideFontSize = layerOverrides?.[def.name]?.fontSize
                  if (currentOverrideFontSize !== fontSize) {
                    const existingTimer = autoScaleTimerRef.current.get(def.name)
                    if (existingTimer) clearTimeout(existingTimer)
                    const computedSize = fontSize
                    autoScaleTimerRef.current.set(def.name, setTimeout(() => {
                      onLayerChange(def.name, { fontSize: computedSize })
                      autoScaleTimerRef.current.delete(def.name)
                    }, 100))
                  }
                }

                return (
                  <React.Fragment key={def.name}>
                    {/* Always-visible outline + label */}
                    {renderLayerChrome(def, resolved, isSelected, isHovered)}
                    <Text
                      ref={(node) => registerRef(def.name, node)}
                      x={resolved.x}
                      y={resolved.y}
                      width={resolved.width}
                      height={resolved.height}
                      text={text}
                      fontSize={fontSize}
                      fontFamily={fontFamily}
                      fontStyle={fontStyle}
                      fill={textFill}
                      opacity={1}
                      align={def.defaultTextAlign ?? 'left'}
                      verticalAlign="top"
                      lineHeight={lineHeight}
                      draggable
                      hitFunc={(context, shape) => {
                        // Fill entire bounding box so drag works on empty space too
                        context.beginPath()
                        context.rect(0, 0, shape.width(), shape.height())
                        context.closePath()
                        context.fillStrokeShape(shape)
                      }}
                      onClick={() => onLayerSelect(def.name)}
                      onTap={() => onLayerSelect(def.name)}
                      onDragEnd={(e) => handleDragEnd(def.name, e)}
                      onTransformEnd={(e) => handleTransformEnd(def.name, e)}
                      onMouseEnter={() => handleMouseEnter(def.name)}
                      onMouseLeave={handleMouseLeave}
                    />
                  </React.Fragment>
                )
              }

              if (def.type === 'image' && def.imageSource === 'input') {
                // Frame bounds from template definition
                const frameX = def.defaultPosition.x
                const frameY = def.defaultPosition.y
                const frameW = def.defaultSize.width
                const frameH = def.defaultSize.height

                if (isLiveTextMode) {
                  // In live text mode, the text-free BG already has the image composited
                  // with proper fill-crop, gradient overlays, and logo.
                  // Render only a transparent hit area for selection (like text in baked mode).
                  return (
                    <React.Fragment key={def.name}>
                      {renderLayerChrome(def, { x: frameX, y: frameY, width: frameW, height: frameH, fontSize: undefined, opacity: 1 }, isSelected, isHovered)}
                      <Rect
                        ref={(node) => registerRef(def.name, node)}
                        x={frameX}
                        y={frameY}
                        width={frameW}
                        height={frameH}
                        fill="transparent"
                        draggable={false}
                        onClick={() => onLayerSelect(def.name)}
                        onTap={() => onLayerSelect(def.name)}
                        onMouseEnter={() => handleMouseEnter(def.name, 'grab')}
                        onMouseLeave={handleMouseLeave}
                      />
                    </React.Fragment>
                  )
                }

                // Baked mode: render the raw input image (no text-free BG available)
                if (!inputImage) return null // image not loaded yet

                // Compute "fill" crop defaults matching ComfyUI's resize_mode: "fill"
                // Scale image so it covers the frame, then center-crop the overflow
                const hasOverrides = layerOverrides?.[def.name] != null
                let imgX: number, imgY: number, imgW: number, imgH: number
                if (hasOverrides) {
                  imgX = layerOverrides![def.name]!.x ?? frameX
                  imgY = layerOverrides![def.name]!.y ?? frameY
                  imgW = layerOverrides![def.name]!.width ?? frameW
                  imgH = layerOverrides![def.name]!.height ?? frameH
                } else {
                  // Fill-crop: scale to cover frame, center the overflow
                  const natW = inputImage.naturalWidth || inputImage.width
                  const natH = inputImage.naturalHeight || inputImage.height
                  const scaleToFill = Math.max(frameW / natW, frameH / natH)
                  imgW = Math.round(natW * scaleToFill)
                  imgH = Math.round(natH * scaleToFill)
                  imgX = frameX + Math.round((frameW - imgW) / 2)
                  imgY = frameY + Math.round((frameH - imgH) / 2)
                }

                return (
                  <React.Fragment key={def.name}>
                    {renderLayerChrome(def, { x: frameX, y: frameY, width: frameW, height: frameH, fontSize: undefined, opacity: 1 }, isSelected, isHovered)}
                    <Group
                      clipX={frameX}
                      clipY={frameY}
                      clipWidth={frameW}
                      clipHeight={frameH}
                    >
                      <KonvaImage
                        ref={(node) => registerRef(def.name, node)}
                        image={inputImage}
                        x={imgX}
                        y={imgY}
                        width={imgW}
                        height={imgH}
                        draggable
                        dragBoundFunc={makeImageDragBound(def)}
                        onClick={() => onLayerSelect(def.name)}
                        onTap={() => onLayerSelect(def.name)}
                        onDragStart={() => {
                          const stage = stageRef.current
                          if (stage) stage.container().style.cursor = 'grabbing'
                        }}
                        onDragEnd={(e) => {
                          const stage = stageRef.current
                          if (stage) stage.container().style.cursor = 'grab'
                          handleDragEnd(def.name, e)
                        }}
                        onTransformEnd={(e) => handleTransformEnd(def.name, e)}
                        onMouseEnter={() => handleMouseEnter(def.name, 'grab')}
                        onMouseLeave={handleMouseLeave}
                      />
                    </Group>
                  </React.Fragment>
                )
              }

              // Static image layers (logo, banner_frame) — baked into text-free BG,
              // rendered as transparent draggable hit areas for repositioning
              if (def.type === 'image' && def.imageSource === 'static') {
                return (
                  <React.Fragment key={def.name}>
                    {renderLayerChrome(def, resolved, isSelected, isHovered)}
                    <Rect
                      ref={(node) => registerRef(def.name, node)}
                      x={resolved.x}
                      y={resolved.y}
                      width={resolved.width}
                      height={resolved.height}
                      fill="transparent"
                      draggable
                      onClick={() => onLayerSelect(def.name)}
                      onTap={() => onLayerSelect(def.name)}
                      onDragEnd={(e) => handleDragEnd(def.name, e)}
                      onTransformEnd={(e) => handleTransformEnd(def.name, e)}
                      onMouseEnter={() => handleMouseEnter(def.name, 'grab')}
                      onMouseLeave={handleMouseLeave}
                    />
                  </React.Fragment>
                )
              }

              // Shape layers
              if (def.type === 'shape') {
                return (
                  <React.Fragment key={def.name}>
                    {renderLayerChrome(def, resolved, isSelected, isHovered)}
                    <Rect
                      ref={(node) => registerRef(def.name, node)}
                      x={resolved.x}
                      y={resolved.y}
                      width={resolved.width}
                      height={resolved.height}
                      opacity={resolved.opacity}
                      fill="transparent"
                      draggable
                      onClick={() => onLayerSelect(def.name)}
                      onTap={() => onLayerSelect(def.name)}
                      onDragEnd={(e) => handleDragEnd(def.name, e)}
                      onTransformEnd={(e) => handleTransformEnd(def.name, e)}
                      onMouseEnter={() => handleMouseEnter(def.name)}
                      onMouseLeave={handleMouseLeave}
                    />
                  </React.Fragment>
                )
              }

              return null
            })}

          {/* Custom text layers (user-added via "Add Text") */}
          {layerOverrides && Object.entries(layerOverrides)
            .filter(([, ov]) => ov.isCustom && !ov.hidden)
            .map(([layerName, ov]) => {
              const text = slideContent[ov.contentKey ?? layerName] ?? 'New Text'
              const x = ov.x ?? 60
              const y = ov.y ?? 600
              const width = ov.width ?? 400
              const height = ov.height ?? 100
              const fontSize = ov.fontSize ?? 48
              const fontFamily = toCarouselFontFamily(ov.fontFamily)
              const fontStyle = toKonvaFontStyle(ov.fontWeight)
              const color = ov.color ?? '#FFFFFF'
              const textAlign = ov.textAlign ?? 'left'
              const lineHeightVal = ov.lineHeight ?? 1.2
              const isSelected = selectedLayer === layerName
              const isHovered = hoveredLayer === layerName

              const resolved = { x, y, width, height, fontSize, opacity: 1 }
              const fakeDef: TemplateLayerDef = {
                name: layerName,
                type: 'text',
                defaultPosition: { x, y },
                defaultSize: { width, height },
                defaultFontSize: fontSize,
                zIndex: 20,
                editable: true,
              }

              return (
                <React.Fragment key={layerName}>
                  {renderLayerChrome(fakeDef, resolved, isSelected, isHovered)}
                  <Text
                    ref={(node) => registerRef(layerName, node)}
                    x={x}
                    y={y}
                    width={width}
                    height={height}
                    text={text}
                    fontSize={fontSize}
                    fontFamily={fontFamily}
                    fontStyle={fontStyle}
                    fill={isLiveTextMode ? color : 'transparent'}
                    align={textAlign}
                    verticalAlign="top"
                    lineHeight={lineHeightVal}
                    draggable
                    hitFunc={(context, shape) => {
                      context.beginPath()
                      context.rect(0, 0, shape.width(), shape.height())
                      context.closePath()
                      context.fillStrokeShape(shape)
                    }}
                    onClick={() => onLayerSelect(layerName)}
                    onTap={() => onLayerSelect(layerName)}
                    onDragEnd={(e) => handleDragEnd(layerName, e)}
                    onTransformEnd={(e) => handleTransformEnd(layerName, e)}
                    onMouseEnter={() => handleMouseEnter(layerName)}
                    onMouseLeave={handleMouseLeave}
                  />
                </React.Fragment>
              )
            })}

          {/* Transformer adapts config for image vs text/shape */}
          <Transformer
            ref={transformerRef}
            rotateEnabled={false}
            keepRatio={!!isSelectedImageLayer}
            enabledAnchors={isSelectedImageLayer
              ? ['top-left', 'top-right', 'bottom-left', 'bottom-right']
              : undefined}
            borderStroke="#007367"
            anchorStroke="#007367"
            anchorFill="#fff"
            anchorSize={10}
            anchorCornerRadius={2}
            boundBoxFunc={(_, newBox) => {
              if (isSelectedImageLayer && selectedDef) {
                const frameW = selectedDef.defaultSize.width
                const frameH = selectedDef.defaultSize.height
                const maxW = frameW * 3
                const maxH = frameH * 3
                if (Math.abs(newBox.width) < frameW) newBox.width = frameW * Math.sign(newBox.width || 1)
                if (Math.abs(newBox.height) < frameH) newBox.height = frameH * Math.sign(newBox.height || 1)
                if (Math.abs(newBox.width) > maxW) newBox.width = maxW * Math.sign(newBox.width || 1)
                if (Math.abs(newBox.height) > maxH) newBox.height = maxH * Math.sign(newBox.height || 1)
              } else {
                if (newBox.width < 20) newBox.width = 20
                if (newBox.height < 20) newBox.height = 20
              }
              return newBox
            }}
          />
        </Layer>
      </Stage>
    </div>
  )
}
