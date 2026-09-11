import type { SupabaseClient } from '@supabase/supabase-js'
import { sniffRasterImage } from '@/lib/agent/chat-attachments'
import { generatedContentTitle } from '@/lib/content/article-title'

export const MAX_DOWNLOAD_IMAGE_BYTES = 20 * 1024 * 1024
export const MAX_CAROUSEL_DOWNLOAD_SLIDES = 30
export const MAX_CAROUSEL_DOWNLOAD_BYTES = 200 * 1024 * 1024

const GENERATED_IMAGE_BUCKETS = new Set(['A47', 'hero-images', 'infographics'])

export type OutputImageKind = 'hero' | 'infographic' | 'carousel'

export class OutputImageDownloadError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message)
    this.name = 'OutputImageDownloadError'
  }
}

export interface GeneratedStorageReference {
  bucket: 'A47' | 'hero-images' | 'infographics'
  path: string
  position?: number
}

export interface VerifiedRasterAsset extends GeneratedStorageReference {
  bytes: Buffer
  ext: 'png' | 'jpg' | 'webp'
  mime: 'image/png' | 'image/jpeg' | 'image/webp'
  sizeBytes: number
}

export interface OutputImageDownloadRow {
  id: string
  clientWorkspaceId: string | null
  publisherId: string | null
  title: string
  carouselCopy: unknown
  generatedImageUrls: string[]
  infographicImage: unknown
  heroImage: unknown
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function asAlignedUrls(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => (typeof item === 'string' ? item : ''))
}

function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null
  return value ?? null
}

function downloadError(message: string, status: number, code: string): OutputImageDownloadError {
  return new OutputImageDownloadError(message, status, code)
}

export function validateGeneratedStoragePath(value: string): string {
  const path = value.trim()
  if (!path || path.length > 1024 || path !== value || /[\\\0]/.test(path) || /%/i.test(path)) {
    throw downloadError('Generated image storage path is invalid', 422, 'invalid_storage_path')
  }
  const segments = path.split('/')
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw downloadError('Generated image storage path is invalid', 422, 'invalid_storage_path')
  }
  return path
}

export function parseGeneratedStorageUrl(value: string, supabaseUrl: string): GeneratedStorageReference {
  if (/%(?:2e|2f|5c|00|25)/i.test(value)) {
    throw downloadError('Generated image storage path is invalid', 422, 'invalid_storage_path')
  }
  let assetUrl: URL
  let projectUrl: URL
  try {
    assetUrl = new URL(value)
    projectUrl = new URL(supabaseUrl)
  } catch {
    throw downloadError('Generated image storage URL is invalid', 422, 'invalid_storage_url')
  }

  const prefix = '/storage/v1/object/public/'
  if (assetUrl.origin !== projectUrl.origin || !assetUrl.pathname.startsWith(prefix)) {
    throw downloadError('Generated image storage URL is not allowed', 422, 'invalid_storage_url')
  }

  const rawSegments = assetUrl.pathname.slice(prefix.length).split('/')
  if (rawSegments.length < 2 || rawSegments.some((segment) => !segment || /%2f|%5c|%00/i.test(segment))) {
    throw downloadError('Generated image storage path is invalid', 422, 'invalid_storage_path')
  }

  let decoded: string[]
  try {
    decoded = rawSegments.map((segment) => decodeURIComponent(segment))
  } catch {
    throw downloadError('Generated image storage path is invalid', 422, 'invalid_storage_path')
  }
  if (decoded.some((segment) => segment === '.' || segment === '..' || segment.includes('/') || segment.includes('\\'))) {
    throw downloadError('Generated image storage path is invalid', 422, 'invalid_storage_path')
  }

  const [bucket, ...pathSegments] = decoded
  if (!GENERATED_IMAGE_BUCKETS.has(bucket)) {
    throw downloadError('Generated image storage bucket is not allowed', 422, 'invalid_storage_bucket')
  }

  return {
    bucket: bucket as GeneratedStorageReference['bucket'],
    path: validateGeneratedStoragePath(pathSegments.join('/')),
  }
}

