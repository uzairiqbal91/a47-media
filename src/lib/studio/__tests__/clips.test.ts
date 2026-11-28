/**
 * ENG-831 — the rules for a video or sound clip uploaded as a Seedance reference, and the real
 * conversion (ffmpeg) into what Higgsfield's file store takes: MP4 video, WAV sound.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ffmpegBinaryPath, probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import { randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { ClipRefused, clipContentType, clipUploadType, incomingClipPath, isIncomingPicture, parseIncomingClipPath, clipAcceptTypes, pictureContentType, pictureUploadType } from '../clips'
import { clipVideoFilter, convertClip, REFERENCE_MAX_BYTES, saveIncomingReference, saveUploadedReference, sniffClip, stripAudioTrack, sweepIncomingClips } from '../storage'
import { HEIC_UNREADABLE_MESSAGE } from '@/lib/media/heic'
import { CORRUPT_HEIC, HEIC_FIXTURE } from '@/lib/media/__tests__/fixtures/heic-fixture'

const USER = '11111111-2222-3333-4444-555555555555'
const OTHER = '99999999-8888-7777-6666-555555555555'
const ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'

describe('clipUploadType', () => {
  it('takes what phones and editors make, and nothing else', () => {
    expect(clipUploadType('video/quicktime')).toEqual({ kind: 'video', ext: 'mov' })
    expect(clipUploadType('audio/x-m4a')).toEqual({ kind: 'audio', ext: 'm4a' })
    expect(clipUploadType('audio/mpeg; charset=binary')).toEqual({ kind: 'audio', ext: 'mp3' })
    expect(clipUploadType('image/png')).toBeNull()
    expect(clipUploadType('text/html')).toBeNull()
    expect(clipUploadType(undefined)).toBeNull()
  })
})

describe('clipContentType', () => {
  it('names a clip by its extension when the browser left its type blank', () => {
    expect(clipContentType('holiday.m4v', '')).toBe('video/x-m4v')
    expect(clipContentType('voice.M4A', '')).toBe('audio/x-m4a')
    expect(clipContentType('take.mov', 'video/quicktime')).toBe('video/quicktime')
    expect(clipContentType('notes.txt', '')).toBeNull()
  })
})

describe('parseIncomingClipPath', () => {
  it('accepts exactly the path the sign route minted, in the person’s own folder', () => {
    const path = incomingClipPath(USER, 'mov', ID)
    expect(parseIncomingClipPath(path, USER)).toEqual({ path, id: ID })
  })

  it('never lets finalize touch a saved asset, another person’s upload or anything else', () => {
    expect(parseIncomingClipPath(`uploads/${USER}/${ID}.mp4`, USER)).toBeNull()
    expect(parseIncomingClipPath(`uploads/${USER}/${ID}.thumb.webp`, USER)).toBeNull()
    expect(parseIncomingClipPath(incomingClipPath(OTHER, 'mp4', ID), USER)).toBeNull()
    expect(parseIncomingClipPath(`incoming/${USER}/../${OTHER}/${ID}.mp4`, USER)).toBeNull()
    expect(parseIncomingClipPath(`incoming/${USER}/${ID}.html`, USER)).toBeNull()
    expect(parseIncomingClipPath(42, USER)).toBeNull()
  })
})

describe('sniffClip', () => {
  it('knows media containers by their first bytes, and nothing else', () => {
    const ftyp = Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex')
    expect(sniffClip(ftyp)).toBe('mp4')
    expect(sniffClip(Buffer.from('52494646240000005741564566', 'hex'))).toBe('wav')
    expect(sniffClip(Buffer.from('4944330300000000000000000000', 'hex'))).toBe('mp3')
    expect(sniffClip(Buffer.from('<!doctype html><html>'))).toBeNull()
  })
})

describe('convertClip (real ffmpeg)', () => {
  const ffmpeg = ffmpegBinaryPath()
  const run = promisify(execFile)
  let dir = ''

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'studio-clip-test-'))
  })
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  async function make(name: string, args: string[]): Promise<string> {
    const out = join(dir, name)
    await run(ffmpeg!, ['-hide_banner', '-nostdin', '-y', ...args, out], { timeout: 60_000 })
    return out
  }
  const opts = (container: string) => ({ container, bytes: 1_000_000 })

  it.skipIf(!ffmpeg)('saves a video without its sound track, the picture copied as it is (Sound off, ENG-838)', async () => {
    const withSound = await make('kling.mp4', ['-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'])
    expect((await probeMedia(withSound)).hasAudio).toBe(true)
    const silent = join(dir, 'kling-silent.mp4')
    await stripAudioTrack(withSound, silent)
    const probed = await probeMedia(silent)
    expect(probed).toMatchObject({ hasAudio: false, width: 640, height: 360 })
    expect(probed.durationSeconds).toBeGreaterThan(1.8)
    // Fast start: the index comes before the picture data, so a player can begin at once.
    const bytes = await readFile(silent)
    expect(bytes.indexOf('moov')).toBeGreaterThan(-1)
    expect(bytes.indexOf('moov')).toBeLessThan(bytes.indexOf('mdat'))
  }, 60_000)

  /** Mean colour saturation and brightness of the frame at 0.5 s: washed out, or darkened, measured. */
  async function look(video: string): Promise<{ saturation: number; luma: number }> {
    const png = `${video}.png`
    await run(ffmpeg!, ['-hide_banner', '-nostdin', '-y', '-ss', '0.5', '-i', video, '-frames:v', '1', '-vf', 'scale=320:180', png], { timeout: 30_000 })
    const { data } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let saturation = 0
    let luma = 0
    for (let i = 0; i < data.length; i += 3) {
      const max = Math.max(data[i], data[i + 1], data[i + 2])
      saturation += max === 0 ? 0 : (max - Math.min(data[i], data[i + 1], data[i + 2])) / max
      luma += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
    }
    return { saturation: saturation / (data.length / 3), luma: luma / (data.length / 3) }
  }
  /** The pattern as an iPhone records it: HEVC 10-bit HLG, BT.2020; `primaries` as its file tags them. */
  const iphoneHdr = (name: string, primaries = 'bt2020') =>
    make(name, [
      '-i', join(dir, 'pattern.mp4'),
      '-vf', 'zscale=tin=bt709:pin=bt709:min=bt709:rin=tv:t=arib-std-b67:p=bt2020:m=bt2020nc:r=tv,format=yuv420p10le',
      '-c:v', 'libx265', '-tag:v', 'hvc1', '-x265-params', `log-level=error:transfer=arib-std-b67:colormatrix=bt2020nc${primaries === 'bt2020' ? ':colorprim=bt2020' : ''}`,
      ...(primaries === 'bt2020' ? ['-color_primaries', 'bt2020'] : []), '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc',
    ])

  it.skipIf(!ffmpeg)('tone-maps an iPhone-style HDR clip (HEVC 10-bit HLG) instead of washing it out (ENG-838)', async () => {
    await make('pattern.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '1.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p'])
    const pattern = await look(join(dir, 'pattern.mp4'))
    const hlg = await iphoneHdr('iphone-hdr.mov')
    expect(await probeMedia(hlg)).toMatchObject({ colorTransfer: 'arib-std-b67', colorRange: 'tv' })
    // What Studio did before: the same clip, straight to 8-bit.
    const straight = await make('iphone-straight.mp4', ['-i', hlg, '-vf', clipVideoFilter(null), '-c:v', 'libx264', '-pix_fmt', 'yuv420p'])
    expect((await look(straight)).saturation).toBeLessThan(0.75)
    const clip = await convertClip(hlg, await mkdtemp(join(dir, 'h-')), opts('mp4'))
    // Tone-mapped, not the fallback: only the tone-mapping chain labels the result BT.709.
    expect((await probeMedia(clip.path)).colorTransfer).toBe('bt709')
    const mapped = await look(clip.path)
    expect(mapped.saturation).toBeGreaterThan(0.85)
    // Neither darkened (as Hable did) nor blown out: within 15% of the pattern's brightness.
    expect(Math.abs(mapped.luma - pattern.luma) / pattern.luma).toBeLessThan(0.15)

    // A clip that tags only its transfer still maps, rather than failing into the washed-out fallback.
    const bare = await iphoneHdr('iphone-bare.mov', 'unknown')
    const bareClip = await convertClip(bare, await mkdtemp(join(dir, 'i-')), opts('mp4'))
    expect((await probeMedia(bareClip.path)).colorTransfer).toBe('bt709')
    expect((await look(bareClip.path)).saturation).toBeGreaterThan(0.85)
  }, 90_000)

  it.skipIf(!ffmpeg)('leaves an ordinary clip’s own colour label alone', async () => {
    const sd = await make('webcam.mp4', ['-f', 'lavfi', '-i', 'testsrc=size=640x480:rate=30', '-t', '1.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-color_primaries', 'smpte170m', '-color_trc', 'smpte170m', '-colorspace', 'smpte170m'])
    const clip = await convertClip(sd, await mkdtemp(join(dir, 'j-')), opts('mp4'))
    expect((await probeMedia(clip.path)).colorTransfer).toBe('smpte170m')
  }, 60_000)

  it.skipIf(!ffmpeg)('turns a portrait MOV with sound into an upright H.264 MP4, measured', async () => {
    const mov = await make('phone.mov', ['-f', 'lavfi', '-i', 'testsrc=size=1080x1920:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '2', '-c:v', 'mpeg4', '-c:a', 'aac'])
    const clip = await convertClip(mov, await mkdtemp(join(dir, 'a-')), opts('mp4'))
    expect(clip).toMatchObject({ kind: 'video', mimeType: 'video/mp4', width: 720, height: 1280 })
    expect(clip.durationSeconds).toBeGreaterThan(1.8)
    expect(clip.path.endsWith('.mp4')).toBe(true)
  }, 60_000)

  it.skipIf(!ffmpeg)('calls an MP4 box with only sound a sound clip (an M4A), and makes it WAV', async () => {
    const m4a = await make('voice.m4a', ['-f', 'lavfi', '-i', 'sine=frequency=220', '-t', '2', '-c:a', 'aac'])
    const clip = await convertClip(m4a, await mkdtemp(join(dir, 'b-')), opts('mp4'))
    expect(clip).toMatchObject({ kind: 'audio', mimeType: 'audio/wav', width: null, height: null })
    expect(clip.path.endsWith('.wav')).toBe(true)
  }, 60_000)

  it.skipIf(!ffmpeg)('refuses a clip longer than Seedance uses, saying how long it is', async () => {
    const long = await make('long.wav', ['-f', 'lavfi', '-i', 'sine=frequency=220', '-t', '32'])
    await expect(convertClip(long, await mkdtemp(join(dir, 'c-')), opts('wav'))).rejects.toThrow(/32 s long.*up to 30 s/)
  }, 60_000)

  it.skipIf(!ffmpeg)('keeps a song with cover art a sound clip, not a one-frame video', async () => {
    const plain = await make('plain.mp3', ['-f', 'lavfi', '-i', 'sine=frequency=330:duration=2', '-c:a', 'libmp3lame'])
    const cover = await make('cover.png', ['-f', 'lavfi', '-i', 'color=c=red:size=300x300', '-frames:v', '1'])
    const song = await make('song.mp3', ['-i', plain, '-i', cover, '-map', '0:a', '-map', '1:v', '-c:a', 'copy', '-c:v', 'mjpeg', '-disposition:v', 'attached_pic'])
    const clip = await convertClip(song, await mkdtemp(join(dir, 'e-')), opts('mp3'))
    expect(clip).toMatchObject({ kind: 'audio', mimeType: 'audio/wav' })
  }, 60_000)

  it.skipIf(!ffmpeg)('measures a browser recording whose WebM header carries no length', async () => {
    // Written to a pipe, as a browser's MediaRecorder does: no Duration, so ffmpeg reports N/A.
    const { stdout } = await run(
      ffmpeg!,
      ['-hide_banner', '-nostdin', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30', '-t', '3', '-c:v', 'libvpx', '-b:v', '300k', '-f', 'webm', 'pipe:1'],
      { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: 60_000 },
    )
    const webm = join(dir, 'recording.webm')
    await writeFile(webm, stdout as unknown as Buffer)
    const clip = await convertClip(webm, await mkdtemp(join(dir, 'f-')), opts('webm'))
    expect(clip.kind).toBe('video')
    expect(clip.durationSeconds).toBeGreaterThan(2.5)
  }, 60_000)

  it.skipIf(!ffmpeg)('refuses a sound clip over 25 MB before converting it', async () => {
    const wav = await make('big.wav', ['-f', 'lavfi', '-i', 'sine=frequency=220', '-t', '2'])
    await expect(convertClip(wav, await mkdtemp(join(dir, 'g-')), { container: 'wav', bytes: 30 * 1048576 })).rejects.toThrow(/30 MB.*up to 25 MB/)
  }, 60_000)

  it.skipIf(!ffmpeg)('refuses a file with no video or sound in it', async () => {
    const png = await make('still.png', ['-f', 'lavfi', '-i', 'color=c=red:size=64x64', '-frames:v', '1'])
    // A still picture probes as a one-frame "video" with no duration: too short to be a clip.
    await expect(convertClip(png, await mkdtemp(join(dir, 'd-')), opts(''))).rejects.toThrow(/too short|no video or sound/)
  }, 60_000)
})

describe('sweepIncomingClips', () => {
  it('removes uploads older than a day that nobody finalized, and nothing else', async () => {
    const now = Date.parse('2026-09-26T12:00:00Z')
    const removed: string[][] = []
    const bucket = {
      list: async (prefix: string) =>
        prefix === 'incoming'
          ? { data: [{ id: null, name: USER }, { id: 'x', name: 'stray.mp4', created_at: '2026-09-01T00:00:00Z' }], error: null }
          : {
              data: [
                { id: 'a', name: `${ID}.mov`, created_at: '2026-09-25T10:00:00Z' },
                { id: 'b', name: 'fresh.mp3', created_at: '2026-09-26T11:00:00Z' },
              ],
              error: null,
            },
      remove: async (paths: string[]) => {
        removed.push(paths)
        return { error: null }
      },
    }
    const client = { storage: { from: () => bucket } } as unknown as Parameters<typeof sweepIncomingClips>[0]
    expect(await sweepIncomingClips(client, now)).toBe(1)
    expect(removed).toEqual([[`incoming/${USER}/${ID}.mov`]])
  })
})

describe('clipAcceptTypes (ENG-834)', () => {
  it('lists every type the server takes for a kind, and its extensions, for the file picker', () => {
    const audio = clipAcceptTypes('audio').split(',')
    expect(audio).toEqual(expect.arrayContaining(['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/wave', 'audio/x-m4a', '.mp3', '.wav', '.m4a']))
    expect(audio.some((t) => t.startsWith('video/'))).toBe(false)
    expect(clipAcceptTypes('video').split(',')).toEqual(expect.arrayContaining(['video/mp4', 'video/quicktime', 'video/webm', '.mov', '.mp4']))
  })
})

describe('a picture over 4 MB sent straight to storage (ENG-838)', () => {
  const USER = '11111111-2222-3333-4444-555555555555'
  const ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'

  it('knows the picture types Studio keeps, by type or by name', () => {
    expect(pictureUploadType('image/jpeg')).toEqual({ ext: 'jpg' })
    expect(pictureUploadType('image/webp; charset=binary')).toEqual({ ext: 'webp' })
    expect(pictureUploadType('image/gif')).toBeNull()
    expect(pictureUploadType('image/pjpeg')).toEqual({ ext: 'jpg' })
    // The bucket takes image/jpeg only: an older label is declared as the plain type.
    expect(pictureContentType('IMG.jpg', 'image/jpg')).toBe('image/jpeg')
    expect(pictureContentType('IMG.jpg', 'image/pjpeg')).toBe('image/jpeg')
    // A kind Studio never keeps is named even with no browser type, so the slot refuses it before the upload.
    expect(pictureContentType('IMG_1234.HEIC', '')).toBe('image/heic')
    expect(pictureContentType('IMG_0001.JPEG', '')).toBe('image/jpeg')
    expect(pictureContentType('shot.png', 'image/png')).toBe('image/png')
    // No type and no known name: declared as JPEG, and the bytes decide at finalize.
    expect(pictureContentType('shared-photo', '')).toBe('image/jpeg')
    // A type Studio never keeps is declared as it is, to be refused in picture words.
    expect(pictureContentType('photo.heic', 'image/heic')).toBe('image/heic')
  })

  it('finalizes only this person’s picture upload, and tells it from a clip', () => {
    const path = incomingClipPath(USER, 'jpg', ID)
    expect(parseIncomingClipPath(path, USER)).toEqual({ path, id: ID })
    expect(isIncomingPicture(path)).toBe(true)
    expect(isIncomingPicture(incomingClipPath(USER, 'mov', ID))).toBe(false)
    expect(parseIncomingClipPath(`incoming/${USER}/${ID}.gif`, USER)).toBeNull()
  })

  function storageWith(bytes: Buffer | null) {
    const uploads: { path: string; contentType: string }[] = []
    const removed: string[] = []
    const bucket = {
      remove: async (paths: string[]) => {
        removed.push(...paths)
        return { error: null }
      },
      createSignedUrl: async () =>
        bytes ? { data: { signedUrl: `data:application/octet-stream;base64,${bytes.toString('base64')}` }, error: null } : { data: null, error: { message: 'Object not found' } },
      upload: async (path: string, _bytes: Buffer, opts: { contentType: string }) => {
        uploads.push({ path, contentType: opts.contentType })
        return { error: null }
      },
    }
    return { uploads, removed, client: { storage: { from: () => bucket } } as never }
  }

  it('keeps it as a picture under the upload’s own id, with a thumbnail', async () => {
    const jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#B8451E' } }).jpeg().toBuffer()
    const { client, uploads } = storageWith(jpeg)
    const saved = await saveIncomingReference(client, { userId: USER, incomingPath: `incoming/${USER}/${ID}.jpg`, id: ID })
    expect(saved).toMatchObject({ kind: 'image', storagePath: `uploads/${USER}/${ID}.jpg`, mimeType: 'image/jpeg', width: 64, height: 48, durationSeconds: null })
    expect(uploads.map((u) => u.path)).toEqual([`uploads/${USER}/${ID}.jpg`, `uploads/${USER}/${ID}.thumb.webp`])
  })

  it('shrinks a big picture for the models: upright, 4096 px at most, 4 MB at most', async () => {
    // Noise is the worst case for size: 2600 × 2000 random pixels is a 15 MB PNG.
    const noise = await sharp(randomBytes(2600 * 2000 * 3), { raw: { width: 2600, height: 2000, channels: 3 } })
      .png()
      .toBuffer()
    expect(noise.byteLength).toBeGreaterThan(4 * 1024 * 1024)
    const { client } = storageWith(noise)
    const saved = await saveIncomingReference(client, { userId: USER, incomingPath: `incoming/${USER}/${ID}.png`, id: ID })
    expect(saved.mimeType).toBe('image/jpeg')
    expect(saved.bytes).toBeLessThanOrEqual(REFERENCE_MAX_BYTES)
    expect(Math.max(saved.width ?? 0, saved.height ?? 0)).toBeLessThanOrEqual(4096)
  }, 30_000)

  it('keeps what a truncated camera file holds, as the form route always did', async () => {
    const full = await sharp(randomBytes(2400 * 1800 * 3), { raw: { width: 2400, height: 1800, channels: 3 } }).jpeg({ quality: 97 }).toBuffer()
    expect(full.byteLength).toBeGreaterThan(4 * 1024 * 1024)
    const { client } = storageWith(full.subarray(0, Math.floor(full.byteLength * 0.7)))
    const saved = await saveIncomingReference(client, { userId: USER, incomingPath: `incoming/${USER}/${ID}.jpg`, id: ID })
    expect(saved).toMatchObject({ mimeType: 'image/jpeg', width: 2400, height: 1800 })
    expect(saved.bytes).toBeLessThanOrEqual(REFERENCE_MAX_BYTES)
  }, 30_000)

  it('leaves a small picture’s own file alone', async () => {
    const png = await sharp({ create: { width: 320, height: 200, channels: 3, background: '#1A1714' } }).png().toBuffer()
    const { client } = storageWith(png)
    const saved = await saveIncomingReference(client, { userId: USER, incomingPath: `incoming/${USER}/${ID}.png`, id: ID })
    expect(saved).toMatchObject({ mimeType: 'image/png', storagePath: `uploads/${USER}/${ID}.png`, bytes: png.byteLength })
  })

  it('keeps a transparent picture transparent when it has to shrink', async () => {
    // Wider than 4096 px, so it must shrink; its transparency survives as WebP.
    const png = await sharp({ create: { width: 5000, height: 300, channels: 4, background: { r: 184, g: 69, b: 30, alpha: 0.5 } } }).png().toBuffer()
    const { client } = storageWith(png)
    const saved = await saveIncomingReference(client, { userId: USER, incomingPath: `incoming/${USER}/${ID}.png`, id: ID })
    expect(saved).toMatchObject({ mimeType: 'image/webp', storagePath: `uploads/${USER}/${ID}.webp` })
  })

  it('refuses in the person’s words what is not a picture, removing it, or never finished uploading', async () => {
    const notPicture = storageWith(Buffer.from('this is not a picture at all, just words'))
    await expect(saveIncomingReference(notPicture.client, { userId: USER, incomingPath: `incoming/${USER}/${ID}.png`, id: ID })).rejects.toThrow(ClipRefused)
    expect(notPicture.uploads).toEqual([])
    expect(notPicture.removed).toEqual([`incoming/${USER}/${ID}.png`])
    const missing = storageWith(null)
    await expect(saveIncomingReference(missing.client, { userId: USER, incomingPath: `incoming/${USER}/${ID}.png`, id: ID })).rejects.toThrow(/didn’t finish. Add the picture again/)
  })
})

describe('saveUploadedReference with an iPhone HEIC photo (ENG-1117)', () => {
  function storage() {
    const uploads: { path: string; bytes: Buffer; contentType: string }[] = []
    const bucket = {
      upload: async (path: string, bytes: Buffer, opts: { contentType: string }) => {
        uploads.push({ path, bytes, contentType: opts.contentType })
        return { error: null }
      },
    }
    return { uploads, client: { storage: { from: () => bucket } } as never }
  }

  it('keeps the photo as a JPEG, with a thumbnail, and never stores the HEIC', async () => {
    const { client, uploads } = storage()
    const saved = await saveUploadedReference(client, { userId: USER, bytes: HEIC_FIXTURE, id: ID })
    expect(saved).toMatchObject({ storagePath: `uploads/${USER}/${ID}.jpg`, mimeType: 'image/jpeg', width: 320, height: 240 })
    expect(uploads.map((u) => [u.path, u.contentType])).toEqual([
      [`uploads/${USER}/${ID}.jpg`, 'image/jpeg'],
      [`uploads/${USER}/${ID}.thumb.webp`, 'image/webp'],
    ])
    expect((await sharp(uploads[0].bytes).metadata()).format).toBe('jpeg')
  })

  it('refuses a damaged HEIC in the person’s words, storing nothing', async () => {
    const { client, uploads } = storage()
    const err = await saveUploadedReference(client, { userId: USER, bytes: CORRUPT_HEIC, id: ID }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ClipRefused)
    expect((err as Error).message).toBe(HEIC_UNREADABLE_MESSAGE)
    expect(uploads).toEqual([])
  })
})
