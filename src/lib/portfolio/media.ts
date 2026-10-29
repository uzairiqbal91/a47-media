import 'server-only'
/**
 * ENG-1783 — turn a staff upload into what the showcase plays. A video becomes three files: the
 * piece with sound (H.264/AAC, at most 1920 px a side), a short silent loop for the wall (at most
 * 960 px, 20 s) and a poster still. A picture becomes a WebP (at most 2400 px) and a JPEG poster.
 * Originals can be a few hundred MB straight off an editor, so this is what keeps the page light.
 */
import { execFile } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdtemp, open, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import { sniffVideo } from '@/lib/agent/chat-attachments'
import { extractClipFrame, ffmpegBinaryPath, hdrSource, probeMedia, toneMapSteps, withToneMapFallback, type HdrSource } from '@/lib/clip-reel/compose-seventy-thirty'
import { PORTFOLIO_BUCKET } from './pieces'

const execFileAsync = promisify(execFile)
const MB = 1024 * 1024

export const PORTFOLIO_UPLOAD_MAX_BYTES = { video: 200 * MB, image: 30 * MB } as const
export const PORTFOLIO_VIDEO_MAX_SECONDS = 5 * 60
const LOOP_SECONDS = 20
// Download + two encodes stay inside the finalize route's 800 s.
const ENCODE_TIMEOUT_MS = 5 * 60 * 1000
const DOWNLOAD_TIMEOUT_MS = 2 * 60 * 1000

const VIDEO_TYPES: Record<string, string> = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' }
const IMAGE_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

/** A refusal the staff member can act on, with the status the route answers. */
export class PieceRefused extends Error {
  constructor(message: string, readonly status = 400) {
    super(message)
  }
}

export function portfolioUploadType(contentType: unknown): { kind: 'video' | 'image'; ext: string } | null {
  if (typeof contentType !== 'string') return null
  if (VIDEO_TYPES[contentType]) return { kind: 'video', ext: VIDEO_TYPES[contentType] }
  if (IMAGE_TYPES[contentType]) return { kind: 'image', ext: IMAGE_TYPES[contentType] }
  return null
}

const INCOMING = /^incoming\/([0-9a-f-]{36})\/([0-9a-f-]{36})\.(mp4|mov|webm|jpg|png|webp)$/

export function incomingPiecePath(userId: string, id: string, ext: string): string {
  return `incoming/${userId}/${id}.${ext}`
}

/** The upload's id and kind, only when the path is one this person was given. */
export function parseIncomingPiecePath(path: unknown, userId: string): { path: string; id: string; kind: 'video' | 'image' } | null {
  if (typeof path !== 'string') return null
  const match = INCOMING.exec(path)
  if (!match || match[1] !== userId) return null
  return { path, id: match[2], kind: ['mp4', 'mov', 'webm'].includes(match[3]) ? 'video' : 'image' }
}

export function piecePaths(id: string, kind: 'video' | 'image') {
  const base = `pieces/${id}`
  return kind === 'video'
    ? { media: `${base}/full.mp4`, loop: `${base}/loop.mp4`, poster: `${base}/poster.jpg` }
    : { media: `${base}/full.webp`, loop: null, poster: `${base}/poster.jpg` }
}

export interface ProcessedPiece {
  kind: 'video' | 'image'
  mediaPath: string
  loopPath: string | null
  posterPath: string
  width: number
  height: number
  durationSeconds: number | null
}

type Service = SupabaseClient

async function upload(client: Service, path: string, bytes: Buffer, contentType: string): Promise<void> {
  const { error } = await client.storage
    .from(PORTFOLIO_BUCKET)
    .upload(path, bytes, { contentType, upsert: true, cacheControl: '31536000' })
  if (error) throw new Error(`portfolio file ${path} could not be saved: ${error.message}`)
}

async function download(client: Service, incomingPath: string, dest: string, maxBytes: number): Promise<void> {
  const { data: signed, error } = await client.storage.from(PORTFOLIO_BUCKET).createSignedUrl(incomingPath, 600)
  if (!signed?.signedUrl) {
    if (!error || /not.?found/i.test(error.message)) throw new PieceRefused('That upload didn’t finish. Add the file again.')
    throw new Error(`could not open the upload: ${error.message}`)
  }
  const res = await fetch(signed.signedUrl, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
  if (!res.ok || !res.body) throw new Error(`the upload could not be read back (${res.status})`)
  const declared = Number(res.headers.get('content-length') ?? '0')
  if (declared > maxBytes) {
    void res.body.cancel().catch(() => undefined)
    throw new PieceRefused(`That file is ${Math.ceil(declared / MB)} MB. The limit is ${maxBytes / MB} MB.`, 413)
  }
  await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), createWriteStream(dest))
}

