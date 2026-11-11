// @vitest-environment node
/**
 * ENG-1212 — an Instagram video whose sound is a separate file (staging, 9 Oct: two talking-to-camera
 * posts downloaded silent and were skipped). The sound is fetched and joined; anything failing leaves
 * the file as it was.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/clip-reel/compose-seventy-thirty', () => ({ ffmpegBinaryPath: () => '/bin/ffmpeg', probeMedia: vi.fn() }))
vi.mock('node:fs/promises', async (orig) => ({ ...(await orig<typeof import('node:fs/promises')>()), rename: vi.fn(async () => undefined), stat: vi.fn(async () => ({ size: 1234 })), unlink: vi.fn(async () => undefined) }))

import { parseReelItem } from '@/lib/clip-reel/fetch-instagram-clip'
import { muxAudioArgs, withSeparateAudio } from '../instagram-audio'

const silent = { durationSeconds: 51, width: 1080, height: 1920, hasAudio: false }
const sound = { durationSeconds: 51, width: 1080, height: 1920, hasAudio: true }
const opts = { maxBytes: 1e8, allowHostSuffixes: ['cdninstagram.com'] }

describe('the separate sound', () => {
  it('is read from the scraper row', () => {
    const row = { videoUrl: 'https://x.cdninstagram.com/v.mp4', audioUrl: 'https://x.cdninstagram.com/a.mp4', url: 'https://www.instagram.com/p/DeO-NjwTV7n/', ownerUsername: 'commonsenscs' }
    expect(parseReelItem(row)).toMatchObject({ videoUrl: 'https://x.cdninstagram.com/v.mp4', audioUrl: 'https://x.cdninstagram.com/a.mp4' })
    expect(parseReelItem({ ...row, audioUrl: undefined })).not.toHaveProperty('audioUrl')
  })

  it('joined without re-encoding: the picture from the video, the sound from the sound file', () => {
    expect(muxAudioArgs('/v.mp4', '/a.m4a', '/o.mp4')).toEqual(expect.arrayContaining(['-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-shortest']))
  })

  it('a silent video with a sound file: fetched (audio allowed, same hosts) and joined', async () => {
    const probe = vi.fn().mockResolvedValueOnce(silent).mockResolvedValueOnce(sound)
    const download = vi.fn(async () => ({ ok: true as const, path: '/v.mp4.audio.m4a', bytes: 10, contentType: 'audio/mp4' }))
    const run = vi.fn(async () => undefined)
    expect(await withSeparateAudio('/v.mp4', 'https://x.cdninstagram.com/a.mp4', opts, { probe: probe as never, download: download as never, run })).toEqual({ joined: true, bytes: 1234, soundLost: false })
    expect(download).toHaveBeenCalledWith('https://x.cdninstagram.com/a.mp4', expect.objectContaining({ acceptTypes: ['audio/', 'video/'], allowHostSuffixes: ['cdninstagram.com'], connectTimeIpCheck: true }))
  })

  it('nothing changes: no sound file, a video that already has sound, a failed fetch, or a join with no sound', async () => {
    const run = vi.fn(async () => undefined)
    expect(await withSeparateAudio('/v.mp4', undefined, opts, { run })).toEqual({ joined: false, bytes: null, soundLost: false })
    expect(await withSeparateAudio('/v.mp4', 'u', opts, { probe: vi.fn(async () => sound) as never, run })).toEqual({ joined: false, bytes: null, soundLost: false })
    expect(await withSeparateAudio('/v.mp4', 'u', opts, { probe: vi.fn(async () => silent) as never, download: vi.fn(async () => ({ ok: false as const, reason: 'x' })) as never, run })).toEqual({ joined: false, bytes: null, soundLost: true })
    expect(run).not.toHaveBeenCalled()
    expect(await withSeparateAudio('/v.mp4', 'u', opts, { probe: vi.fn(async () => silent) as never, download: vi.fn(async () => ({ ok: true as const, path: 'a', bytes: 1, contentType: 'audio/mp4' })) as never, run })).toEqual({ joined: false, bytes: null, soundLost: true })
  })

  it('ENG-1926: a silent clip whose join throws reports the sound as lost; a probe that throws does not', async () => {
    const download = vi.fn(async () => ({ ok: true as const, path: 'a', bytes: 1, contentType: 'audio/mp4' }))
    const run = vi.fn(async () => { throw new Error('mux failed') })
    expect(await withSeparateAudio('/v.mp4', 'u', opts, { probe: vi.fn(async () => silent) as never, download: download as never, run })).toEqual({ joined: false, bytes: null, soundLost: true })
    // Never probed: whether the clip had sound is unknown, so nothing is claimed.
    expect(await withSeparateAudio('/v.mp4', 'u', opts, { probe: vi.fn(async () => { throw new Error('no probe') }) as never, run })).toEqual({ joined: false, bytes: null, soundLost: false })
  })
})
