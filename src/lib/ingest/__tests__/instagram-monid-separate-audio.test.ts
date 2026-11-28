// @vitest-environment node
/**
 * ENG-2357 — the TikHub (via Monid) backup for an Instagram reel whose sound is a separate file.
 *
 * The TikHub reply is a RECORDING (fixtures/instagram-monid-reel-separate-audio.json, 2026-11-26,
 * reel DgAzn7OMYYY): `video_url` is a progressive file, and `video_dash_manifest` lists picture-only
 * files plus one `contentType="audio"` file. When the Apify scraper fails, the backup must download
 * the picture, and join that sound when the picture arrives silent, exactly as the Apify branch does
 * (ENG-1212). The join runs real ffmpeg on small generated files; only the downloads are mocked.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const clipMock = vi.fn()
vi.mock('@/lib/clip-reel/fetch-instagram-clip', async (orig) => {
  const actual = await orig<typeof import('@/lib/clip-reel/fetch-instagram-clip')>()
  return { ...actual, fetchInstagramPostClip: (...a: unknown[]) => clipMock(...a) }
})
const monidMock = vi.fn()
vi.mock('@/lib/ingest/monid-run', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/monid-run')>()
  return { ...actual, runMonidJson: (...a: unknown[]) => monidMock(...a) }
})
const downloadMock = vi.fn()
vi.mock('@/lib/net/download-bounded-video', () => ({
  downloadBoundedVideo: (...a: unknown[]) => downloadMock(...a),
}))

import { ffmpegBinaryPath, probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import { INSTAGRAM_MEDIA_HOST_SUFFIXES } from '@/lib/clip-reel/fetch-instagram-clip'
import { acquireSocialVideo, dashAudioUrl, parseInstagramMonidVideo } from '@/lib/ingest/social-post-media'

const REEL = 'https://www.instagram.com/reel/DgAzn7OMYYY/'
const FIXTURE = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'instagram-monid-reel-separate-audio.json'), 'utf8'))
const VIDEO_URL: string = FIXTURE.video_url
const binary = ffmpegBinaryPath()
const run = promisify(execFile)

let dir = ''
let silentVideo = ''
let videoWithSound = ''
let soundOnly = ''

beforeAll(async () => {
  if (!binary) throw new Error('ffmpeg-static is not installed')
  dir = await mkdtemp(join(tmpdir(), 'eng-2357-'))
  silentVideo = join(dir, 'silent.mp4')
  videoWithSound = join(dir, 'with-sound.mp4')
  soundOnly = join(dir, 'sound.m4a')
  const picture = ['-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=2']
  const tone = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2']
  await run(binary, ['-hide_banner', '-y', ...picture, '-c:v', 'mpeg4', '-an', silentVideo])
  await run(binary, ['-hide_banner', '-y', ...tone, '-vn', '-c:a', 'aac', soundOnly])
  await run(binary, ['-hide_banner', '-y', ...picture, ...tone, '-c:v', 'mpeg4', '-c:a', 'aac', '-shortest', videoWithSound])
}, 60_000)

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
})

/** A download that "fetches" a local file for each URL it knows; anything else is refused. */
function serve(files: Record<string, string>) {
  downloadMock.mockImplementation(async (url: string, opts: { destPath: string }) => {
    const from = files[url]
    if (!from) return { ok: false, reason: 'unknown url' }
    await copyFile(from, opts.destPath)
    return { ok: true, path: opts.destPath, bytes: 1, contentType: 'video/mp4' }
  })
}

async function acquire(destDir: string) {
  return acquireSocialVideo({ ok: true, platform: 'instagram', url: REEL }, { destDir, maxBytes: 50_000_000 })
}

beforeEach(() => {
  vi.clearAllMocks()
  clipMock.mockResolvedValue({ ok: false, reason: 'Instagram scraper run failed.' })
  monidMock.mockResolvedValue(FIXTURE)
})

