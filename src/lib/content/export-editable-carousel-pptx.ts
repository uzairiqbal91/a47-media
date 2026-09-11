import PptxGenJS from 'pptxgenjs'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { EditableCarouselDocument, EditableCarouselElement } from './editable-carousel-manifest'
import { parseEditableCarouselDocument } from './editable-carousel-manifest'
import { fitEditableTextSize } from './build-editable-carousel-document'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'

const PAGE_WIDTH_IN = 8
const PAGE_HEIGHT_IN = 10

export type EditableCarouselAssetResolver = (src: string) => Promise<string>

const SUPPORTED_IMAGE_MIME = /^image\/(png|jpe?g|webp|gif|svg\+xml)$/i
const UNSAFE_SVG_CONTENT = /<!doctype|<!entity|<image\b|(?:xlink:)?href\s*=|url\s*\(/i

export class CarouselAssetResolutionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable = false,
    options?: { cause?: unknown },
  ) {
    super(message, options)
    this.name = 'CarouselAssetResolutionError'
  }
}

export class CarouselAssetValidationError extends Error {
  constructor(
    public readonly sourceIndex: number,
    public readonly src: string,
    public readonly attempts: number,
    public readonly retryable: boolean,
    options: { cause: unknown },
  ) {
    super('Carousel export asset validation failed', options)
    this.name = 'CarouselAssetValidationError'
  }
}

export function isRetryableCarouselAssetError(error: unknown): boolean {
  if (error instanceof CarouselAssetValidationError) return error.retryable
  if (error instanceof CarouselAssetResolutionError) return error.retryable
  return false
}

async function normalizeRasterImage(mime: string, base64: string): Promise<string> {
  if (!SUPPORTED_IMAGE_MIME.test(mime)) {
    throw new CarouselAssetResolutionError(
      'unsupported_image_format',
      'Carousel export asset uses an unsupported image format',
    )
  }
  try {
    const source = Buffer.from(base64, 'base64')
    if (/^image\/svg\+xml$/i.test(mime) && UNSAFE_SVG_CONTENT.test(source.toString('utf8'))) {
      throw new Error('unsafe SVG')
    }
    const png = await sharp(source, { failOn: 'error', density: 144, animated: false }).png().toBuffer()
    return `data:image/png;base64,${png.toString('base64')}`
  } catch {
    throw new CarouselAssetResolutionError(
      'invalid_image_data',
      'Carousel export asset is not a valid image',
    )
  }
}

type DownloadedCarouselAsset = { base64: string; mime: string }

export function createSafeCarouselAssetResolver(options: {
  maxTotalBytes?: number
  resolvePrivateAsset?: (src: string) => Promise<DownloadedCarouselAsset | null>
} = {}): EditableCarouselAssetResolver {
  const maxTotalBytes = options.maxTotalBytes ?? 30 * 1024 * 1024
  let totalBytes = 0
  return async (src) => {
    if (src.startsWith('data:image/')) {
      const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(src)
      if (!match) {
        throw new CarouselAssetResolutionError(
          'malformed_data_image',
          'Carousel export asset data is malformed',
        )
      }
      totalBytes += Buffer.byteLength(match[2], 'base64')
      if (totalBytes > maxTotalBytes) {
        throw new CarouselAssetResolutionError(
          'asset_size_limit_exceeded',
          'Carousel export assets exceed the size limit',
        )
      }
      return normalizeRasterImage(match[1], match[2])
    }
    const downloaded = await options.resolvePrivateAsset?.(src) ?? await downloadImageAsBase64(src)
    if (!downloaded || !SUPPORTED_IMAGE_MIME.test(downloaded.mime)) {
      throw new CarouselAssetResolutionError(
        !downloaded ? 'external_asset_fetch_failed' : 'unsupported_image_format',
        'Carousel export asset could not be fetched safely',
        !downloaded,
      )
    }
    totalBytes += Buffer.byteLength(downloaded.base64, 'base64')
    if (totalBytes > maxTotalBytes) {
      throw new CarouselAssetResolutionError(
        'asset_size_limit_exceeded',
        'Carousel export assets exceed the size limit',
      )
    }
    return normalizeRasterImage(downloaded.mime, downloaded.base64)
  }
}

