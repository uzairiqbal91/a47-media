// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/clip-reel/fetch-instagram-clip', () => ({ recordApifyCost: vi.fn(async () => undefined) }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn(async () => undefined) }))
const download = vi.hoisted(() => vi.fn(async () => ({ ok: true as const, path: '/tmp/x.mp4', bytes: 1000, contentType: 'video/mp4' })))
vi.mock('@/lib/net/download-bounded-video', () => ({ downloadBoundedVideo: download }))

import { YOUTUBE_CLIP_MIN_SECONDS, downloadedFileUrl, downloadYouTubeClip, isYouTubeShortUrl, parseYouTubeDuration, parseYouTubeSearchItem, searchYouTubeClips, youtubeChannelHandle, youtubeDateFilter, youtubeOEmbed, youtubeVideoId } from '../youtube-clips'
import { REEL_MIN_SOURCE_SECONDS } from '@/lib/clip-reel/reel-watch'

const sink = { service: {} as never, workspaceId: 'ws-1', actorUserId: 'u1' }
const run = (over: Record<string, unknown> = {}) => async () => ({ status: 'SUCCEEDED', datasetId: 'ds', costUsd: 0.01, runId: 'run-1', indeterminate: false, ...over })

describe('YouTube search rows', () => {
  it('reads lengths and rows as the scraper gives them (13 Oct)', () => {
    expect(parseYouTubeDuration('00:01:36')).toBe(96)
    expect(parseYouTubeDuration('58')).toBe(58)
    expect(parseYouTubeDuration('2:14:31')).toBe(8071)
    expect(parseYouTubeDuration('soon')).toBeNull()
    expect(parseYouTubeSearchItem({ url: 'https://www.youtube.com/watch?v=1LRvMRC_pfY&t=90s', channelUsername: 'CleoAbram', channelName: 'Cleo Abram', title: 'Muse', duration: '01:08:21', date: '2026-10-07T16:19:40.000Z', type: 'video', viewCount: 10 }))
      .toMatchObject({ postUrl: 'https://www.youtube.com/watch?v=1LRvMRC_pfY', account: '@CleoAbram', durationSeconds: 4101, short: false })
    expect(parseYouTubeSearchItem({ url: 'https://example.com/v', channelName: 'x' })).toBeNull()
    // No @handle: neither rankable nor blockable by name (a re-upload channel can be called "Muse").
    expect(parseYouTubeSearchItem({ url: 'https://www.youtube.com/shorts/yD4hVSRanuY', channelName: 'Muse', duration: '00:00:58' })).toBeNull()
    expect(youtubeDateFilter(24)).toBe('today')
    expect(youtubeDateFilter(168)).toBe('week')
    expect(youtubeDateFilter(720)).toBe('month')
    // Andre, 15 Oct — a particular video to find: any date.
    expect(youtubeDateFilter(null)).toBeUndefined()
  })

  it('keeps recent clips once each; a long one (ENG-1282: only its moment is downloaded) is marked and comes last', async () => {
    const items = [
      { url: 'https://www.youtube.com/shorts/yD4hVSRanuY', channelUsername: 'MuseMeta', title: 'Muse', duration: '00:00:58', date: '2026-10-12T00:00:00Z', type: 'shorts' },
      { url: 'https://www.youtube.com/shorts/yD4hVSRanuY', channelUsername: 'MuseMeta', title: 'Muse again', duration: '00:00:58', date: '2026-10-12T00:00:00Z', type: 'shorts' },
      { url: 'https://www.youtube.com/watch?v=S6l3aRsecuE', channelUsername: 'DavidSenra', title: 'Podcast', duration: '01:12:17', date: '2026-10-11T00:00:00Z', type: 'video' },
      { url: 'https://www.youtube.com/watch?v=OLDOLDOLD01', channelUsername: 'Old', title: 'Old', duration: '00:01:00', date: '2026-09-01T00:00:00Z', type: 'video' },
    ]
    // Paused (Andre, 13 Oct): a long video is offered only when switched on.
    const off = await searchYouTubeClips({ topic: 'Muse', sinceHours: 168, sink, now: new Date('2026-10-13T00:00:00Z'), runActor: run() as never, readDataset: async () => items })
    expect(off.map((c) => c.postUrl)).toEqual(['https://www.youtube.com/shorts/yD4hVSRanuY'])
    process.env.YOUTUBE_LONG_VIDEOS_ENABLED = 'true'
    try {
      const found = await searchYouTubeClips({ topic: 'Muse', sinceHours: 168, sink, now: new Date('2026-10-13T00:00:00Z'), runActor: run() as never, readDataset: async () => items })
      expect(found.map((c) => [c.postUrl, Boolean(c.long)])).toEqual([['https://www.youtube.com/shorts/yD4hVSRanuY', false], ['https://www.youtube.com/watch?v=S6l3aRsecuE', true]])
    } finally {
      delete process.env.YOUTUBE_LONG_VIDEOS_ENABLED
    }
  })

  it('Andre, 15 Oct — a video to find is searched at any date: no date filter, an old upload kept', async () => {
    const items = [{ url: 'https://www.youtube.com/watch?v=OLDOLDOLD01', channelUsername: 'ycombinator', title: 'Garry Tan talk', duration: '00:01:30', date: '2024-03-01T00:00:00Z', type: 'video' }]
    const runActor = vi.fn(run())
    const found = await searchYouTubeClips({ topic: 'Garry Tan talk at Y Combinator', sinceHours: null, sink, now: new Date('2026-10-15T00:00:00Z'), runActor: runActor as never, readDataset: async () => items })
    expect(found.map((c) => c.postUrl)).toEqual(['https://www.youtube.com/watch?v=OLDOLDOLD01'])
    expect((runActor.mock.calls[0] as unknown[])[1]).not.toHaveProperty('dateFilter')
  })

  it('a search that could not run finds nothing', async () => {
    expect(await searchYouTubeClips({ topic: 'Muse', sinceHours: 168, sink, runActor: (async () => { throw new Error('down') }) as never })).toEqual([])
  })
})

