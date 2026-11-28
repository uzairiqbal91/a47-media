/**
 * Studio files (ENG-721): the private `studio` bucket, thumbnails, and signed links.
 *
 * Higgsfield keeps an output for ~7 days, so a job is `ready` only once its file is here. The
 * download reuses the bounded, SSRF-checked fetch the clip reel uses rather than a fresh
 * `arrayBuffer()` — the output host is whatever CDN Higgsfield hands us, so the URL is checked
 * against private ranges and then allowlisted to its own host for that one download.
 */

import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { assertUrlSafeToFetch } from '@/lib/net/safe-fetch'
import { HeicUnreadable, heicToJpeg, isHeicBytes } from '@/lib/media/heic'

/**
 * Bounded download of an output Higgsfield finished. The clip-reel helper only accepts `video/*`,
 * and half of what Studio saves is a picture, so this enforces the byte cap on the header AND on
 * the running count (a chunked response carries no Content-Length).
 */
class FileTooLarge extends Error {}

async function fetchBounded(url: string, maxBytes: number, timeoutMs: number): Promise<{ bytes: Buffer; contentType: string }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow' })
    if (!res.ok) throw new Error(`the file host answered ${res.status}`)
    const declared = Number(res.headers.get('content-length') ?? '0')
    if (declared > maxBytes) throw new FileTooLarge(`the file is ${Math.round(declared / 1048576)} MB, over the ${Math.round(maxBytes / 1048576)} MB limit`)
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
        throw new FileTooLarge(`the file is over the ${Math.round(maxBytes / 1048576)} MB limit`)
      }
      chunks.push(value)
    }
    return { bytes: Buffer.concat(chunks), contentType: res.headers.get('content-type') ?? '' }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw new Error('Could not fetch the finished file: the download timed out')
    const message = `Could not fetch the finished file: ${err instanceof Error ? err.message : String(err)}`
    throw err instanceof FileTooLarge ? new FileTooLarge(message) : new Error(message)
  } finally {
    clearTimeout(timer)
  }
}
import { HEAD_BYTES, totalBytesFromContentRange } from '@/lib/agent/chat-video-upload'
import { extractClipFrame, ffmpegBinaryPath, hdrSource, probeMedia, toneMapSteps, withToneMapFallback, type HdrSource } from '@/lib/clip-reel/compose-seventy-thirty'
import { sniffAudio, sniffVideo } from '@/lib/agent/chat-attachments'
import { CLIP_MAX_BYTES, CLIP_MAX_SECONDS, CLIP_MIN_SECONDS, ClipRefused, PICTURE_MAX_BYTES, type ClipKind } from './clips'
import { buildJoinArgs, ExtendJoinSkipped, joinedVideoBase, planExtendJoin } from './extend-join'
import type { StudioKind } from './types'