function validWorkspaceStoragePath(path: string, workspaceId: string): boolean {
  if (!path.startsWith(`${workspaceId}/`) || path.includes('\\') || path.includes('\0')) return false
  return path.split('/').every((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
}

/**
 * Resolve only workspace-owned files from the private brand-kit bucket. The browser never receives
 * a service credential, storage path, or refreshed signed URL.
 */
export function createWorkspaceCarouselAssetResolver(options: {
  serviceClient: SupabaseClient
  workspaceId: string
  supabaseUrl?: string
  maxTotalBytes?: number
}): EditableCarouselAssetResolver {
  const configuredOrigin = (() => {
    try { return options.supabaseUrl ? new URL(options.supabaseUrl).origin : null } catch { return null }
  })()

  const privateStoragePath = (src: string): { recognized: boolean; path: string | null } => {
    if (src.startsWith('a47-brand-asset:')) {
      try {
        const path = decodeURIComponent(src.slice('a47-brand-asset:'.length))
        return { recognized: true, path: validWorkspaceStoragePath(path, options.workspaceId) ? path : null }
      } catch {
        return { recognized: true, path: null }
      }
    }
    if (!configuredOrigin) return { recognized: false, path: null }
    try {
      const url = new URL(src)
      if (url.origin !== configuredOrigin) return { recognized: false, path: null }
      const prefix = `/storage/v1/object/sign/${BRAND_KIT_BUCKET}/`
      if (!url.pathname.startsWith('/storage/v1/object/sign/')) return { recognized: false, path: null }
      if (!url.pathname.startsWith(prefix)) return { recognized: true, path: null }
      const path = decodeURIComponent(url.pathname.slice(prefix.length))
      return { recognized: true, path: validWorkspaceStoragePath(path, options.workspaceId) ? path : null }
    } catch {
      return { recognized: false, path: null }
    }
  }

  return createSafeCarouselAssetResolver({
    maxTotalBytes: options.maxTotalBytes,
    resolvePrivateAsset: async (src) => {
      const resolved = privateStoragePath(src)
      if (!resolved.recognized) return null
      if (!resolved.path) {
        throw new CarouselAssetResolutionError(
          'private_asset_forbidden',
          'Carousel export private asset is not available',
        )
      }
      const path = resolved.path
      const { data, error } = await options.serviceClient.storage.from(BRAND_KIT_BUCKET).download(path)
      if (error || !data) {
        throw new CarouselAssetResolutionError(
          'private_asset_download_failed',
          'Carousel export private asset is not available',
          true,
          { cause: error },
        )
      }
      const bytes = Buffer.from(await data.arrayBuffer())
      return { base64: bytes.toString('base64'), mime: data.type || 'application/octet-stream' }
    },
  })
}

export async function validateEditableCarouselAssets(
  document: EditableCarouselDocument,
  resolveAsset: EditableCarouselAssetResolver,
  options: { concurrency?: number; retries?: number; retryDelayMs?: number } = {},
): Promise<void> {
  const sources = new Set<string>()
  for (const slide of document.slides) {
    for (const element of slide.elements) {
      if (element.type === 'image') sources.add(element.src)
    }
  }
  const sourceList = [...sources]
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 4, sourceList.length || 1))
  const retries = Math.max(0, options.retries ?? 2)
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 150)
  let nextIndex = 0
  const worker = async () => {
    while (nextIndex < sourceList.length) {
      const sourceIndex = nextIndex
      nextIndex += 1
      const src = sourceList[sourceIndex]
      for (let attempt = 0; attempt <= retries; attempt += 1) {
        try {
          await resolveAsset(src)
          break
        } catch (error) {
          if (attempt >= retries || !isRetryableCarouselAssetError(error)) {
            throw new CarouselAssetValidationError(
              sourceIndex,
              src,
              attempt + 1,
              isRetryableCarouselAssetError(error),
              { cause: error },
            )
          }
          if (retryDelayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, retryDelayMs * (attempt + 1)))
          }
        }
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()))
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