describe('YouTube links', () => {
  it('one video\'s id from any link to it; never a playlist or a channel', () => {
    expect(youtubeVideoId('https://www.youtube.com/watch?v=BB49x_uMlGA&list=PLx&index=3')).toBe('BB49x_uMlGA')
    expect(youtubeVideoId('https://www.youtube.com/watch?feature=share&v=BB49x_uMlGA')).toBe('BB49x_uMlGA')
    expect(youtubeVideoId('https://youtu.be/BB49x_uMlGA')).toBe('BB49x_uMlGA')
    expect(youtubeVideoId('https://m.youtube.com/shorts/yD4hVSRanuY')).toBe('yD4hVSRanuY')
    expect(youtubeVideoId('https://www.youtube.com/@MuseMeta')).toBeNull()
    expect(youtubeVideoId('https://www.youtube.com/playlist?list=PLx')).toBeNull()
    expect(youtubeVideoId('https://evil.com/watch?v=BB49x_uMlGA')).toBeNull()
  })

  it('never pays for a clip the watch step would refuse as too short', () => {
    expect(YOUTUBE_CLIP_MIN_SECONDS).toBe(REEL_MIN_SOURCE_SECONDS)
  })
})

describe('YouTube download', () => {
  it('reads the file address from the downloader\'s printed dict (13 Oct)', () => {
    expect(downloadedFileUrl("{'url': 'https://api.apify.com/v2/key-value-stores/3CJ/records/BB49x_uMlGA.mp4?signature=X1y'}")).toBe('https://api.apify.com/v2/key-value-stores/3CJ/records/BB49x_uMlGA.mp4?signature=X1y')
    expect(downloadedFileUrl({ url: 'https://api.apify.com/a.mp4' })).toBe('https://api.apify.com/a.mp4')
    expect(downloadedFileUrl('nothing')).toBeNull()
  })

  it('downloads only from the Apify store, with the run capped at a few minutes of video', async () => {
    const runActor = vi.fn(run())
    const done = await downloadYouTubeClip('https://www.youtube.com/shorts/yD4hVSRanuY?feature=share', {
      destPath: '/tmp/x.mp4', maxBytes: 1e8, sink, runActor: runActor as never, waitMs: 60_000,
      readDataset: async () => [{ status: 'succeeded', output: "{'url': 'https://api.apify.com/v2/key-value-stores/a/records/b.mp4?signature=s'}", durationSeconds: '58' }],
    })
    expect(done).toMatchObject({ ok: true, durationSeconds: 58, runId: 'run-1' })
    expect(runActor.mock.calls[0][1]).toEqual({ startUrls: ['https://www.youtube.com/watch?v=yD4hVSRanuY'], quality: '720' })
    // The run waits only as long as the caller's slot allows, and is capped at 3 minutes of video.
    expect(runActor.mock.calls[0][2]).toMatchObject({ waitMs: 60_000, timeoutSecs: 70, maxChargeUsd: 0.09, memoryMbytes: 1024 })
    expect(download.mock.calls[0][1]).toMatchObject({ allowHostSuffixes: ['api.apify.com'] })
  })

  it('refuses a link that is not one YouTube video, and a run that handed nothing over', async () => {
    expect(await downloadYouTubeClip('https://www.youtube.com/@MuseMeta', { destPath: '/tmp/x', maxBytes: 1, runActor: run() as never })).toMatchObject({ ok: false, code: 'unavailable' })
    expect(await downloadYouTubeClip('https://www.youtube.com/watch?v=BB49x_uMlGA', { destPath: '/tmp/x', maxBytes: 1, runActor: run() as never, readDataset: async () => [{ status: 'failed', error: 'C001' }] }))
      .toMatchObject({ ok: false, code: 'unavailable', runId: 'run-1' })
  })
})