export function verifyRasterBytes(bytes: Buffer): Pick<VerifiedRasterAsset, 'bytes' | 'ext' | 'mime' | 'sizeBytes'> {
  if (bytes.length > MAX_DOWNLOAD_IMAGE_BYTES) {
    throw downloadError('The original image is too large to download', 413, 'image_too_large')
  }
  const sniffed = sniffRasterImage(bytes)
  if (!sniffed || sniffed.ext === 'gif') {
    throw downloadError('The stored file is not a supported raster image', 415, 'unsupported_image')
  }
  let mime: VerifiedRasterAsset['mime']
  if (sniffed.ext === 'png') {
    mime = 'image/png'
  } else if (sniffed.ext === 'jpg') {
    mime = 'image/jpeg'
  } else {
    mime = 'image/webp'
  }
  return {
    bytes,
    ext: sniffed.ext,
    mime,
    sizeBytes: bytes.length,
  }
}

function safeStem(value: string, fallback: string): string {
  const stem = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72)
    .replace(/-+$/g, '')
  return stem || fallback
}

export function safeImageFilename(title: string, suffix: string, extension: string): string {
  const titleStem = safeStem(title, 'content')
  const suffixStem = safeStem(suffix, 'image')
  const ext = extension.toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin'
  return `${titleStem}-${suffixStem}.${ext}`
}

export function contentDispositionValue(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '') || 'download'
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

export function legacyCarouselUrls(row: {
  carousel_copy: unknown
  generated_image_urls: unknown
}): string[] {
  const fallbackUrls = asAlignedUrls(row.generated_image_urls)
  const slides = asRecord(row.carousel_copy).slides
  if (!Array.isArray(slides) || slides.length === 0) return fallbackUrls

  return slides.map((slide, index) => {
    const imageUrl = asRecord(asRecord(slide).content).image_url
    return typeof imageUrl === 'string' && imageUrl ? imageUrl : fallbackUrls[index] ?? ''
  })
}

export async function loadOutputImageDownloadRow(
  service: SupabaseClient,
  contentOutputId: string,
): Promise<OutputImageDownloadRow | null> {
  const { data, error } = await service
    .from('content_outputs')
    .select('id, client_workspace_id, content, carousel_copy, generated_image_urls, infographic_image, hero_image, runs!inner ( publisher_id )')
    .eq('id', contentOutputId)
    .single()

  if (error || !data) {
    if (!error || error.code === 'PGRST116') return null
    throw downloadError('Content could not be loaded', 500, 'output_lookup_failed')
  }

  const raw = data as unknown as Record<string, unknown>
  const run = asRecord(one(raw.runs as Record<string, unknown> | Record<string, unknown>[] | null))
  return {
    id: String(raw.id),
    clientWorkspaceId: typeof raw.client_workspace_id === 'string' ? raw.client_workspace_id : null,
    publisherId: typeof run.publisher_id === 'string' ? run.publisher_id : null,
    title: generatedContentTitle(raw.content) ?? `content-${String(raw.id).slice(0, 8)}`,
    carouselCopy: raw.carousel_copy,
    generatedImageUrls: asAlignedUrls(raw.generated_image_urls),
    infographicImage: raw.infographic_image,
    heroImage: raw.hero_image,
  }
}

function referenceFromMetadata(
  value: unknown,
  bucket: GeneratedStorageReference['bucket'],
  supabaseUrl: string,
): GeneratedStorageReference {
  const metadata = asRecord(value)
  if (typeof metadata.storage_path === 'string' && metadata.storage_path) {
    return { bucket, path: validateGeneratedStoragePath(metadata.storage_path) }
  }
  if (typeof metadata.image_url === 'string' && metadata.image_url) {
    const reference = parseGeneratedStorageUrl(metadata.image_url, supabaseUrl)
    if (reference.bucket !== bucket) {
      throw downloadError('Generated image storage bucket does not match its asset type', 422, 'storage_bucket_mismatch')
    }
    return reference
  }
  throw downloadError('The original image is no longer available', 404, 'image_not_found')
}

function isMissingVariantTable(error: unknown): boolean {
  const message = asRecord(error).message
  return typeof message === 'string' && /content_render_variants|schema cache|does not exist/i.test(message)
}

