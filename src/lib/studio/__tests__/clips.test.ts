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
import { clipContentType, clipUploadType, incomingClipPath, parseIncomingClipPath, clipAcceptTypes } from '../clips'
import { convertClip, sniffClip, stripAudioTrack, sweepIncomingClips } from '../storage'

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