describe('the recorded TikHub reply', () => {
  const parsed = parseInstagramMonidVideo(FIXTURE, REEL)
  const audioUrl = parsed?.audioUrl ?? ''

  it('the picture is video_url, and the sound is the DASH manifest\'s audio file', () => {
    expect(parsed).toMatchObject({ videoUrl: VIDEO_URL, postUrl: REEL, ownerHandle: 'znenkai', caption: 'London GTA VI' })
    expect(audioUrl).toMatch(/^https:\/\/instagram\.[^/]+\.fbcdn\.net\/o1\/v\/t2\/f2\/m78\//)
    expect(audioUrl).not.toContain('&amp;')
    expect(audioUrl).not.toBe(VIDEO_URL)
  })

  it('the sound file is never taken for the picture', () => {
    expect(parseInstagramMonidVideo({ ...FIXTURE, video_url: audioUrl }, REEL)?.videoUrl).toBe(FIXTURE.video_versions[0].url)
  })

  it('no manifest, a manifest with no sound, or a sound off the Instagram CDN: no audioUrl', () => {
    expect(dashAudioUrl(undefined)).toBeUndefined()
    const pictureOnly = FIXTURE.video_dash_manifest.replace(/<AdaptationSet id="1" contentType="audio"[\s\S]*?<\/AdaptationSet>/, '')
    expect(dashAudioUrl(pictureOnly)).toBeUndefined()
    expect(dashAudioUrl(FIXTURE.video_dash_manifest.replace(/(contentType="audio"[\s\S]*?<BaseURL>)https:\/\/[^/]+/, '$1https://evil.example'))).toBeUndefined()
    const { video_dash_manifest: _top, dash_info: _dash, ...withoutManifest } = FIXTURE
    expect(parseInstagramMonidVideo(withoutManifest, REEL)).not.toHaveProperty('audioUrl')
  })
})

describe('acquireSocialVideo — the Monid backup', () => {
  const audioUrl = parseInstagramMonidVideo(FIXTURE, REEL)?.audioUrl ?? ''

  it('a silent picture gets the separate sound joined (real ffmpeg)', async () => {
    const destDir = await mkdtemp(join(dir, 'joined-'))
    serve({ [VIDEO_URL]: silentVideo, [audioUrl]: soundOnly })
    const res = await acquire(destDir)
    expect(res).toMatchObject({ ok: true, platform: 'instagram', runId: 'monid', authorHandle: '@znenkai' })
    if (!res.ok) throw new Error(res.reason)
    expect(res).not.toHaveProperty('soundMissing')
    expect(await probeMedia(res.path)).toMatchObject({ hasAudio: true })
    expect(downloadMock).toHaveBeenCalledWith(audioUrl, expect.objectContaining({
      allowHostSuffixes: INSTAGRAM_MEDIA_HOST_SUFFIXES,
      connectTimeIpCheck: true,
      acceptTypes: ['audio/', 'video/'],
    }))
  }, 60_000)

  it('a picture that already has sound is kept as it is: the sound file is not fetched', async () => {
    const destDir = await mkdtemp(join(dir, 'kept-'))
    serve({ [VIDEO_URL]: videoWithSound, [audioUrl]: soundOnly })
    const res = await acquire(destDir)
    expect(res).toMatchObject({ ok: true })
    expect(res).not.toHaveProperty('soundMissing')
    expect(downloadMock).toHaveBeenCalledTimes(1)
  }, 60_000)

  it('ENG-1926: a silent picture whose sound cannot be fetched is reported as missing its sound', async () => {
    const destDir = await mkdtemp(join(dir, 'lost-'))
    serve({ [VIDEO_URL]: silentVideo })
    const res = await acquire(destDir)
    expect(res).toMatchObject({ ok: true, soundMissing: true })
    if (!res.ok) throw new Error(res.reason)
    expect(await probeMedia(res.path)).toMatchObject({ hasAudio: false })
  }, 60_000)
})