async function readHead(path: string): Promise<Buffer> {
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(64 * 1024)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

/** Long side at most `max` px, never enlarged, even sides; HDR tone-mapped to ordinary video. */
export function longSideFilter(max: number, hdr: HdrSource | null): string {
  const scale = `scale='if(gte(iw,ih),min(${max},iw),-2)':'if(gte(iw,ih),-2,min(${max},ih))',scale=trunc(iw/2)*2:trunc(ih/2)*2`
  return [scale, ...toneMapSteps(hdr)].join(',')
}

/** Convert the video at `source` (in `workDir`) into the piece's three files under `pieces/{id}/`. */
export async function processVideo(client: Service, id: string, workDir: string, source: string): Promise<ProcessedPiece> {
  const container = sniffVideo(await readHead(source))
  if (!container) throw new PieceRefused('That isn’t a video the showcase can read. Use MP4, MOV or WebM.')
  const probed = await probeMedia(source)
  if (!probed.videoCodec) throw new PieceRefused('That file has no video in it. Use MP4, MOV or WebM.')
  if (probed.durationSeconds !== null && probed.durationSeconds > PORTFOLIO_VIDEO_MAX_SECONDS + 0.5) {
    throw new PieceRefused(`That video is ${Math.round(probed.durationSeconds / 60)} minutes long. The showcase takes up to ${PORTFOLIO_VIDEO_MAX_SECONDS / 60} minutes.`)
  }
  const binary = ffmpegBinaryPath()
  if (!binary) throw new Error('ffmpeg binary is unavailable')
  const hdr = hdrSource(probed)
  const full = join(workDir, 'full.mp4')
  const loop = join(workDir, 'loop.mp4')
  const ffmpeg = (output: string[]) =>
    execFileAsync(binary, ['-hide_banner', '-nostdin', '-y', '-protocol_whitelist', 'file', '-i', source, ...output], {
      timeout: ENCODE_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
    })
  await withToneMapFallback(
    hdr,
    (toneMap) =>
      ffmpeg([
        // `V`, not `v`: a cover picture is never the video the probe read.
        '-map', '0:V:0', '-map', '0:a:0?',
        '-vf', longSideFilter(1920, toneMap),
        // Capped, so a dense 4K original never comes out bigger than the bucket takes.
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-maxrate', '8M', '-bufsize', '16M', '-pix_fmt', 'yuv420p', '-profile:v', 'high',
        '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', full,
      ]),
    'portfolio',
  )
  await withToneMapFallback(
    hdr,
    (toneMap) =>
      ffmpeg([
        '-map', '0:V:0', '-an', '-t', String(LOOP_SECONDS),
        '-vf', `${longSideFilter(960, toneMap)},fps=24`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', loop,
      ]),
    'portfolio-loop',
  )
  // The original is no longer needed; free its space before the next files are written.
  await rm(source, { force: true })
  const converted = await probeMedia(full)
  if (!converted.videoCodec || !converted.width || !converted.height || !converted.durationSeconds) {
    throw new Error('the converted video could not be read back')
  }
  const frame = await extractClipFrame(full, join(workDir, 'poster.jpg'), Math.min(2, converted.durationSeconds / 2))
  if (!frame) throw new Error('the video’s poster could not be taken')

  const paths = piecePaths(id, 'video')
  await upload(client, paths.media, await readFile(full), 'video/mp4')
  await upload(client, paths.loop!, await readFile(loop), 'video/mp4')
  await upload(client, paths.poster, await sharp(frame).resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82, mozjpeg: true }).toBuffer(), 'image/jpeg')
  return {
    kind: 'video',
    mediaPath: paths.media,
    loopPath: paths.loop,
    posterPath: paths.poster,
    width: converted.width,
    height: converted.height,
    durationSeconds: Math.round(converted.durationSeconds * 100) / 100,
  }
}

async function processImage(client: Service, id: string, source: string): Promise<ProcessedPiece> {
  let full: { data: Buffer; info: sharp.OutputInfo }
  try {
    full = await sharp(await readFile(source))
      .rotate()
      .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 86 })
      .toBuffer({ resolveWithObject: true })
  } catch {
    throw new PieceRefused('That isn’t a picture the showcase can read. Use JPEG, PNG or WebP.')
  }
  const poster = await sharp(full.data).resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82, mozjpeg: true }).toBuffer()
  const paths = piecePaths(id, 'image')
  await upload(client, paths.media, full.data, 'image/webp')
  await upload(client, paths.poster, poster, 'image/jpeg')
  return { kind: 'image', mediaPath: paths.media, loopPath: null, posterPath: paths.poster, width: full.info.width, height: full.info.height, durationSeconds: null }
}

/**
 * Convert the upload at `incomingPath` and save the piece's files under `pieces/{id}/`. Saving is
 * an overwrite, so running this twice for one upload ends in the same files.
 */
export async function processIncomingPiece(
  client: Service,
  args: { id: string; incomingPath: string; kind: 'video' | 'image' },
): Promise<ProcessedPiece> {
  const workDir = await mkdtemp(join(tmpdir(), `portfolio-${args.id.slice(0, 8)}-`))
  try {
    const source = join(workDir, 'source.bin')
    await download(client, args.incomingPath, source, PORTFOLIO_UPLOAD_MAX_BYTES[args.kind])
    return args.kind === 'video' ? await processVideo(client, args.id, workDir, source) : await processImage(client, args.id, source)
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

export async function removeIncomingPiece(client: Service, incomingPath: string): Promise<void> {
  const { error } = await client.storage.from(PORTFOLIO_BUCKET).remove([incomingPath])
  if (error) console.warn('[portfolio] incoming upload not removed:', error.message)
}
