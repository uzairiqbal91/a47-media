/**
 * Server-side template composition using sharp.
 * Renders a complete Figma template slide (background + image + decoratives + text)
 * and returns a PNG buffer. Runs in Node.js (API routes) — no browser needed.
 *
 * This replaces the client-side Konva approach which had timing/loading issues.
 */

import sharp from 'sharp'
import { isAllowedImageHost } from '@/lib/ai/ai-image-models'
import type { Layer } from './types'

export interface ComposeServerOptions {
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

/** Download an image URL and return its buffer, or null on failure.
 *  SSRF guard: only allows Supabase storage and Seedream CDN hostnames. */
async function fetchImage(url: string): Promise<Buffer | null> {
  if (!url) return null
  // Data URLs are always safe (client-composed images)
  if (url.startsWith('data:')) return null
  // SSRF guard: reject URLs not on the allowlist
  if (!isAllowedImageHost(url)) {
    console.warn(`[compose-server] SSRF blocked: ${new URL(url).hostname} not in allowlist`)
    return null
  }
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(15_000),
      headers: { 'User-Agent': 'A47-Composer/1.0' },
    })
    if (!response.ok) return null
    // Content-Length guard: reject responses > 50MB
    const contentLength = response.headers.get('content-length')
    if (contentLength && parseInt(contentLength) > 50 * 1024 * 1024) {
      console.warn(`[compose-server] Image too large: ${contentLength} bytes`)
      return null
    }
    const arrayBuf = await response.arrayBuffer()
    return Buffer.from(arrayBuf)
  } catch {
    return null
  }
}

/** Parse hex color to RGBA channels */
function parseColor(color: string): { r: number; g: number; b: number; alpha: number } {
  if (!color) return { r: 0, g: 0, b: 0, alpha: 1 }

  // Handle rgba()
  const rgbaMatch = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/)
  if (rgbaMatch) {
    return {
      r: parseInt(rgbaMatch[1]),
      g: parseInt(rgbaMatch[2]),
      b: parseInt(rgbaMatch[3]),
      alpha: rgbaMatch[4] ? parseFloat(rgbaMatch[4]) : 1,
    }
  }

  // Handle hex
  const hex = color.replace('#', '')
  if (hex.length === 6) {
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
      alpha: 1,
    }
  }
  if (hex.length === 8) {
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
      alpha: parseInt(hex.slice(6, 8), 16) / 255,
    }
  }

  return { r: 0, g: 0, b: 0, alpha: 1 }
}

/** Sanitize font family name for safe SVG embedding */
function sanitizeFontFamily(name: string): string {
  // Strip anything that isn't alphanumeric, space, or hyphen
  return name.replace(/[^a-zA-Z0-9\s\-]/g, '').trim() || 'Arial'
}

/** Escape XML special characters for SVG */
function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** Simple word-wrap for SVG text (rough approximation) */
function wrapText(text: string, maxWidth: number, fontSize: number, fontFamily: string): string[] {
  const avgCharWidth = fontSize * 0.55 // rough approximation
  const charsPerLine = Math.max(1, Math.floor(maxWidth / avgCharWidth))
  const words = text.split(/\s+/)
  const lines: string[] = []
  let currentLine = ''

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word
    if (testLine.length > charsPerLine && currentLine) {
      lines.push(currentLine)
      currentLine = word
    } else {
      currentLine = testLine
    }
  }
  if (currentLine) lines.push(currentLine)

  return lines
}

/**
 * Compose a complete template slide as a PNG buffer using sharp.
 * Handles: solid backgrounds, image layers (cover-crop), decoratives, overlays, shapes, text.
 */
