import PptxGenJS from 'pptxgenjs'
import sharp from 'sharp'
import type { EditableCarouselDocument, EditableCarouselElement } from './editable-carousel-manifest'
import { parseEditableCarouselDocument } from './editable-carousel-manifest'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'

const PAGE_WIDTH_IN = 8
const PAGE_HEIGHT_IN = 10

export type EditableCarouselAssetResolver = (src: string) => Promise<string>

const SUPPORTED_IMAGE_MIME = /^image\/(png|jpe?g|webp|gif|svg\+xml)$/i
const UNSAFE_SVG_CONTENT = /<!doctype|<!entity|<image\b|(?:xlink:)?href\s*=|url\s*\(/i

async function normalizeRasterImage(mime: string, base64: string): Promise<string> {
  if (!SUPPORTED_IMAGE_MIME.test(mime)) {
    throw new Error('Carousel export asset uses an unsupported image format')
  }
  try {
    const source = Buffer.from(base64, 'base64')
    if (/^image\/svg\+xml$/i.test(mime) && UNSAFE_SVG_CONTENT.test(source.toString('utf8'))) {
      throw new Error('unsafe SVG')
    }
    const png = await sharp(source, { failOn: 'error', density: 144, animated: false }).png().toBuffer()
    return `data:image/png;base64,${png.toString('base64')}`
  } catch {
    throw new Error('Carousel export asset is not a valid image')
  }
}

export function createSafeCarouselAssetResolver(options: { maxTotalBytes?: number } = {}): EditableCarouselAssetResolver {
  const maxTotalBytes = options.maxTotalBytes ?? 30 * 1024 * 1024
  let totalBytes = 0
  return async (src) => {
    if (src.startsWith('data:image/')) {
      const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(src)
      if (!match) throw new Error('Carousel export asset data is malformed')
      totalBytes += Buffer.byteLength(match[2], 'base64')
      if (totalBytes > maxTotalBytes) throw new Error('Carousel export assets exceed the size limit')
      return normalizeRasterImage(match[1], match[2])
    }
    const downloaded = await downloadImageAsBase64(src)
    if (!downloaded || !SUPPORTED_IMAGE_MIME.test(downloaded.mime)) {
      throw new Error('Carousel export asset could not be fetched safely')
    }
    totalBytes += Buffer.byteLength(downloaded.base64, 'base64')
    if (totalBytes > maxTotalBytes) throw new Error('Carousel export assets exceed the size limit')
    return normalizeRasterImage(downloaded.mime, downloaded.base64)
  }
}

export async function validateEditableCarouselAssets(
  document: EditableCarouselDocument,
  resolveAsset: EditableCarouselAssetResolver,
): Promise<void> {
  const sources = new Set<string>()
  for (const slide of document.slides) {
    for (const element of slide.elements) {
      if (element.type === 'image') sources.add(element.src)
    }
  }
  await Promise.all([...sources].map((src) => resolveAsset(src)))
}

function color(value: string): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(value.trim())
  return hex ? hex[1].toUpperCase() : '000000'
}

function position(element: EditableCarouselElement) {
  return {
    x: element.box.x * PAGE_WIDTH_IN,
    y: element.box.y * PAGE_HEIGHT_IN,
    w: element.box.width * PAGE_WIDTH_IN,
    h: element.box.height * PAGE_HEIGHT_IN,
  }
}