export const STUDIO_BUCKET = 'studio'
/** Signed links last a week; the gallery re-signs on every load anyway. */
export const SIGNED_URL_SECONDS = 7 * 24 * 60 * 60
const MAX_OUTPUT_BYTES = 200 * 1024 * 1024
const MAX_UPLOAD_BYTES = PICTURE_MAX_BYTES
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
  args: {
    url: string
    jobId: string
    userId: string
    kind: StudioKind
    index: number
    /** Save the video without its sound track (Kling video reference with Sound off, ENG-838). */
    silent?: boolean
  },
): Promise<SavedFile> {
  await assertUrlSafeToFetch(args.url)
  const workDir = await mkdtemp(join(tmpdir(), `studio-${args.jobId.slice(0, 8)}-`))
  try {
    let dest = join(workDir, 'output.bin')
    const downloaded = await fetchBounded(args.url, MAX_OUTPUT_BYTES, 180_000)
    await writeFile(dest, downloaded.bytes)

    let bytes = downloaded.bytes
    let mimeType = guessMime(args.url, downloaded.contentType, args.kind)
    if (args.silent && args.kind === 'video' && (await probeMedia(dest)).hasAudio) {
      // A failure throws: the copy is retried rather than saved with the sound the person turned off.
      const silentPath = join(workDir, 'silent.mp4')
      await stripAudioTrack(dest, silentPath)
      bytes = await readFile(silentPath)
      dest = silentPath
      mimeType = 'video/mp4'
    }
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
  args: { userId: string; bytes: Buffer; id?: string },
): Promise<SavedFile> {
  if (args.bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new ClipRefused('That picture is over 25 MB. Please use a smaller file.', 413)
  }
  // Every writer (the form, a big upload, a link's picture) keeps a picture the models can take.
  const bytes = await withinReferenceBounds(await heicAsJpeg(args.bytes))
  const meta = await pictureMetadata(bytes)
  const mimeType = meta?.format === 'jpeg' ? 'image/jpeg' : meta?.format === 'png' ? 'image/png' : meta?.format === 'webp' ? 'image/webp' : null
  if (!meta || !mimeType) throw new ClipRefused(NOT_A_PICTURE)
  const id = args.id ?? crypto.randomUUID()
  const base = `uploads/${args.userId}/${id}`
  const storagePath = `${base}.${EXT_BY_MIME[mimeType]}`
  await uploadBytes(client, storagePath, bytes, mimeType)
  let thumbnailPath: string | null = null
  try {
    const thumb = await imageThumbnail(bytes)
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
    bytes: bytes.byteLength,
  }
}

const execFileAsync = promisify(execFile)
const MB = 1024 * 1024
const CLIP_FORMATS = 'MP4, MOV, WebM, MP3, WAV or M4A'
/**
 * Each step's limit, kept well inside the finalize route's 300 s: a run the platform kills never
 * reaches its clean-up, and its answer is lost to the person.
 */
const CLIP_HEAD_TIMEOUT_MS = 20_000
const CLIP_DOWNLOAD_TIMEOUT_MS = 60_000
const CLIP_CONVERT_TIMEOUT_MS = 100_000
/** A stream copy of a result of 15 s or less takes a second or two; kept well inside the route's 300 s. */
const STRIP_AUDIO_TIMEOUT_MS = 45_000

/**
 * Copy a video without its sound track: the picture is copied as it is, not re-encoded (ENG-838).
 * Kling's video reference keeps the reference clip's own sound; this is how Sound off is honoured.
 */
export async function stripAudioTrack(input: string, output: string): Promise<void> {
  const binary = ffmpegBinaryPath()
  if (!binary) throw new Error('ffmpeg binary is unavailable')
  // Fast start, like every other MP4 Studio writes: players need the index before the first frame.
  await execFileAsync(binary, ['-hide_banner', '-nostdin', '-y', '-i', input, '-map', '0:v', '-c', 'copy', '-an', '-movflags', '+faststart', '-f', 'mp4', output], {
    timeout: STRIP_AUDIO_TIMEOUT_MS,
    maxBuffer: 4 * 1024 * 1024,
  })
}

/**
 * Re-encoding up to 30 s of original plus the new part at 1080p takes well under a minute; the cap
 * keeps a slow one inside the finalize route's 300 s, so it falls back to the new part rather than
 * being killed with the job stuck in `saving`.
 */
const JOIN_TIMEOUT_MS = 120_000
/** The joined file's measured length may differ from the two sides' sum by a frame or two of rounding. */
const JOIN_LENGTH_SLACK_SECONDS = 1

/**
 * ENG-844 — join a Seedance extension's original and its new part into one video, saved as
 * `generated/{userId}/{jobId}/joined.mp4` with a thumbnail. Both sides are read from the bucket (the
 * new part was just saved there). Throws `ExtendJoinSkipped` when the plan declines to join, and any
 * other error when the join fails; the caller keeps the new part as the result either way. The
 * facts returned are measured from the joined file, which must run as long as both sides together.
 */
export async function saveJoinedExtension(
  client: Service,
  args: { jobId: string; userId: string; sourceStoragePath: string; partStoragePath: string; requestedSeconds: number | null },
): Promise<SavedFile> {
  const binary = ffmpegBinaryPath()
  if (!binary) throw new Error('ffmpeg binary is unavailable')
  const workDir = await mkdtemp(join(tmpdir(), `studio-join-${args.jobId.slice(0, 8)}-`))
  try {
    const sourcePath = join(workDir, 'source.mp4')
    const partPath = join(workDir, 'part.mp4')
    const outPath = join(workDir, 'joined.mp4')
    const [sourceBytes, partBytes] = await Promise.all([
      readStoredBytes(client, args.sourceStoragePath),
      readStoredBytes(client, args.partStoragePath),
    ])
    await Promise.all([writeFile(sourcePath, sourceBytes), writeFile(partPath, partBytes)])
    const [source, part] = await Promise.all([probeMedia(sourcePath), probeMedia(partPath)])
    const plan = planExtendJoin(source, part, args.requestedSeconds)
    if (!plan.join) throw new ExtendJoinSkipped(plan.reason)

    await withToneMapFallback(
      hdrSource(source),
      (toneMap) =>
        execFileAsync(binary, buildJoinArgs(plan, { sourcePath, partPath, outPath }, toneMap), {
          timeout: JOIN_TIMEOUT_MS,
          maxBuffer: 8 * 1024 * 1024,
        }),
      'studio-join',
    )

    const joined = await probeMedia(outPath)
    const expected = plan.sourceSeconds + plan.partSeconds
    if (!joined.videoCodec || joined.durationSeconds === null || Math.abs(joined.durationSeconds - expected) > JOIN_LENGTH_SLACK_SECONDS) {
      throw new Error(`the joined video runs ${joined.durationSeconds ?? '?'} s, not ${expected.toFixed(1)} s`)
    }
    const bytes = await readFile(outPath)
    if (bytes.byteLength > MAX_OUTPUT_BYTES) throw new Error(`the joined video is ${Math.round(bytes.byteLength / MB)} MB`)

    const base = joinedVideoBase(args.userId, args.jobId)
    const storagePath = `${base}.mp4`
    await uploadBytes(client, storagePath, bytes, 'video/mp4')
    let thumbnailPath: string | null = null
    try {
      const frame = await extractClipFrame(outPath, join(workDir, 'frame.png'), Math.min(1, plan.sourceSeconds / 2))
      if (frame) {
        thumbnailPath = `${base}.thumb.webp`
        await uploadBytes(client, thumbnailPath, await imageThumbnail(frame), 'image/webp')
      }
    } catch (err) {
      console.warn('[studio] joined video thumbnail skipped:', err instanceof Error ? err.message : err)
      thumbnailPath = null
    }
    return {
      storagePath,
      thumbnailPath,
      mimeType: 'video/mp4',
      width: joined.width,
      height: joined.height,
      durationSeconds: joined.durationSeconds,
      bytes: bytes.byteLength,
    }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** The demuxer ffmpeg must use, from the sniffed container, so the sniff decides which parser runs. */
const DEMUXER: Record<string, string> = { mp4: 'mov', webm: 'matroska', wav: 'wav', mp3: 'mp3' }

/**
 * The container, from the first bytes. It says whether this is a media file at all; only probing
 * its streams says video or sound, because an M4A is an MP4 box too.
 */
export function sniffClip(head: Buffer): 'mp4' | 'webm' | 'wav' | 'mp3' | null {
  const video = sniffVideo(head)
  if (video) return video.ext
  const audio = sniffAudio(head)
  return audio === 'audio/wav' ? 'wav' : audio === 'audio/mpeg' ? 'mp3' : null
}

/**
 * Upright (ffmpeg applies a phone's rotation), at most 1280 px a side, even dimensions; an HDR clip is
 * then tone-mapped to ordinary (BT.709) video (ENG-838; the steps are shared, ENG-839).
 */
export function clipVideoFilter(hdr: HdrSource | null): string {
  const scale = "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2"
  return [scale, ...toneMapSteps(hdr)].join(',')
}

/**
 * Turn a clip into what Higgsfield's file store takes: H.264/AAC MP4 no larger than 1280 px on a
 * side, or 16-bit WAV. Whether it is video or sound comes from its streams (an M4A is an MP4 box,
 * and a song's cover art is not video). Facts are measured from the converted file, which also
 * measures a clip whose header carries no length (a browser's WebM recording).
 */
export async function convertClip(
  source: string,
  workDir: string,
  opts: { container: string; bytes: number },
): Promise<{ kind: ClipKind; path: string; mimeType: string; width: number | null; height: number | null; durationSeconds: number }> {
  const probed = await probeMedia(source)
  const kind: ClipKind | null = probed.videoCodec ? 'video' : probed.hasAudio ? 'audio' : null
  if (!kind) throw new ClipRefused(`That file has no video or sound Studio can read. Use ${CLIP_FORMATS}.`)
  const noun = kind === 'video' ? 'clip' : 'sound clip'
  if (opts.bytes > CLIP_MAX_BYTES[kind]) {
    throw new ClipRefused(`That ${noun} is ${Math.round(opts.bytes / MB)} MB. ${kind === 'video' ? 'Clips' : 'Sound clips'} can be up to ${CLIP_MAX_BYTES[kind] / MB} MB.`, 413)
  }
  const tooLong = (seconds: number) => new ClipRefused(`That ${noun} is ${Math.round(seconds)} s long. Studio takes clips of up to ${CLIP_MAX_SECONDS} s, so trim it and add it again.`)
  if (probed.durationSeconds !== null && probed.durationSeconds > CLIP_MAX_SECONDS + 0.5) throw tooLong(probed.durationSeconds)

  const binary = ffmpegBinaryPath()
  if (!binary) throw new Error('ffmpeg binary is unavailable')
  const out = join(workDir, kind === 'video' ? 'clip.mp4' : 'clip.wav')
  const hdr = kind === 'video' ? hdrSource(probed) : null
  const encode = (toneMap: HdrSource | null) =>
    kind === 'video'
      ? [
          // `V`, not `v`: a cover picture is never the video the probe read.
          '-map', '0:V:0', '-map', '0:a:0?',
          '-vf', clipVideoFilter(toneMap),
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
        ]
      : ['-map', '0:a:0', '-vn', '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le']
  // A second past the limit, so a clip with no stated length that runs long is caught, not cut.
  const input = ['-protocol_whitelist', 'file', ...(DEMUXER[opts.container] ? ['-f', DEMUXER[opts.container]] : []), '-i', source]
  const run = (toneMap: HdrSource | null) =>
    execFileAsync(binary, ['-hide_banner', '-nostdin', '-y', ...input, '-t', String(CLIP_MAX_SECONDS + 1), ...encode(toneMap), out], {
      timeout: CLIP_CONVERT_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
    })
  await withToneMapFallback(hdr, run, 'studio')
  const converted = await probeMedia(out)
  if (converted.durationSeconds === null || (kind === 'video' && !converted.videoCodec)) {
    throw new Error('the converted clip could not be read back')
  }
  if (converted.durationSeconds < CLIP_MIN_SECONDS) throw new ClipRefused(`That ${noun} is too short. Studio needs at least ${CLIP_MIN_SECONDS} s.`)
  if (converted.durationSeconds > CLIP_MAX_SECONDS + 0.5) throw tooLong(converted.durationSeconds)
  return {
    kind,
    path: out,
    mimeType: kind === 'video' ? 'video/mp4' : 'audio/wav',
    width: kind === 'video' ? converted.width : null,
    height: kind === 'video' ? converted.height : null,
    durationSeconds: converted.durationSeconds,
  }
}

/**
 * The first bytes of an upload and its real size, never more than the head: a storage answer that
 * ignores the range (a 200) is sized from its headers and not read, and a partial answer must say
 * how big the whole file is.
 */
async function readClipHead(url: string): Promise<{ head: Buffer; total: number }> {
  const res = await fetch(url, { headers: { range: `bytes=0-${HEAD_BYTES - 1}` }, signal: AbortSignal.timeout(CLIP_HEAD_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`the clip could not be read back (${res.status})`)
  const total = res.status === 206 ? totalBytesFromContentRange(res.headers.get('content-range')) : Number(res.headers.get('content-length') ?? NaN)
  if (!total || !Number.isFinite(total)) {
    void res.body?.cancel().catch(() => undefined)
    throw new Error('the clip’s size could not be read back')
  }
  const reader = res.body?.getReader()
  if (!reader) throw new Error('the clip could not be read back (no body)')
  const chunks: Uint8Array[] = []
  let received = 0
  while (received < HEAD_BYTES) {
    const { done, value } = await reader.read()
    if (done || !value) break
    chunks.push(value)
    received += value.byteLength
  }
  await reader.cancel().catch(() => undefined)
  return { head: Buffer.concat(chunks).subarray(0, HEAD_BYTES), total }
}

/**
 * A clip someone uploaded straight to `incoming/`, checked and converted, saved as
 * `uploads/{userId}/{id}.mp4|wav` (the same id, so a finalize whose answer was lost finds it again).
 *
 * The incoming file is removed here only when the clip is refused. A kept clip's incoming file is
 * removed by the caller once the asset row exists, and a failure of ours (a timeout, a storage
 * hiccup) leaves it in place, so finalizing again works without uploading again.
 */
export async function saveUploadedClip(
  client: Service,
  args: { userId: string; incomingPath: string; id: string },
): Promise<SavedFile & { kind: ClipKind }> {
  const bucket = client.storage.from(STUDIO_BUCKET)
  const { data: signed, error: signError } = await bucket.createSignedUrl(args.incomingPath, 300)
  if (!signed?.signedUrl) {
    // Missing: the browser's upload never finished. Anything else is storage, and worth a retry.
    if (!signError || /not.?found/i.test(signError.message)) throw new ClipRefused('That upload didn’t finish. Add the clip again.')
    throw new Error(`could not open the incoming clip: ${signError.message}`)
  }

  const workDir = await mkdtemp(join(tmpdir(), `studio-clip-${args.id.slice(0, 8)}-`))
  try {
    const { head, total } = await readClipHead(signed.signedUrl)
    const container = sniffClip(head)
    if (!container) throw new ClipRefused(`That isn’t a video or sound file Studio can read. Use ${CLIP_FORMATS}.`)
    if (total > CLIP_MAX_BYTES.video) {
      throw new ClipRefused(`That file is ${Math.round(total / MB)} MB. Clips can be up to ${CLIP_MAX_BYTES.video / MB} MB, so trim it or export it smaller.`, 413)
    }

    const source = join(workDir, 'source.bin')
    const bytesIn = total > head.length ? (await fetchBounded(signed.signedUrl, CLIP_MAX_BYTES.video, CLIP_DOWNLOAD_TIMEOUT_MS)).bytes : head
    await writeFile(source, bytesIn)
    const clip = await convertClip(source, workDir, { container, bytes: total })

    const bytes = await readFile(clip.path)
    const base = `uploads/${args.userId}/${args.id}`
    const storagePath = `${base}.${clip.kind === 'video' ? 'mp4' : 'wav'}`
    await uploadBytes(client, storagePath, bytes, clip.mimeType)
    let thumbnailPath: string | null = null
    if (clip.kind === 'video') {
      try {
        // Early, so a clip shorter than two seconds still has a picture.
        const frame = await extractClipFrame(clip.path, join(workDir, 'frame.png'), Math.min(1, clip.durationSeconds / 2))
        if (frame) {
          thumbnailPath = `${base}.thumb.webp`
          await uploadBytes(client, thumbnailPath, await imageThumbnail(frame), 'image/webp')
        }
      } catch (err) {
        console.warn('[studio] clip thumbnail skipped:', err instanceof Error ? err.message : err)
        thumbnailPath = null
      }
    }
    return {
      kind: clip.kind,
      storagePath,
      thumbnailPath,
      mimeType: clip.mimeType,
      width: clip.width,
      height: clip.height,
      durationSeconds: clip.durationSeconds,
      bytes: bytes.byteLength,
    }
  } catch (err) {
    // A refused clip must not linger; a failure of ours keeps the upload for a retry.
    if (err instanceof ClipRefused) await removeIncomingClip(client, args.incomingPath)
    throw err
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

const NOT_A_PICTURE = 'Please upload a JPEG, PNG, WebP or HEIC picture.'

/** A picture's header, or null when the bytes are no picture sharp can read: the person's file, not our failure. */
async function pictureMetadata(bytes: Buffer): Promise<sharp.Metadata | null> {
  try {
    return await sharp(bytes).metadata()
  } catch (err) {
    if (err instanceof Error && /unsupported image format|Input buffer/i.test(err.message)) return null
    if (err instanceof Error && /pixel limit/i.test(err.message)) throw new ClipRefused('That picture has too many pixels to read. Export it smaller.', 413)
    throw err
  }
}

/** A stored reference picture stays within what every model and Enhance's vision read accept (ENG-838). */
export const REFERENCE_MAX_EDGE = 4096
export const REFERENCE_MAX_BYTES = 4 * 1024 * 1024
const SHRINK_STEPS = [
  { edge: REFERENCE_MAX_EDGE, quality: 88 },
  { edge: 3072, quality: 82 },
  { edge: 2048, quality: 80 },
  { edge: 1536, quality: 75 },
]

/**
 * A big picture, upright and at most 4096 px on its long edge, re-encoded until it is 4 MB or less:
 * JPEG, or WebP when it has transparency. Before ENG-838 every picture was under the 4.5 MB request
 * cap; a 12 MB camera original would now reach Enhance and the models as it is.
 */
export async function shrinkReferencePicture(bytes: Buffer): Promise<Buffer> {
  const meta = await pictureMetadata(bytes)
  if (!meta || !['jpeg', 'png', 'webp'].includes(meta.format ?? '')) throw new ClipRefused(NOT_A_PICTURE)
  let out = bytes
  for (const step of SHRINK_STEPS) {
    // A truncated camera file still decodes what it has, as the form route always kept it.
    const resized = sharp(bytes, { failOn: 'none' }).rotate().resize({ width: step.edge, height: step.edge, fit: 'inside', withoutEnlargement: true })
    const encoded = meta.hasAlpha ? resized.webp({ quality: step.quality, alphaQuality: step.quality }) : resized.jpeg({ quality: step.quality, mozjpeg: true })
    out = await encoded.toBuffer()
    if (out.byteLength <= REFERENCE_MAX_BYTES) return out
  }
  console.warn('[studio] a reference picture is still over 4 MB after shrinking', { bytes: out.byteLength })
  return out
}

/** ENG-1117: an iPhone HEIC photo is kept as a JPEG; storage and the models never see HEIC. */
async function heicAsJpeg(bytes: Buffer): Promise<Buffer> {
  if (!isHeicBytes(bytes)) return bytes
  try {
    return (await heicToJpeg(bytes)).bytes
  } catch (err) {
    if (err instanceof HeicUnreadable) throw new ClipRefused(err.message)
    throw err
  }
}

/** Shrunk only when it has to be: a small logo keeps its own file (and its PNG) untouched. */
async function withinReferenceBounds(bytes: Buffer): Promise<Buffer> {
  if (bytes.byteLength > REFERENCE_MAX_BYTES) return shrinkReferencePicture(bytes)
  const meta = await pictureMetadata(bytes)
  if (meta && Math.max(meta.width ?? 0, meta.height ?? 0) > REFERENCE_MAX_EDGE) return shrinkReferencePicture(bytes)
  return bytes
}

/**
 * A picture over 4 MB the browser sent straight to storage (ENG-838): read back and kept as an
 * uploaded picture (shrunk for the models) under the upload's own id, so a repeated finalize saves
 * the same file. A refused picture's upload is removed at once; a failure of ours keeps it for a retry.
 */
export async function saveIncomingReference(
  client: Service,
  args: { userId: string; incomingPath: string; id: string },
): Promise<SavedFile & { kind: 'image' }> {
  const { data: signed, error: signError } = await client.storage.from(STUDIO_BUCKET).createSignedUrl(args.incomingPath, 300)
  if (!signed?.signedUrl) {
    if (!signError || /not.?found/i.test(signError.message)) throw new ClipRefused('That upload didn’t finish. Add the picture again.')
    throw new Error(`could not open the incoming picture: ${signError.message}`)
  }
  try {
    const { bytes } = await fetchBounded(signed.signedUrl, MAX_UPLOAD_BYTES, CLIP_DOWNLOAD_TIMEOUT_MS).catch((err: unknown) => {
      throw err instanceof FileTooLarge ? new ClipRefused('That picture is over 25 MB. Please use a smaller file.', 413) : err
    })
    return { kind: 'image', ...(await saveUploadedReference(client, { userId: args.userId, bytes, id: args.id })) }
  } catch (err) {
    if (err instanceof ClipRefused) await removeIncomingClip(client, args.incomingPath)
    throw err
  }
}

export async function removeIncomingClip(client: Service, path: string): Promise<void> {
  const { error } = await client.storage.from(STUDIO_BUCKET).remove([path])
  if (error) console.error('[studio] could not remove an incoming clip', { path, error: error.message })
}

/** A day is long enough for any upload to be finalized, or given up on. */
const INCOMING_CLIP_TTL_MS = 24 * 60 * 60 * 1000

/**
 * Remove clip uploads that were never finalized: a closed tab, a lost answer, a failure of ours
 * nobody retried. Run from the Studio cron, about once an hour. Returns how many were removed.
 */
export async function sweepIncomingClips(client: Service, now = Date.now()): Promise<number> {
  const bucket = client.storage.from(STUDIO_BUCKET)
  const { data: folders, error } = await bucket.list('incoming', { limit: 1000 })
  if (error) throw new Error(`could not list incoming clips: ${error.message}`)
  let removed = 0
  for (const folder of folders ?? []) {
    // A folder has no id; a stray file directly under incoming/ is not a person's upload folder.
    if (folder.id) continue
    const { data: files } = await bucket.list(`incoming/${folder.name}`, { limit: 1000 })
    const stale = (files ?? [])
      .filter((f) => f.id && f.created_at && now - new Date(f.created_at).getTime() > INCOMING_CLIP_TTL_MS)
      .map((f) => `incoming/${folder.name}/${f.name}`)
    if (stale.length === 0) continue
    const { error: removeError } = await bucket.remove(stale)
    if (removeError) console.error('[studio] could not sweep incoming clips', { folder: folder.name, error: removeError.message })
    else removed += stale.length
  }
  return removed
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