export async function composeSlideServer(options: ComposeServerOptions): Promise<Buffer> {
  const { width, height, layers, values, background } = options

  // Start with background
  const bgColor = background?.color || '#F3F4F6'
  const { r, g, b } = parseColor(bgColor)
  let canvas = sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r, g, b, alpha: 1 },
    },
  }).png()

  // Sort layers by visibility
  const visibleLayers = layers.filter(l => l.visible !== false)

  // Pre-fetch all images in parallel
  const imageMap: Record<string, Buffer | null> = {}
  const fetchPromises: Promise<void>[] = []

  for (const l of visibleLayers) {
    // Decorative/overlay/shape assets
    if (l.assetUrl && !imageMap[l.id]) {
      fetchPromises.push(
        fetchImage(l.assetUrl).then(buf => { imageMap[l.id] = buf })
      )
    }
    // User-fillable image layers
    if (l.type === 'image' && l.requiresInput && values[l.id]) {
      fetchPromises.push(
        fetchImage(values[l.id]).then(buf => { imageMap[`input_${l.id}`] = buf })
      )
    }
  }

  await Promise.allSettled(fetchPromises)

  // Build composite operations
  const composites: sharp.OverlayOptions[] = []

  for (const l of visibleLayers) {
    const x = Math.round(l.x)
    const y = Math.round(l.y)
    const w = Math.round(l.width)
    const h = Math.round(l.height)

    if (w <= 0 || h <= 0) continue

    // Shape layer
    if (l.type === 'shape') {
      const shapeImg = imageMap[l.id]
      if (shapeImg) {
        try {
          const resized = await sharp(shapeImg).resize(w, h, { fit: 'fill' }).png().toBuffer()
          composites.push({ input: resized, left: Math.max(0, x), top: Math.max(0, y) })
        } catch (err) { console.warn(`[compose-server] Shape layer ${l.id} resize failed:`, err) }
      } else if (l.fillColor) {
        const { r: fr, g: fg, b: fb, alpha } = parseColor(l.fillColor)
        const rect = await sharp({
          create: { width: w, height: h, channels: 4, background: { r: fr, g: fg, b: fb, alpha } },
        }).png().toBuffer()
        composites.push({ input: rect, left: Math.max(0, x), top: Math.max(0, y) })
      }
    }

    // Overlay layer
    else if (l.type === 'overlay') {
      const overlayImg = imageMap[l.id]
      if (overlayImg) {
        try {
          const resized = await sharp(overlayImg).resize(w, h, { fit: 'fill' }).png().toBuffer()
          composites.push({ input: resized, left: Math.max(0, x), top: Math.max(0, y) })
        } catch (err) { console.warn(`[compose-server] Overlay layer ${l.id} resize failed:`, err) }
      } else if (l.fillColor) {
        const { r: fr, g: fg, b: fb, alpha } = parseColor(l.fillColor)
        const opacityAlpha = (l.opacity ?? 1) * alpha
        const rect = await sharp({
          create: { width: w, height: h, channels: 4, background: { r: fr, g: fg, b: fb, alpha: opacityAlpha } },
        }).png().toBuffer()
        composites.push({ input: rect, left: Math.max(0, x), top: Math.max(0, y) })
      } else if (l.gradientStops && l.gradientStops.length >= 2) {
        // Render gradient as SVG
        const stops = l.gradientStops.map(s => `<stop offset="${s.position * 100}%" stop-color="${s.color}"/>`).join('')
        const svg = Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
          <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">${stops}</linearGradient></defs>
          <rect width="${w}" height="${h}" fill="url(#g)" opacity="${l.opacity ?? 1}"/>
        </svg>`)
        composites.push({ input: svg, left: Math.max(0, x), top: Math.max(0, y) })
      }
    }

    // Decorative layer (static asset)
    else if (l.type === 'decorative') {
      const img = imageMap[l.id]
      if (img) {
        try {
          const resized = await sharp(img).resize(w, h, { fit: 'fill' }).png().toBuffer()
          composites.push({ input: resized, left: Math.max(0, x), top: Math.max(0, y) })
        } catch (err) { console.warn(`[compose-server] Decorative layer ${l.id} resize failed:`, err) }
      }
    }

    // Image layer (user-fillable)
    else if (l.type === 'image') {
      const inputImg = imageMap[`input_${l.id}`]
      const assetImg = imageMap[l.id]
      const imgBuf = inputImg || assetImg

      if (imgBuf) {
        try {
          if (inputImg) {
            // Cover-crop: scale to cover layer bounds, center overflow
            const metadata = await sharp(imgBuf).metadata()
            const natW = metadata.width || w
            const natH = metadata.height || h
            const coverScale = Math.max(w / natW, h / natH)
            const drawW = Math.round(natW * coverScale)
            const drawH = Math.round(natH * coverScale)

            // Resize to cover dimensions, then extract the centered region
            const resizedBuf = await sharp(imgBuf)
              .resize(drawW, drawH, { fit: 'fill' })
              .extract({
                left: Math.max(0, Math.round((drawW - w) / 2)),
                top: Math.max(0, Math.round((drawH - h) / 2)),
                width: Math.min(w, drawW),
                height: Math.min(h, drawH),
              })
              .png()
              .toBuffer()

            composites.push({ input: resizedBuf, left: Math.max(0, x), top: Math.max(0, y) })
          } else {
            // Asset image
            const resized = await sharp(imgBuf).resize(w, h, { fit: 'fill' }).png().toBuffer()
            composites.push({ input: resized, left: Math.max(0, x), top: Math.max(0, y) })
          }
        } catch (err) {
          console.warn(`[compose-server] Image layer ${l.id} error:`, err)
        }
      }
    }

    // Text layer
    else if (l.type === 'text') {
      const text = (l.requiresInput ? values[l.id] : l.textContent) || ''
      if (!text.trim()) continue

      const fontFamily = sanitizeFontFamily(l.fontFamily?.replace(/([a-z])([A-Z])/g, '$1 $2') || 'Arial')
      const fontWeight = l.fontWeight || 400
      const fontSize = l.fontSize || 16
      const textColor = l.textColor || '#000000'
      const textAlign = l.textAlign || 'left'
      const lineHeight = l.lineHeight || 1.3
      const opacity = l.opacity ?? 1

      // Wrap text
      const lines = wrapText(text, w, fontSize, fontFamily)
      const lineSpacing = fontSize * lineHeight

      // Auto-fit: reduce font size if text overflows
      let fitFontSize = fontSize
      let fitLines = lines
      const maxHeight = h
      while (fitLines.length * fitFontSize * lineHeight > maxHeight && fitFontSize > 8) {
        fitFontSize -= 1
        fitLines = wrapText(text, w, fitFontSize, fontFamily)
      }

      const svgLines = fitLines.map((line, idx) => {
        const yPos = fitFontSize + idx * (fitFontSize * lineHeight)
        let xPos = '0'
        let anchor = 'start'
        if (textAlign === 'center') { xPos = `${w / 2}`; anchor = 'middle' }
        else if (textAlign === 'right') { xPos = `${w}`; anchor = 'end' }
        return `<text x="${xPos}" y="${yPos}" font-family="${escapeXml(fontFamily)}, Arial, sans-serif" font-size="${fitFontSize}" font-weight="${fontWeight}" fill="${textColor}" text-anchor="${anchor}" opacity="${opacity}">${escapeXml(line)}</text>`
      }).join('')

      // Background fill for text layer
      let bgRect = ''
      if (l.fillColor) {
        const br = Math.max(0, parseInt(String(l.borderRadius || 0)) || 0)
        bgRect = `<rect width="${w}" height="${h}" fill="${escapeXml(l.fillColor)}" rx="${br}" ry="${br}"/>`
      }

      const svg = Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">${bgRect}${svgLines}</svg>`)
      composites.push({ input: svg, left: Math.max(0, x), top: Math.max(0, y) })
    }
  }

  // Apply all composites — single pipeline to avoid intermediate buffer allocation
  if (composites.length > 0) {
    return sharp(await canvas.toBuffer()).composite(composites).png().toBuffer()
  }

  return canvas.toBuffer()
}
