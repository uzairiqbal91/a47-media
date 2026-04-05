/**
 * Client-side Konva composition utility.
 * Renders a complete Figma template slide (background + image + text + decoratives)
 * using the Konva library directly (no React-Konva) and exports as a PNG data URL.
 *
 * Used after render-figma-slides generates source images — this composites
 * the source image + template design + AI text into a final slide.
 */

import KonvaLib from 'konva'
import type { Layer } from './types'

export interface ComposeSlideOptions {
  width: number
  height: number
  layers: Layer[]
  /** Values keyed by layer.id — text content for text layers, image URLs for image layers */
  values: Record<string, string>
  background?: {
    type: string
    color?: string
    stops?: { position: number; color: string }[]
  }
}

/** Proxy external URLs through our API to bypass CORS */
function proxyUrl(url: string): string {
  if (!url || url.startsWith('data:') || url.startsWith('blob:')) return url
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
  if (supabaseUrl && url.startsWith(supabaseUrl)) return url
  return `/api/figma/image-proxy?url=${encodeURIComponent(url)}`
}

function normalizeFont(name: string): string {
  return name.replace(/([a-z])([A-Z])/g, '$1 $2')
}

/** Load an image with CORS proxy support. Rejects on error (caller uses allSettled). */
function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new window.Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Failed to load: ${url.slice(0, 80)}`))
    img.src = proxyUrl(url)
  })
}

/** Binary search for the largest fontSize where text fits within box dimensions */
function fitTextToBox(
  text: string,
  maxWidth: number,
  maxHeight: number,
  fontFamily: string,
  fontStyle: string,
  lineHeight: number,
  maxFontSize: number,
  minFontSize: number = 8,
): number {
  const trimmed = text.trim()
  if (!trimmed) return maxFontSize

  let lo = minFontSize
  let hi = maxFontSize
  const measureNode = new KonvaLib.Text({
    text: trimmed,
    width: maxWidth,
    wrap: 'char',
    fontFamily,
    fontStyle,
    lineHeight,
  })

  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    measureNode.fontSize(mid)
    if (measureNode.height() <= maxHeight) lo = mid
    else hi = mid - 1
  }

  measureNode.fontSize(lo)
  const fits = measureNode.height() <= maxHeight
  measureNode.destroy()
  return fits ? lo : Math.max(minFontSize, lo - 1)
}

/** Load Google Fonts needed by text layers */
async function loadFonts(layers: Layer[]): Promise<void> {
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

  const linkId = 'compose-slide-fonts'
  let link = document.getElementById(linkId) as HTMLLinkElement | null
  const href = `https://fonts.googleapis.com/css2?${fontFamilies.join('&')}&display=swap`

  if (!link || link.getAttribute('href') !== href) {
    link?.remove()
    link = document.createElement('link')
    link.id = linkId
    link.rel = 'stylesheet'
    link.href = href
    document.head.appendChild(link)
  }

  // Wait for fonts (3s timeout)
  await Promise.race([
    document.fonts.ready,
    new Promise(resolve => setTimeout(resolve, 3000)),
  ])
}

/**
 * Compose a complete template slide as a PNG data URL.
 * Renders background, image layers (cover-cropped), decoratives, overlays, shapes, and text.
 */
