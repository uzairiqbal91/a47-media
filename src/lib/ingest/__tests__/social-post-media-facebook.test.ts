/**
 * ENG-773 — Facebook posts and videos, through two Apify actors.
 *
 * Every row here is a RECORDING (2026-09-21): `fixtures/facebook-post.json` is NASA's Moon-night
 * post from `apify/facebook-posts-scraper`; `fixtures/facebook-reel-post.json` is what the SAME
 * actor returns for a reel url (text + video id, no playable url); `fixtures/facebook-video-download.json`
 * is `easyapi/facebook-video-download` on that reel (HD/SD MP4 on fbcdn.net, duration in ms).
 *
 * Properties pinned: the url classifier's accept/refuse table (posts AND videos are claimed, a page
 * is not); a post resolves to caption + photos in the Instagram shape; a photo post pasted to the
 * watch path is refused BEFORE the video actor's start fee; a reel is fetched from the video actor,
 * downloaded only from fbcdn.net, and captioned from the posts actor afterwards; spend is recorded
 * before rows are judged; an unsettled run is escalated, never called a failure.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const runMock = vi.fn()
const itemsMock = vi.fn()
vi.mock('@/lib/ingest/apify', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/apify')>()
  return {
    ...actual,
    isApifyConfigured: () => true,
    runActorBounded: (...a: unknown[]) => runMock(...a),
    fetchDatasetItems: (...a: unknown[]) => itemsMock(...a),
  }
})
const downloadMock = vi.fn()
vi.mock('@/lib/net/download-bounded-video', () => ({
  downloadBoundedVideo: (...a: unknown[]) => downloadMock(...a),
}))
const opsAlertMock = vi.fn(async (..._a: unknown[]) => ({ ok: true }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: (...a: unknown[]) => opsAlertMock(...a) }))
const costMock = vi.fn(async (..._a: unknown[]) => undefined)
vi.mock('@/lib/clip-reel/fetch-instagram-clip', async (orig) => {
  const actual = await orig<typeof import('@/lib/clip-reel/fetch-instagram-clip')>()
  return { ...actual, recordApifyCost: (...a: unknown[]) => costMock(...a) }
})
const monidMock = vi.fn(async (..._args: unknown[]): Promise<unknown> => null)
vi.mock('@/lib/ingest/monid-run', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/monid-run')>()
  return { ...actual, runMonidJson: (...a: unknown[]) => monidMock(...a) }
})

import {
  acquireSocialVideo,
  classifyWatchUrl,
  fetchFacebookPost,
  fetchFacebookVideo,
  FACEBOOK_MEDIA_HOST_SUFFIXES,
  FACEBOOK_POST_ACTOR,
  FACEBOOK_VIDEO_ACTOR,
  FACEBOOK_VIDEO_MAX_CHARGE_USD,
  FACEBOOK_VIDEO_MEMORY_MBYTES,
  isFacebookHost,
  isFacebookPostUrl,
  isFacebookVideoUrl,
  isResolvableSocialPost,
  parseFacebookPostItem,
  facebookCaptionFromSrt,
  genericFbcdnVideoUrl,
  parseFacebookVideoItem,
  resolveSocialPostMedia,
} from '@/lib/ingest/social-post-media'
import { TOOL_OUTPUT_SCHEMAS, TOOL_SAFE_OUTPUT_CONTRACTS } from '@/lib/agent/tool-output-contracts'

const fixture = (name: string) => JSON.parse(readFileSync(join(process.cwd(), 'src/lib/ingest/__tests__/fixtures', name), 'utf8')) as unknown
const POST_ROW = fixture('facebook-post.json')
const REEL_ROW = fixture('facebook-reel-post.json')
const VIDEO_ROW = fixture('facebook-video-download.json')

const POST = 'https://www.facebook.com/NASA/posts/pfbid02ysmQKDUFAPT3a753WjmadFSC7K5YXiQnsNPopUdzmrV9BqiCuVXKRiZa6Ad75Qptl'
const REEL = 'https://www.facebook.com/reel/1762614364778936'
const RUN = { status: 'SUCCEEDED', datasetId: 'ds-fb', costUsd: 0.006, runId: 'run-fb' }
const SINK = { service: {} as never, workspaceId: 'ws-1', actorUserId: 'user-1' }

beforeEach(() => {
  vi.clearAllMocks()
  runMock.mockResolvedValue(RUN)
  itemsMock.mockResolvedValue([POST_ROW])
  downloadMock.mockResolvedValue({ ok: true, path: '/tmp/x/source.mp4', bytes: 12_345 })
})

describe('which Facebook links are which', () => {
  it.each([
    [POST, 'post'],
    ['https://www.facebook.com/NASA/posts/its-not-just-a-phase-artemis-ii-astronauts-captured-these-views-as-the-orion-spa/1496810351814336/', 'post'],
    ['https://www.facebook.com/share/p/1AbCdEf/', 'post'],
    [REEL, 'video'],
    ['https://www.facebook.com/NASA/videos/1762614364778936/', 'video'],
    ['https://www.facebook.com/watch?v=1762614364778936', 'video'],
    ['https://www.facebook.com/share/r/1AbCdEf/', 'video'],
    ['https://m.facebook.com/reel/1762614364778936', 'video'],
  ])('%s is a %s', (url, kind) => {
    expect(isFacebookHost(url)).toBe(true)
    expect(isFacebookPostUrl(url)).toBe(kind === 'post')
    expect(isFacebookVideoUrl(url)).toBe(kind === 'video')
    // Resolvable as a post only when it is one; the watch classifier claims BOTH (the research
    // reader re-routes a post, the watch path refuses it by name before any spend).
    expect(isResolvableSocialPost(url)).toBe(kind === 'post')
    const target = classifyWatchUrl(url)
    expect(target.ok).toBe(true)
    if (target.ok) expect(target.platform).toBe('facebook')
  })

  it.each([
    'https://www.facebook.com/NASA',
    'https://www.facebook.com/groups/spacefans/',
    'https://www.facebook.com/watch/?ref=x',
    'https://facebook.com.evil.example/reel/1',
    'https://fb.watch/abc123/',
  ])('%s is neither a post nor a video', (url) => {
    expect(isFacebookPostUrl(url)).toBe(false)
    expect(isFacebookVideoUrl(url)).toBe(false)
    expect(isResolvableSocialPost(url)).toBe(false)
    expect(classifyWatchUrl(url).ok).toBe(false)
  })
})

describe('parseFacebookPostItem', () => {
  it('reads text, page, time and the photos off the recorded post row', () => {
    const post = parseFacebookPostItem(POST_ROW, POST)
    expect(post?.text).toMatch(/^No matter where you are, we all see the same Moon/)
    expect(post?.pageName).toBe('NASA')
    expect(post?.postedAt).toBe('2026-09-18T14:22:15.000Z')
    expect(post?.images).toHaveLength(1)
    expect(post?.images[0]).toMatch(/^https:\/\/scontent-mia3-1\.xx\.fbcdn\.net\//)
    expect(post?.hasVideo).toBe(false)
    expect(post?.postUrl).toBe(POST)
  })
  it('a reel row is text + a video id and NO photo (the posts actor cannot play it)', () => {
    const post = parseFacebookPostItem(REEL_ROW, REEL)
    expect(post?.text).toMatch(/^The month of September brings a new season/)
    expect(post?.hasVideo).toBe(true)
    expect(post?.images).toEqual([])
    expect(post?.pageName).toBe('NASA')
    expect(post?.postedAt).toMatch(/^2026-/)
  })
  it('an empty or foreign row is nothing', () => {
    expect(parseFacebookPostItem(null, POST)).toBeNull()
    expect(parseFacebookPostItem({ likes: 3 }, POST)).toBeNull()
  })
})

describe('resolveSocialPostMedia — a Facebook post in the Instagram shape', () => {
  it('runs the posts actor once (bounded, capped), records the spend, and yields caption + photo', async () => {
    const media = await resolveSocialPostMedia(POST, SINK)
    expect(media).toMatchObject({ kind: 'image', caption: expect.stringMatching(/same Moon/), authorHandle: 'NASA', postedAt: '2026-09-18T14:22:15.000Z' })
    expect(media?.slides).toHaveLength(1)
    expect(runMock).toHaveBeenCalledTimes(1)
    const [actor, input, opts] = runMock.mock.calls[0] as [string, Record<string, unknown>, Record<string, unknown>]
    expect(actor).toBe(FACEBOOK_POST_ACTOR)
    expect(input).toEqual({ startUrls: [{ url: POST }], resultsLimit: 1, captionText: true })
    expect(opts.maxChargeUsd).toBe(0.05)
    expect(costMock).toHaveBeenCalledWith(SINK, RUN, 'facebook_post_fetch')
  })
  it('a reel url is not a resolvable post: nothing runs, nothing is charged', async () => {
    expect(await resolveSocialPostMedia(REEL, SINK)).toBeNull()
    expect(runMock).not.toHaveBeenCalled()
    expect(costMock).not.toHaveBeenCalled()
  })
  it('a text-only photo-less post still returns the caption (ENG-1118)', async () => {
    itemsMock.mockResolvedValueOnce([{
      text: 'Hello from NASA with no photo.',
      pageName: 'NASA',
      media: [],
      time: '2026-09-18T14:22:15.000Z',
    }])
    const media = await resolveSocialPostMedia(POST, SINK)
    expect(media).toMatchObject({
      caption: 'Hello from NASA with no photo.',
      imageUrl: '',
      authorHandle: 'NASA',
      slides: [],
      kind: 'image',
    })
  })

  it('a post row that turns out to be a video still returns the caption (ENG-1118)', async () => {
    itemsMock.mockResolvedValueOnce([REEL_ROW])
    const media = await resolveSocialPostMedia(POST, SINK)
    expect(media).toMatchObject({
      caption: expect.stringMatching(/September/),
      imageUrl: '',
      kind: 'video',
      authorHandle: 'NASA',
    })
    expect(costMock).toHaveBeenCalledTimes(1)
    expect(monidMock).not.toHaveBeenCalled()
  })

  it('a junk one-word caption like Saya is skipped in favour of English SRT or the title', () => {
    const post = parseFacebookPostItem({
      __typename: 'Video',
      videoId: '1496810351814336',
      text: 'Saya',
      postTitle: 'Artemis II lunar flyby images',
      pageName: 'NASA',
      preferred_thumbnail: { image: { uri: 'https://scontent.xx.fbcdn.net/thumb.jpg' } },
      video_available_captions_locales: [
        { locale: 'id_ID', captions_text: '1\n00:00:00,000 --> 00:00:01,000\nSaya\n' },
        { locale: 'en_US', captions_text: '1\n00:00:00,000 --> 00:00:02,000\nThe Moon as seen from Orion\n' },
      ],
    }, POST)
    expect(post?.text).toBe('The Moon as seen from Orion')
  })

  it('keeps Facebook CDN photos and drops page URLs and lookalike hosts', () => {
    const post = parseFacebookPostItem({
      text: 'A caption long enough to count',
      media: [
        { photo_image: { uri: 'https://www.facebook.com/nasa/posts/1' } },
        { photo_image: { uri: 'https://notfbcdn.net/evil.jpg' } },
        { photo_image: { uri: 'https://scontent.xx.fbcdn.net/ok.jpg' } },
        { thumbnail: 'http://scontent.xx.fbcdn.net/insecure.jpg' },
      ],
      preferred_thumbnail: { image: { uri: 'https://fbcdn.net/exact.jpg' } },
    }, POST)
    expect(post?.images).toEqual([
      'https://scontent.xx.fbcdn.net/ok.jpg',
      'https://fbcdn.net/exact.jpg',
    ])
  })

  it('a comments-scraper row is not treated as the post', () => {
    expect(parseFacebookPostItem({
      commentUrl: 'https://www.facebook.com/nasa/posts/1?comment_id=2',
      commentId: '2',
      text: 'Saya',
      pageName: 'Someone',
    }, POST)).toBeNull()
  })

  it('a Video /posts/ row with a thumbnail and SRT caption is readable', () => {
    const spoken = facebookCaptionFromSrt('1\n00:00:00,000 --> 00:00:02,000\nHello Moon\n')
    expect(spoken).toBe('Hello Moon')
    const post = parseFacebookPostItem({
      __typename: 'Video',
      videoId: '1496810351814336',
      postTitle: 'Artemis views',
      pageName: 'NASA',
      publish_time: 1758200000,
      preferred_thumbnail: { image: { uri: 'https://scontent.xx.fbcdn.net/thumb.jpg' } },
      video_available_captions_locales: [{ captions_text: '1\n00:00:00,000 --> 00:00:01,000\nHello Moon\n' }],
    }, POST)
    expect(post).toMatchObject({
      text: 'Hello Moon',
      pageName: 'NASA',
      hasVideo: true,
      images: ['https://scontent.xx.fbcdn.net/thumb.jpg'],
      spokenCaptions: 'Hello Moon',
    })
  })

  it('ENG-1930: keeps the spoken subtitles beside a written caption, in the post\'s language', () => {
    const post = parseFacebookPostItem({
      text: 'How the crew will fly to the moon and back',
      videoId: '1',
      video_available_captions_locales: [
        { locale: 'id_ID', captions_text: '1\n00:00:00,000 --> 00:00:01,000\nKomandan Reid Wiseman\n' },
        { locale: 'en_US', captions_text: '1\n00:00:00,000 --> 00:00:02,000\nCommander Reid Wiseman leads the crew\n' },
      ],
    }, POST)
    expect(post?.text).toBe('How the crew will fly to the moon and back')
    expect(post?.spokenCaptions).toBe('Commander Reid Wiseman leads the crew')
    // Two tracks and a post we cannot place: no English translation is used as the hint.
    const foreign = parseFacebookPostItem({
      text: 'Komandan Reid Wiseman',
      videoId: '1',
      video_available_captions_locales: [
        { locale: 'id_ID', captions_text: '1\n00:00:00,000 --> 00:00:01,000\nKomandan Reid Wiseman\n' },
        { locale: 'en_US', captions_text: '1\n00:00:00,000 --> 00:00:02,000\nCommander Reid Wiseman leads the crew\n' },
      ],
    }, POST)
    expect(foreign?.spokenCaptions).toBeUndefined()
    expect(parseFacebookPostItem({ text: 'A post with no subtitles at all', videoId: '1' }, POST)?.spokenCaptions).toBeUndefined()
  })

  it('a failed Apify run falls through to Monid', async () => {
    runMock.mockResolvedValueOnce({ ...RUN, status: 'FAILED', datasetId: null })
    monidMock.mockResolvedValueOnce({
      text: 'From Monid',
      pageName: 'NASA',
      media: [{ photo_image: { uri: 'https://scontent.xx.fbcdn.net/p.jpg' } }],
    })
    const media = await resolveSocialPostMedia(POST, SINK)
    expect(media).toMatchObject({ caption: 'From Monid', imageUrl: 'https://scontent.xx.fbcdn.net/p.jpg', authorHandle: 'NASA' })
  })
  it('a failed run is null, never a throw', async () => {
    runMock.mockResolvedValueOnce({ ...RUN, status: 'FAILED', datasetId: null })
    expect(await resolveSocialPostMedia(POST, SINK)).toBeNull()
    expect(costMock).toHaveBeenCalledTimes(1)
  })
})

describe('parseFacebookVideoItem', () => {
  it('picks the HD MP4, moves it to the generic CDN host, converts duration ms → s, and drops the placeholder title', () => {
    const v = parseFacebookVideoItem(VIDEO_ROW)
    // The recorded row names an ISP cache node (`video.fhan3-4.fna.fbcdn.net`) that a cloud network
    // cannot reach; the same signed path on the generic host serves the same bytes.
    expect(v?.videoUrl).toMatch(/^https:\/\/video\.xx\.fbcdn\.net\/o1\/v\/t2\/f2\/m366\/.*\.mp4\?sig=trimmed$/)
    expect(v?.durationSeconds).toBe(192)
    expect(v?.title).toBeUndefined() // "- Facebook Reel" is not a caption
  })
  it('a row with only audio, or no medias, is nothing', () => {
    expect(parseFacebookVideoItem({ result: { medias: [{ url: 'https://x.fbcdn.net/a.mp3', type: 'audio' }] } })).toBeNull()
    expect(parseFacebookVideoItem({ result: {} })).toBeNull()
  })
})

describe('genericFbcdnVideoUrl', () => {
  it.each([
    ['https://video.fsgn5-6.fna.fbcdn.net/o1/v/t2/f2/m366/AQM.mp4?_nc_cat=106&oh=abc', 'https://video.xx.fbcdn.net/o1/v/t2/f2/m366/AQM.mp4?_nc_cat=106&oh=abc'],
    ['https://scontent.fkul10-1.fna.fbcdn.net/v/x.mp4?a=1', 'https://video.xx.fbcdn.net/v/x.mp4?a=1'],
    ['https://video.xx.fbcdn.net/v/x.mp4?a=1', 'https://video.xx.fbcdn.net/v/x.mp4?a=1'],
    ['https://api.apify.com/v2/key-value-stores/x/records/y', 'https://api.apify.com/v2/key-value-stores/x/records/y'],
    ['not a url', 'not a url'],
  ])('%s → %s', (input, expected) => {
    expect(genericFbcdnVideoUrl(input)).toBe(expected)
  })
})

describe('fetchFacebookVideo', () => {
  it('runs the video actor once under its own cap and records the spend before judging rows', async () => {
    itemsMock.mockResolvedValueOnce([VIDEO_ROW])
    const r = await fetchFacebookVideo(REEL, SINK)
    expect(r.ok).toBe(true)
    const [actor, input, opts] = runMock.mock.calls[0] as [string, Record<string, unknown>, Record<string, unknown>]
    expect(actor).toBe(FACEBOOK_VIDEO_ACTOR)
    expect(input).toEqual({ url: REEL })
    expect(opts.maxChargeUsd).toBe(FACEBOOK_VIDEO_MAX_CHARGE_USD)
    expect(FACEBOOK_VIDEO_MAX_CHARGE_USD).toBeGreaterThan(0.1) // a $0.10 cap aborted the probe after its row existed
    // ENG-791 — the start fee is per GB; at the 2 GB default every watch paid it twice. 1 GB was
    // probed with the NASA reel (SUCCEEDED, 3 media rows, $0.090) and the cap holds above $0.093.
    expect(opts.memoryMbytes).toBe(FACEBOOK_VIDEO_MEMORY_MBYTES)
    expect(FACEBOOK_VIDEO_MEMORY_MBYTES).toBe(1_024)
    expect(FACEBOOK_VIDEO_MAX_CHARGE_USD).toBeGreaterThan(0.093)
    expect(costMock).toHaveBeenCalledWith(SINK, RUN, 'facebook_video_fetch')
  })
  it('an unsettled run is escalated with the refund-already-done wording, and reported as indeterminate', async () => {
    runMock.mockResolvedValueOnce({ ...RUN, status: 'RUNNING', indeterminate: true })
    const r = await fetchFacebookVideo(REEL, SINK)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('indeterminate')
    expect(opsAlertMock).toHaveBeenCalledTimes(1)
    const [, report] = opsAlertMock.mock.calls[0] as [unknown, { kind: string; message: string }]
    expect(report.kind).toBe('facebook_fetch_indeterminate')
    expect(report.message).toMatch(/credits were already refunded/)
  })
  it('a run with no usable row is unavailable, a failed run a vendor error', async () => {
    itemsMock.mockResolvedValueOnce([])
    const a = await fetchFacebookVideo(REEL, SINK)
    expect(a.ok).toBe(false)
    if (!a.ok) expect(a.code).toBe('unavailable')
    runMock.mockResolvedValueOnce({ ...RUN, status: 'ABORTED', datasetId: null })
    const b = await fetchFacebookVideo(REEL, SINK)
    expect(b.ok).toBe(false)
    if (!b.ok) expect(b.code).toBe('vendor_error')
  })
})

describe('acquireSocialVideo — Facebook', () => {
  const target = { ok: true as const, platform: 'facebook' as const, url: REEL }
  const options = { destDir: '/tmp/x', maxBytes: 100_000_000, sink: SINK }

  it('a reel: video actor → fbcdn-only download → posts actor for caption, page and time', async () => {
    itemsMock.mockResolvedValueOnce([VIDEO_ROW]).mockResolvedValueOnce([REEL_ROW])
    const acquired = await acquireSocialVideo(target, options)
    expect(acquired.ok).toBe(true)
    if (!acquired.ok) return
    expect(acquired.platform).toBe('facebook')
    expect(acquired.sourceUrl).toBe(REEL)
    expect(acquired.caption).toMatch(/^The month of September/)
    expect(acquired.authorHandle).toBe('NASA')
    expect(acquired.durationSeconds).toBe(192)
    expect(acquired.postedAt).toMatch(/^2026-/)
    expect(runMock.mock.calls.map((c) => c[0])).toEqual([FACEBOOK_VIDEO_ACTOR, FACEBOOK_POST_ACTOR])
    const [url, opts] = downloadMock.mock.calls[0] as [string, { allowHostSuffixes: readonly string[]; connectTimeIpCheck: boolean }]
    expect(url).toMatch(/fbcdn\.net/)
    expect(opts.allowHostSuffixes).toBe(FACEBOOK_MEDIA_HOST_SUFFIXES)
    expect(opts.connectTimeIpCheck).toBe(true)
  })

  it('ENG-1930: the post\'s spoken subtitles become the watch\'s caption hint; none, no hint', async () => {
    const subtitled = { ...(REEL_ROW as Record<string, unknown>), video_available_captions_locales: [{ locale: 'en_US', captions_text: '1\n00:00:00,000 --> 00:00:02,000\nAdministrator Sean Duffy said 2027\n' }] }
    itemsMock.mockResolvedValueOnce([VIDEO_ROW]).mockResolvedValueOnce([subtitled])
    const acquired = await acquireSocialVideo(target, options)
    expect(acquired.ok && acquired.seedTranscript).toBe('Administrator Sean Duffy said 2027')

    itemsMock.mockResolvedValueOnce([VIDEO_ROW]).mockResolvedValueOnce([REEL_ROW])
    const plain = await acquireSocialVideo(target, options)
    expect(plain.ok).toBe(true)
    if (plain.ok) expect(plain.seedTranscript).toBeUndefined()
  })

  it('a photo post pasted to the watch path is refused by name BEFORE the video actor runs', async () => {
    const acquired = await acquireSocialVideo({ ...target, url: POST }, options)
    expect(acquired.ok).toBe(false)
    if (!acquired.ok) {
      expect(acquired.code).toBe('unsupported_post')
      expect(acquired.reason).toMatch(/photo or text post, not a video/)
    }
    expect(runMock.mock.calls.map((c) => c[0])).toEqual([FACEBOOK_POST_ACTOR])
  })

  it('the caption survives when the posts actor fails afterwards (fail-open), and a download over the cap is too_large', async () => {
    itemsMock.mockResolvedValueOnce([VIDEO_ROW])
    runMock.mockResolvedValueOnce(RUN).mockResolvedValueOnce({ ...RUN, status: 'FAILED', datasetId: null })
    const acquired = await acquireSocialVideo(target, options)
    expect(acquired.ok).toBe(true)
    if (acquired.ok) expect(acquired.caption).toBeUndefined()

    itemsMock.mockResolvedValueOnce([VIDEO_ROW])
    downloadMock.mockResolvedValueOnce({ ok: false, reason: 'Video exceeds the size limit.' })
    const big = await acquireSocialVideo(target, options)
    expect(big.ok).toBe(false)
    if (!big.ok) expect(big.code).toBe('too_large')
  })
})

describe('the watch_video output contract accepts a Facebook result in BOTH layers', () => {
  const result = { success: true, data: { transcript: 't', breakdown: 'b', source_url: REEL, platform: 'facebook', model: 'm', note: 'n' } }
  it('loose layer', () => {
    expect(TOOL_OUTPUT_SCHEMAS.watch_video.safeParse(result).success).toBe(true)
  })
  it('safe layer keeps the platform (a paid watch whose result fails this parse is refused after the charge)', () => {
    const parsed = TOOL_SAFE_OUTPUT_CONTRACTS.watch_video.safeOutputSchema.safeParse(result)
    expect(parsed.success).toBe(true)
    if (parsed.success) expect((parsed.data as { data: { platform?: string } }).data.platform).toBe('facebook')
  })
})
