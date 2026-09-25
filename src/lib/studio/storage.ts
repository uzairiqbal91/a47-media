/**
 * Studio files (ENG-721): the private `studio` bucket, thumbnails, and signed links.
 *
 * Higgsfield keeps an output for ~7 days, so a job is `ready` only once its file is here. The
 * download reuses the bounded, SSRF-checked fetch the clip reel uses rather than a fresh
 * `arrayBuffer()` — the output host is whatever CDN Higgsfield hands us, so the URL is checked
 * against private ranges and then allowlisted to its own host for that one download.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { assertUrlSafeToFetch } from '@/lib/net/safe-fetch'

/**
 * Bounded download of an output Higgsfield finished. The clip-reel helper only accepts `video/*`,
 * and half of what Studio saves is a picture, so this enforces the byte cap on the header AND on
 * the running count (a chunked response carries no Content-Length).
 */
async function fetchBounded(url: string, maxBytes: number, timeoutMs: number): Promise<{ bytes: Buffer; contentType: string }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow' })
    if (!res.ok) throw new Error(`the file host answered ${res.status}`)
    const declared = Number(res.headers.get('content-length') ?? '0')
    if (declared > maxBytes) throw new Error(`the file is ${Math.round(declared / 1048576)} MB, over the ${Math.round(maxBytes / 1048576)} MB limit`)
    if (!res.body) throw new Error('the file host sent no body')
    const chunks: Uint8Array[] = []
    let received = 0
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      received += value.byteLength
      if (received > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new Error(`the file is over the ${Math.round(maxBytes / 1048576)} MB limit`)
      }
      chunks.push(value)
    }
    return { bytes: Buffer.concat(chunks), contentType: res.headers.get('content-type') ?? '' }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw new Error('Could not fetch the finished file: the download timed out')
    throw new Error(`Could not fetch the finished file: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    clearTimeout(timer)
  }
}
import { extractClipFrame, probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import type { StudioKind } from './types'

export const STUDIO_BUCKET = 'studio'
/** Signed links last a week; the gallery re-signs on every load anyway. */
export const SIGNED_URL_SECONDS = 7 * 24 * 60 * 60
const MAX_OUTPUT_BYTES = 200 * 1024 * 1024
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024
const THUMBNAIL_EDGE = 640

type Service = SupabaseClient<Database>

export interface SavedFile {
  storagePath: string
  thumbnailPath: string | null
  mimeType: string
  width: number | null
  height: number | null
  durationSeconds: number | null
  bytes: number
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
}
const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
}

export const ALLOWED_UPLOAD_MIME = new Set(['image/jpeg', 'image/png', 'image/webp'])

function guessMime(url: string, headerType: string, kind: StudioKind): string {
  const clean = headerType.split(';')[0].trim().toLowerCase()
  if (clean && clean !== 'application/octet-stream' && clean !== 'binary/octet-stream') return clean
  const ext = url.split('?')[0].split('.').pop()?.toLowerCase() ?? ''
  if (kind === 'video') return ext === 'mov' ? 'video/quicktime' : ext === 'webm' ? 'video/webm' : 'video/mp4'
  return IMAGE_MIME_BY_EXT[ext] ?? 'image/png'
}

/** Paths are fixed per job and output index, so a retried copy must overwrite what a failed one left. */
async function uploadBytes(client: Service, path: string, bytes: Buffer, contentType: string): Promise<void> {
  const { error } = await client.storage.from(STUDIO_BUCKET).upload(path, bytes, { contentType, upsert: true })
  if (error) throw new Error(`Could not store ${path}: ${error.message}`)
}

async function imageThumbnail(bytes: Buffer): Promise<Buffer> {
  return sharp(bytes)
    .rotate()
    .resize({ width: THUMBNAIL_EDGE, height: THUMBNAIL_EDGE, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer()
}

/** Copy one Higgsfield output into the bucket, with a thumbnail and measured facts. */
export async function saveRemoteOutput(
  client: Service,
  args: { url: string; jobId: string; userId: string; kind: StudioKind; index: number },
): Promise<SavedFile> {
  await assertUrlSafeToFetch(args.url)
  const workDir = await mkdtemp(join(tmpdir(), `studio-${args.jobId.slice(0, 8)}-`))
  try {
    const dest = join(workDir, 'output.bin')
    const downloaded = await fetchBounded(args.url, MAX_OUTPUT_BYTES, 180_000)
    await writeFile(dest, downloaded.bytes)

    const bytes = downloaded.bytes
    const mimeType = guessMime(args.url, downloaded.contentType, args.kind)
    const ext = EXT_BY_MIME[mimeType] ?? (args.kind === 'video' ? 'mp4' : 'png')
    const base = `generated/${args.userId}/${args.jobId}/${args.index}`
    const storagePath = `${base}.${ext}`
    await uploadBytes(client, storagePath, bytes, mimeType)

    let thumbnailPath: string | null = null
    let width: number | null = null
    let height: number | null = null
    let durationSeconds: number | null = null

    if (args.kind === 'image') {
      try {
        const meta = await sharp(bytes).metadata()
        width = meta.width ?? null
        height = meta.height ?? null
        const thumb = await imageThumbnail(bytes)
        thumbnailPath = `${base}.thumb.webp`
        await uploadBytes(client, thumbnailPath, thumb, 'image/webp')
      } catch (err) {
        console.warn('[studio] image thumbnail skipped:', err instanceof Error ? err.message : err)
      }
    } else {
      try {
        const probed = await probeMedia(dest)
        width = probed.width
        height = probed.height
        durationSeconds = probed.durationSeconds
      } catch (err) {
        console.warn('[studio] video probe skipped:', err instanceof Error ? err.message : err)
      }
      try {
        const frame = await extractClipFrame(dest, join(workDir, 'frame.png'))
        if (frame) {
          const thumb = await imageThumbnail(frame)
          thumbnailPath = `${base}.thumb.webp`
          await uploadBytes(client, thumbnailPath, thumb, 'image/webp')
        }
      } catch (err) {
        console.warn('[studio] video thumbnail skipped:', err instanceof Error ? err.message : err)
      }
    }

    return { storagePath, thumbnailPath, mimeType, width, height, durationSeconds, bytes: bytes.byteLength }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** A reference picture someone uploaded from the composer. Validated by sniffing the bytes, not the name. */
export async function saveUploadedReference(
  client: Service,
  args: { userId: string; bytes: Buffer },
): Promise<SavedFile> {
  if (args.bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error('That picture is over 25 MB. Please use a smaller file.')
  }
  const meta = await sharp(args.bytes).metadata()
  const mimeType = meta.format === 'jpeg' ? 'image/jpeg' : meta.format === 'png' ? 'image/png' : meta.format === 'webp' ? 'image/webp' : null
  if (!mimeType) throw new Error('Please upload a JPEG, PNG or WebP picture.')
  const id = crypto.randomUUID()
  const base = `uploads/${args.userId}/${id}`
  const storagePath = `${base}.${EXT_BY_MIME[mimeType]}`
  await uploadBytes(client, storagePath, args.bytes, mimeType)
  let thumbnailPath: string | null = null
  try {
    const thumb = await imageThumbnail(args.bytes)
    thumbnailPath = `${base}.thumb.webp`
    await uploadBytes(client, thumbnailPath, thumb, 'image/webp')
  } catch {
    thumbnailPath = null
  }
  return {
    storagePath,
    thumbnailPath,
    mimeType,
    width: meta.width ?? null,
    height: meta.height ?? null,
    durationSeconds: null,
    bytes: args.bytes.byteLength,
  }
}

export async function readStoredBytes(client: Service, storagePath: string): Promise<Buffer> {
  const { data, error } = await client.storage.from(STUDIO_BUCKET).download(storagePath)
  if (error || !data) throw new Error(`Could not read ${storagePath}: ${error?.message ?? 'no data'}`)
  return Buffer.from(await data.arrayBuffer())
}

/** Sign many paths in one round trip; a path that fails to sign maps to null. */
export async function signPaths(client: Service, paths: string[], ttlSeconds = SIGNED_URL_SECONDS): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>()
  const unique = [...new Set(paths.filter(Boolean))]
  if (unique.length === 0) return out
  const { data, error } = await client.storage.from(STUDIO_BUCKET).createSignedUrls(unique, ttlSeconds)
  if (error || !data) {
    for (const p of unique) out.set(p, null)
    return out
  }
  for (const row of data) out.set(row.path ?? '', row.signedUrl ?? null)
  return out
}