export async function composeSlideImage(options: ComposeSlideOptions): Promise<string> {
  const { width, height, layers, values, background } = options

  await loadFonts(layers)

  // Offscreen DOM container for Konva
  const container = document.createElement('div')
  container.style.position = 'absolute'
  container.style.left = '-9999px'
  container.style.top = '-9999px'
  document.body.appendChild(container)

  try {
    const stage = new KonvaLib.Stage({ container, width, height })
    const konvaLayer = new KonvaLib.Layer()
    stage.add(konvaLayer)

    // ── Background ──
    const bgRect = new KonvaLib.Rect({ x: 0, y: 0, width, height })
    if (background?.type === 'gradient' && background.stops && background.stops.length >= 2) {
      const stops: (number | string)[] = []
      for (const s of background.stops) stops.push(s.position, s.color)
      bgRect.fillLinearGradientStartPoint({ x: 0, y: 0 })
      bgRect.fillLinearGradientEndPoint({ x: 0, y: height })
      bgRect.fillLinearGradientColorStops(stops)
    } else {
      bgRect.fill(background?.color || '#F3F4F6')
    }
    konvaLayer.add(bgRect)

    // ── Load all images in parallel ──
    const imageMap: Record<string, HTMLImageElement> = {}
    const loadPromises: Promise<void>[] = []

    for (const l of layers) {
      if (l.assetUrl) {
        loadPromises.push(
          loadImage(l.assetUrl)
            .then(img => { imageMap[l.id] = img })
            .catch(() => { /* skip failed assets */ })
        )
      }
      if (l.type === 'image' && l.requiresInput && values[l.id]) {
        loadPromises.push(
          loadImage(values[l.id])
            .then(img => { imageMap[`input_${l.id}`] = img })
            .catch(() => { /* skip */ })
        )
      }
    }

    await Promise.allSettled(loadPromises)

    // ── Render layers in z-order ──
    const sortedLayers = layers.filter(l => l.visible !== false)

    for (const l of sortedLayers) {
      // Shape layer
      if (l.type === 'shape') {
        const shapeImg = imageMap[l.id]
        if (shapeImg) {
          konvaLayer.add(new KonvaLib.Image({
            image: shapeImg, x: l.x, y: l.y,
            width: l.width, height: l.height,
            opacity: l.opacity, rotation: l.rotation || 0,
          }))
        } else if (l.fillColor) {
          konvaLayer.add(new KonvaLib.Rect({
            x: l.x, y: l.y, width: l.width, height: l.height,
            fill: l.fillColor, opacity: l.opacity,
            cornerRadius: l.borderRadius || 0,
            rotation: l.rotation || 0,
          }))
        }
      }

      // Overlay layer
      else if (l.type === 'overlay') {
        const overlayImg = imageMap[l.id]
        if (overlayImg) {
          konvaLayer.add(new KonvaLib.Image({
            image: overlayImg, x: l.x, y: l.y,
            width: l.width, height: l.height,
            opacity: l.opacity, rotation: l.rotation || 0,
          }))
        } else if (l.gradientStops && l.gradientStops.length >= 2) {
          const rect = new KonvaLib.Rect({
            x: l.x, y: l.y, width: l.width, height: l.height,
            opacity: l.opacity, rotation: l.rotation || 0,
          })
          const stops: (number | string)[] = []
          for (const s of l.gradientStops) stops.push(s.position, s.color)
          rect.fillLinearGradientStartPoint({ x: 0, y: 0 })
          rect.fillLinearGradientEndPoint({ x: 0, y: l.height })
          rect.fillLinearGradientColorStops(stops)
          konvaLayer.add(rect)
        } else if (l.fillColor) {
          konvaLayer.add(new KonvaLib.Rect({
            x: l.x, y: l.y, width: l.width, height: l.height,
            fill: l.fillColor, opacity: l.opacity,
          }))
        }
      }

      // Decorative layer (static PNG)
      else if (l.type === 'decorative') {
        const img = imageMap[l.id]
        if (img) {
          konvaLayer.add(new KonvaLib.Image({
            image: img, x: l.x, y: l.y,
            width: l.width, height: l.height,
            opacity: l.opacity, rotation: l.rotation || 0,
          }))
        }
      }

      // Image layer (user-fillable)
      else if (l.type === 'image') {
        const inputImg = imageMap[`input_${l.id}`]
        const assetImg = imageMap[l.id]
        const img = inputImg || assetImg

        if (img) {
          if (inputImg) {
            // Cover-crop: scale image to cover layer bounds, center overflow
            const natW = img.naturalWidth || img.width
            const natH = img.naturalHeight || img.height
            const coverScale = Math.max(l.width / natW, l.height / natH)
            const drawW = Math.round(natW * coverScale)
            const drawH = Math.round(natH * coverScale)
            const drawX = l.x + Math.round((l.width - drawW) / 2)
            const drawY = l.y + Math.round((l.height - drawH) / 2)

            const group = new KonvaLib.Group({
              clipX: l.x, clipY: l.y,
              clipWidth: l.width, clipHeight: l.height,
            })
            group.add(new KonvaLib.Image({
              image: img, x: drawX, y: drawY,
              width: drawW, height: drawH, opacity: l.opacity,
            }))
            konvaLayer.add(group)
          } else {
            // Asset image (pre-rendered by Figma)
            konvaLayer.add(new KonvaLib.Image({
              image: img, x: l.x, y: l.y,
              width: l.width, height: l.height, opacity: l.opacity,
            }))
          }
        }
      }

      // Text layer
      else if (l.type === 'text') {
        const text = (l.requiresInput ? values[l.id] : l.textContent) || ''
        if (!text.trim()) continue

        const fontFamily = normalizeFont(l.fontFamily || 'Inter')
        const fontWeight = l.fontWeight || 400
        const fontStyle = fontWeight >= 700 ? 'bold' : fontWeight >= 500 ? String(fontWeight) : 'normal'
        const lineHeightVal = l.lineHeight || 1.2
        const baseFontSize = l.fontSize || 16

        const maxFs = Math.round(baseFontSize * 1.5)
        const minFs = Math.max(8, Math.round(baseFontSize * 0.3))
        const fontSize = fitTextToBox(
          text, l.width, l.height,
          fontFamily, fontStyle, lineHeightVal,
          maxFs, minFs,
        )

        const group = new KonvaLib.Group({
          x: l.x, y: l.y,
          clipX: 0, clipY: 0, clipWidth: l.width, clipHeight: l.height,
          rotation: l.rotation || 0,
        })

        if (l.fillColor) {
          group.add(new KonvaLib.Rect({
            width: l.width, height: l.height,
            fill: l.fillColor,
            cornerRadius: l.borderRadius || 0,
          }))
        }

        group.add(new KonvaLib.Text({
          width: l.width, height: l.height,
          text, fontSize, fontFamily, fontStyle,
          fill: l.textColor || '#000000',
          opacity: l.opacity,
          align: l.textAlign || 'left',
          verticalAlign: 'top',
          lineHeight: lineHeightVal,
          letterSpacing: l.letterSpacing || 0,
          wrap: 'char',
        }))

        konvaLayer.add(group)
      }
    }

    konvaLayer.draw()
    const dataUrl = stage.toDataURL({ pixelRatio: 1 })
    stage.destroy()
    return dataUrl

  } finally {
    container.remove()
  }
}