async function padContainedImage(data: string, box: { w: number; h: number }): Promise<string> {
  const match = /^data:image\/png;base64,([a-z0-9+/=\s]+)$/i.exec(data)
  if (!match || box.w <= 0 || box.h <= 0) return data

  const aspectRatio = box.w / box.h
  const width = aspectRatio >= 1 ? 1200 : Math.max(1, Math.round(1200 * aspectRatio))
  const height = aspectRatio >= 1 ? Math.max(1, Math.round(1200 / aspectRatio)) : 1200
  const padded = await sharp(Buffer.from(match[1], 'base64'))
    .resize(width, height, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer()
  return `data:image/png;base64,${padded.toString('base64')}`
}

function textRuns(element: Extract<EditableCarouselElement, { type: 'text' }>) {
  const spans = element.spans.length > 0 ? element.spans : [{ text: element.text }]
  return spans.map((span) => ({
    text: span.text,
    options: {
      color: color(span.color ?? element.color),
      bold: (span.fontWeight ?? element.fontWeight) >= 600,
      fontFace: element.fontFamily,
    },
  }))
}

export async function exportEditableCarouselPptx(params: {
  document: EditableCarouselDocument
  resolveAsset: EditableCarouselAssetResolver
}): Promise<Buffer> {
  const document = parseEditableCarouselDocument(params.document)
  const pptx = new PptxGenJS()
  const resolvedAssets = new Map<string, Promise<string>>()
  const resolveOnce = (src: string) => {
    const existing = resolvedAssets.get(src)
    if (existing) return existing
    const pending = params.resolveAsset(src)
    resolvedAssets.set(src, pending)
    return pending
  }
  pptx.author = 'A47 Media'
  pptx.company = 'A47 Media'
  pptx.subject = 'Canva-editable carousel export'
  pptx.title = 'Carousel export'
  pptx.defineLayout({ name: 'A47_CAROUSEL_4X5', width: PAGE_WIDTH_IN, height: PAGE_HEIGHT_IN })
  pptx.layout = 'A47_CAROUSEL_4X5'

  for (const manifest of document.slides) {
    const pxToPt = Math.min(
      (PAGE_WIDTH_IN * 72) / manifest.canvas.width,
      (PAGE_HEIGHT_IN * 72) / manifest.canvas.height,
    )
    const slide = pptx.addSlide()
    slide.background = { color: color(manifest.canvas.background) }
    for (const element of [...manifest.elements].sort((a, b) => a.zIndex - b.zIndex)) {
      const box = position(element)
      if (element.type === 'image') {
        const resolvedData = await resolveOnce(element.src)
        // Canva does not consistently preserve PowerPoint's `contain` crop metadata. Bake the
        // transparent padding into the raster so the imported image remains fully visible.
        const data = element.fit === 'contain'
          ? await padContainedImage(resolvedData, box)
          : resolvedData
        slide.addImage({
          data,
          ...box,
          sizing: element.fit === 'cover' ? { type: 'cover', w: box.w, h: box.h } : undefined,
          objectName: element.name,
          altText: element.alt,
        })
      } else if (element.type === 'rectangle') {
        slide.addShape(element.borderRadiusPx > 0 ? pptx.ShapeType.roundRect : pptx.ShapeType.rect, {
          ...box,
          objectName: element.name,
          fill: { color: color(element.fill) },
          line: { color: color(element.fill), transparency: 100 },
        })
      } else if (element.type === 'gradient') {
        slide.addShape(pptx.ShapeType.rect, {
          ...box,
          objectName: `${element.name} (decorative overlay)`,
          fill: { color: color(element.to), transparency: 20 },
          line: { color: color(element.to), transparency: 100 },
        })
      } else {
        if (element.background) {
          slide.addShape(element.borderRadiusPx > 0 ? pptx.ShapeType.roundRect : pptx.ShapeType.rect, {
            ...box,
            objectName: `${element.name} shape`,
            fill: { color: color(element.background) },
            line: { color: color(element.background), transparency: 100 },
          })
        }
        slide.addText(textRuns(element), {
          ...box,
          objectName: element.name,
          fontFace: element.fontFamily,
          fontSize: element.fontSizePx * pxToPt,
          bold: element.fontWeight >= 600,
          color: color(element.color),
          breakLine: false,
          margin: element.paddingPx * pxToPt,
          align: element.align,
          valign: 'top',
          fit: 'shrink',
          lineSpacingMultiple: element.lineHeight,
          fill: undefined,
          line: { color: 'FFFFFF', transparency: 100 },
        })
      }
    }
  }

  const bytes = await pptx.write({ outputType: 'nodebuffer', compression: true })
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes as Uint8Array)
}