describe('Andre, 15 Oct — a pasted YouTube Short', () => {
  it('is told from other YouTube links', () => {
    expect(isYouTubeShortUrl('https://www.youtube.com/shorts/yD4hVSRanuY')).toBe(true)
    expect(isYouTubeShortUrl('https://youtube.com/shorts/yD4hVSRanuY?feature=share')).toBe(true)
    expect(isYouTubeShortUrl('https://youtu.be/eRrc1pUY5oU')).toBe(false)
    expect(isYouTubeShortUrl('https://www.youtube.com/watch?v=eRrc1pUY5oU')).toBe(false)
  })

  it('is credited to the @handle YouTube names for its channel; none when it names no handle', async () => {
    const reply = (body: unknown, ok = true) => vi.fn(async () => new Response(JSON.stringify(body), { status: ok ? 200 : 404 }))
    const named = reply({ author_name: 'Y Combinator', author_url: 'https://www.youtube.com/@ycombinator' })
    expect(await youtubeChannelHandle('https://www.youtube.com/shorts/abcdefg', named as never)).toBe('@ycombinator')
    expect(String((named.mock.calls[0] as unknown[])[0])).toMatch(/^https:\/\/www\.youtube\.com\/oembed\?format=json&url=https%3A%2F%2Fwww\.youtube\.com%2Fshorts%2Fabcdefg$/)
    expect(await youtubeChannelHandle('x', reply({ author_url: 'https://www.youtube.com/channel/UC123' }) as never)).toBeNull()
    expect(await youtubeChannelHandle('x', reply({}, false) as never)).toBeNull()
    // Its title too: what a pasted long video's moment is cut for when the operator named no story.
    expect(await youtubeOEmbed('x', reply({ title: ' Garry Tan: Own Your Intelligence ', author_url: 'https://www.youtube.com/@ycombinator' }) as never)).toEqual({ handle: '@ycombinator', title: 'Garry Tan: Own Your Intelligence' })
  })
})