/** PptxGenJS `rectRadius` is inches; adj is written only when it is truthy. */
function cornerRadiusInches(
  borderRadiusPx: number,
  box: { w: number; h: number },
  canvasWidthPx: number,
): number {
  if (!(borderRadiusPx > 0) || canvasWidthPx <= 0) return 0
  const requested = borderRadiusPx * (PAGE_WIDTH_IN / canvasWidthPx)
  return Math.min(requested, Math.min(box.w, box.h) / 2)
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

/**
 * PowerPoint and Canva resolve `fontFace` against THEIR font list, not ours. A face we measured at
 * export time can be substituted on import for a wider one, and `fit: 'shrink'` is a viewer
 * behaviour we cannot rely on across both apps. Re-measure every text element against the widest
 * plausible substitute so the size written into the file already fits its box (ENG-416).
 */
const SUBSTITUTE_WIDTH_MARGIN = 1.08

function substitutionSafeFontSize(
  element: Extract<EditableCarouselElement, { type: 'text' }>,
  canvas: { width: number; height: number },
): number {
  const fitted = fitEditableTextSize({
    text: element.text,
    fontFamily: element.fontFamily,
    fontWeight: element.fontWeight,
    requestedSizePx: element.fontSizePx,
    lineHeight: element.lineHeight,
    maxLines: element.maxLines,
    box: element.box,
    canvas,
  })
  return Math.max(1, Math.min(element.fontSizePx, fitted / SUBSTITUTE_WIDTH_MARGIN))
}

function textRuns(element: Extract<EditableCarouselElement, { type: 'text' }>, fontSizePt: number) {
  const spans = element.spans.length > 0 ? element.spans : [{ text: element.text }]
  const transparency = element.visibility === 'hidden' ? 100 : 0
  return spans.map((span) => ({
    text: span.text,
    options: {
      color: color(span.color ?? element.color),
      transparency,
      bold: (span.fontWeight ?? element.fontWeight) >= 600,
      fontFace: element.fontFamily,
      charSpacing: element.letterSpacingEm ? element.letterSpacingEm * fontSizePt : undefined,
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
          transparency: element.visibility === 'hidden' ? 100 : 0,
          sizing: element.fit === 'cover' ? { type: 'cover', w: box.w, h: box.h } : undefined,
          objectName: element.name,
          altText: element.alt,
        })
      } else if (element.type === 'rectangle') {
        const radius = cornerRadiusInches(element.borderRadiusPx, box, manifest.canvas.width)
        slide.addShape(radius > 0 ? pptx.ShapeType.roundRect : pptx.ShapeType.rect, {
          ...box,
          objectName: element.name,
          ...(radius > 0 ? { rectRadius: radius } : {}),
          fill: element.fill
            ? { color: color(element.fill) }
            : { color: 'FFFFFF', transparency: 100 },
          line: element.strokeColor && (element.strokeWidthPx ?? 0) > 0
            ? { color: color(element.strokeColor), width: element.strokeWidthPx! * pxToPt }
            : { color: color(element.fill ?? '#ffffff'), transparency: 100 },
        })
      } else if (element.type === 'gradient') {
        slide.addShape(pptx.ShapeType.rect, {
          ...box,
          objectName: `${element.name} (decorative overlay)`,
          fill: { color: color(element.to), transparency: 20 },
          line: { color: color(element.to), transparency: 100 },
        })
      } else {
        const fontSizePt = substitutionSafeFontSize(element, manifest.canvas) * pxToPt
        if (element.background) {
          const radius = cornerRadiusInches(element.borderRadiusPx, box, manifest.canvas.width)
          slide.addShape(radius > 0 ? pptx.ShapeType.roundRect : pptx.ShapeType.rect, {
            ...box,
            objectName: `${element.name} shape`,
            ...(radius > 0 ? { rectRadius: radius } : {}),
            fill: { color: color(element.background) },
            line: { color: color(element.background), transparency: 100 },
          })
        }
        slide.addText(textRuns(element, fontSizePt), {
          ...box,
          objectName: element.name,
          fontFace: element.fontFamily,
          fontSize: fontSizePt,
          charSpacing: element.letterSpacingEm ? element.letterSpacingEm * fontSizePt : undefined,
          bold: element.fontWeight >= 600,
          color: color(element.color),
          transparency: element.visibility === 'hidden' ? 100 : 0,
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