async function selectedOrRequestedCarouselUrls(params: {
  service: SupabaseClient
  output: OutputImageDownloadRow
  variantId?: string
  selectedOnly: boolean
}): Promise<string[]> {
  const { service, output, variantId, selectedOnly } = params
  let query = service
    .from('content_render_variants')
    .select('id, image_urls, render_metadata, status, is_selected')
    .eq('content_output_id', output.id)

  if (output.clientWorkspaceId) query = query.eq('client_workspace_id', output.clientWorkspaceId)
  if (variantId) query = query.eq('id', variantId)
  else query = query.eq('is_selected', true)
  if (selectedOnly && variantId) query = query.eq('is_selected', true)

  const { data, error } = await query.maybeSingle()
  if (error && !isMissingVariantTable(error)) {
    throw downloadError('Carousel output could not be loaded', 500, 'variant_lookup_failed')
  }
  if (variantId && !data) {
    throw downloadError(
      selectedOnly ? 'The selected carousel output is no longer available' : 'Carousel output not found',
      404,
      'variant_not_found',
    )
  }
  if (!data) {
    return legacyCarouselUrls({
      carousel_copy: output.carouselCopy,
      generated_image_urls: output.generatedImageUrls,
    })
  }

  const variant = data as unknown as Record<string, unknown>
  const urls = asAlignedUrls(variant.image_urls)
  const expected = Number(asRecord(variant.render_metadata).expected_count)
  if (Number.isInteger(expected) && expected > urls.length && expected <= MAX_CAROUSEL_DOWNLOAD_SLIDES) {
    return Array.from({ length: expected }, (_, index) => urls[index] ?? '')
  }
  return urls
}

export async function resolveOutputImageReferences(params: {
  service: SupabaseClient
  output: OutputImageDownloadRow
  kind: OutputImageKind
  supabaseUrl: string
  variantId?: string
  selectedOnly?: boolean
  position?: number
}): Promise<GeneratedStorageReference[]> {
  const { output, kind, supabaseUrl } = params
  if (kind === 'hero') {
    return [referenceFromMetadata(output.heroImage, 'hero-images', supabaseUrl)]
  }
  if (kind === 'infographic') {
    return [referenceFromMetadata(output.infographicImage, 'infographics', supabaseUrl)]
  }

  const urls = await selectedOrRequestedCarouselUrls({
    service: params.service,
    output,
    variantId: params.variantId,
    selectedOnly: params.selectedOnly === true,
  })
  if (urls.length === 0) {
    throw downloadError('This carousel has no images to download', 404, 'carousel_images_not_found')
  }
  if (urls.length > MAX_CAROUSEL_DOWNLOAD_SLIDES) {
    throw downloadError('This carousel has too many slides to download', 413, 'too_many_slides')
  }

  if (params.position !== undefined) {
    const index = params.position - 1
    if (!Number.isInteger(params.position) || index < 0 || index >= urls.length) {
      throw downloadError('Carousel slide position is invalid', 400, 'invalid_slide_position')
    }
    const url = urls[index]
    if (!url) {
      throw downloadError(`Slide ${params.position} is not available`, 404, 'carousel_slide_missing')
    }
    const reference = parseGeneratedStorageUrl(url, supabaseUrl)
    if (reference.bucket !== 'A47') {
      throw downloadError(`Slide ${params.position} has an invalid storage location`, 422, 'storage_bucket_mismatch')
    }
    return [{ ...reference, position: params.position }]
  }

  return urls.map((url, index) => {
    const position = index + 1
    if (!url) {
      throw downloadError(`Slide ${position} is not available yet`, 409, 'carousel_slide_missing')
    }
    const reference = parseGeneratedStorageUrl(url, supabaseUrl)
    if (reference.bucket !== 'A47') {
      throw downloadError(`Slide ${position} has an invalid storage location`, 422, 'storage_bucket_mismatch')
    }
    return { ...reference, position }
  })
}

export async function downloadVerifiedImage(
  service: SupabaseClient,
  reference: GeneratedStorageReference,
): Promise<VerifiedRasterAsset> {
  const { data, error } = await service.storage.from(reference.bucket).download(reference.path)
  if (error || !data) {
    const status = Number(asRecord(error).status ?? asRecord(error).statusCode)
    if (status === 404 || /not found/i.test(String(asRecord(error).message ?? ''))) {
      throw downloadError('The original image is no longer available', 404, 'storage_object_not_found')
    }
    throw downloadError('The original image could not be downloaded', 502, 'storage_download_failed')
  }
  const bytes = Buffer.from(await data.arrayBuffer())
  return { ...reference, ...verifyRasterBytes(bytes) }
}

export function isOutputImageDownloadError(error: unknown): error is OutputImageDownloadError {
  return error instanceof OutputImageDownloadError
}
