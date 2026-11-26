/**
 * ENG-83 — `watch_video` on a TikTok or Instagram link: acquire → (shrink) → analyze as bytes,
 * one charge, refund on any definite failure, and a per-turn ceiling.
 *
 * Acquisition and the model call are mocked at their module seams; the executor's own decisions —
 * classify before spend, count before charge, read the file for the inline path, dynamic-import the
 * shrink path, clean the temp dir, refund on failure — run for real.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// ENG-1144 — charges go to the workspace's billing account, never the acting human.
vi.mock('@/lib/usage/workspace-payer', async (importOriginal) =>
  (await import('@/lib/usage/__tests__/payer-test-double')).clientPaysDouble(await importOriginal()))
import { mkdtemp, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

const acquireMock = vi.fn()
const youtubeTranscriptMock = vi.fn(async (..._args: unknown[]): Promise<unknown> => null)
const facebookPostMock = vi.fn(async (..._args: unknown[]): Promise<unknown> => null)
const facebookPostMonidMock = vi.fn(async (..._args: unknown[]): Promise<unknown> => null)
vi.mock('@/lib/ingest/social-post-media', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/social-post-media')>()
  return {
    ...actual,
    acquireSocialVideo: (...a: unknown[]) => acquireMock(...a),
    fetchYouTubeTranscriptViaMonid: (...a: unknown[]) => youtubeTranscriptMock(...a),
    fetchFacebookPost: (...a: unknown[]) => facebookPostMock(...a),
    fetchFacebookPostViaMonid: (...a: unknown[]) => facebookPostMonidMock(...a),
  }
})
// ENG-1924 — the free X post read that runs before the charge.
const readXPostMock = vi.fn()
vi.mock('@/lib/ingest/x-video', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/x-video')>()
  return { ...actual, readXPost: (...a: unknown[]) => readXPostMock(...a) }
})
const bytesMock = vi.fn()
const youtubeMock = vi.fn()
vi.mock('@/lib/agent/watch-video', async (orig) => {
  const actual = await orig<typeof import('@/lib/agent/watch-video')>()
  return {
    ...actual,
    analyzeVideoBytes: (...a: unknown[]) => bytesMock(...a),
    analyzeYouTubeVideo: (...a: unknown[]) => youtubeMock(...a),
  }
})
const prepareMock = vi.fn()
// ENG-1926 — a small clip is probed for length, HDR and no-audio in one read (`probeForWatch`).
const probeMock = vi.fn(async (..._a: unknown[]): Promise<{ durationSeconds: number | null; hdr: unknown; noAudioTrack: boolean }> => ({ durationSeconds: 56, hdr: null, noAudioTrack: false }))
vi.mock('@/lib/agent/prepare-video', () => ({
  prepareVideoForAnalysis: (...a: unknown[]) => prepareMock(...a),
  probeForWatch: (...a: unknown[]) => probeMock(...a),
}))
// ENG-778 — never touch youtube.com from a unit test; "length unknown" keeps the old path.
vi.mock('@/lib/ingest/youtube-metadata', () => ({ fetchYouTubeVideoInfo: async () => null }))
// ENG-1930 — the YouTube caption read for the hint; "no captions" by default.
const captionReadMock = vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ ok: false, failed: { ok: false, code: 'unavailable', reason: 'none' } }))
vi.mock('@/lib/ingest/youtube-moment', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/youtube-moment')>()
  return { ...actual, readYouTubeTranscript: (...a: unknown[]) => captionReadMock(...a) }
})
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', async (orig) => {
  const actual = await orig<typeof import('@/lib/agent/tool-policy')>()
  return { ...actual, assertToolEnabled: vi.fn(async () => {}) }
})

import { executeAgentTool, createTurnUrlState, type AgentToolContext } from '@/lib/agent/agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { MAX_WATCH_VIDEO_PER_TURN, SHRINK_ABOVE_BYTES, WatchVideoError, WATCH_VIDEO_CREDIT_COST } from '@/lib/agent/watch-video'
import { WATCH_VIDEO_NOT_WATCHED_CREDIT_COST } from '@/lib/agent/tool-costs'
import { CAPTION_HINT_OPERATION } from '@/lib/agent/watch-video-run'
import { fenceWatchText } from '@/lib/agent/watch-result-fence'
import type { SupabaseClient } from '@supabase/supabase-js'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'
const TIKTOK = 'https://www.tiktok.com/@tiktok/video/7680721699171601694'
const REEL = 'https://www.instagram.com/reel/DVBOpRPgc9Q/'
const FB_REEL = 'https://www.facebook.com/reel/1493702255483930'
const ANALYSIS = {
  transcript: 'Hi, it is Katy Perry, and something amazing has been happening.',
  breakdown: '## BREAKDOWN\n**Hook:** a celebrity to camera.\n**Overall:** a platform promo.',
  raw: 'x',
  model: 'google/gemini-3.8-flash',
}

let callLog: string[]
let refundAmounts: number[]
let client: SupabaseClient
let scratch: string

function makeClient(opts?: { insufficientCredits?: boolean }) {
  return {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      callLog.push(`rpc:${fn}`)
      if (fn === 'refund_credits') refundAmounts.push(args.p_amount as number)
      if (fn === 'deduct_credits') {
        if (opts?.insufficientCredits) return { data: null, error: { message: 'Insufficient credits' } }
        if (args.p_amount !== WATCH_VIDEO_CREDIT_COST) throw new Error(`unexpected amount ${args.p_amount}`)
      }
      return { data: null, error: null }
    },
    from: () => ({ insert: async () => ({ error: null }) }),
  } as unknown as SupabaseClient
}

async function acquiredFile(bytes: number, extra: Record<string, unknown> = {}) {
  const path = join(scratch, `source-${Math.random().toString(36).slice(2)}.mp4`)
  await writeFile(path, Buffer.alloc(bytes, 1))
  return {
    ok: true,
    platform: 'tiktok',
    path,
    bytes,
    sourceUrl: TIKTOK,
    authorHandle: '@tiktok',
    caption: 'Something amazing',
    durationSeconds: 56,
    seedTranscript: 'WEBVTT\n\n00:00:00.000 --> 00:00:01.100\nHi, it is Katy Perry,',
    ...extra,
  }
}

beforeEach(async () => {
  vi.clearAllMocks()
  callLog = []
  refundAmounts = []
  client = makeClient()
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client, actorUserId: USER, workspaceId: WS, via: 'owner' } as never)
  bytesMock.mockResolvedValue(ANALYSIS)
  youtubeMock.mockResolvedValue(ANALYSIS)
  prepareMock.mockResolvedValue({ bytes: Buffer.alloc(512, 2), durationSeconds: 56, cutAtLimit: false })
  scratch = await mkdtemp(join(tmpdir(), 'a47-watch-social-test-'))
})

describe('TikTok: acquire, then watch as bytes', () => {
  it('charges once, reads the file inline when small, passes the captions seed, and reports the platform facts', async () => {
    acquireMock.mockResolvedValueOnce(await acquiredFile(2048))
    const ctx: AgentToolContext = { urls: createTurnUrlState(`watch ${TIKTOK}`) }
    const res = await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client, null, ctx)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.platform).toBe('tiktok')
    expect(data.author).toBe('@tiktok')
    expect(data.caption).toBe(fenceWatchText('caption', 'Something amazing'))
    expect(data.duration_seconds).toBe(56)
    expect(data.source_url).toBe(TIKTOK)
    expect(data.model).toBe('google/gemini-3.8-flash')
    expect(data.transcript).toContain('Katy Perry')

    // Acquisition was scoped to the workspace and capped at the source limit.
    const [target, opts] = acquireMock.mock.calls[0] as [Record<string, unknown>, Record<string, unknown>]
    expect(target).toMatchObject({ platform: 'tiktok', url: TIKTOK })
    expect(opts.maxBytes).toBe(200 * 1024 * 1024)
    expect((opts.sink as Record<string, unknown>).workspaceId).toBe(WS)

    // Inline path: the bytes on disk went straight to the model with the seed; no ffmpeg.
    expect(prepareMock).not.toHaveBeenCalled()
    const [input] = bytesMock.mock.calls[0] as [{ bytes: Buffer; seedTranscript?: string }]
    expect(input.bytes.length).toBe(2048)
    expect(input.seedTranscript).toContain('Katy Perry')

    expect(callLog).toEqual(['rpc:deduct_credits'])
    expect(ctx.urls?.watchVideoCalls).toBe(1)
    // The pasted URL is a reference, not a source (R27).
    expect(ctx.urls?.urls.find((u) => u.url === TIKTOK)?.state).toBe('reference_routed')
    // Temp dir gone.
    expect(await readdir(scratch)).toHaveLength(1) // only our own fixture file remains
  })

  it('a small HDR source goes through the shrink too, so its colours reach the model intact (ENG-839)', async () => {
    acquireMock.mockResolvedValueOnce(await acquiredFile(2048))
    const hdr = { transfer: 'arib-std-b67', range: 'tv', primaries: 'bt2020', matrix: 'bt2020nc' }
    probeMock.mockResolvedValueOnce({ durationSeconds: 56, hdr, noAudioTrack: false })
    const res = await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client)
    expect(res.success).toBe(true)
    expect(prepareMock).toHaveBeenCalledTimes(1)
    // The probe's HDR answer travels with it, so the shrink never re-reads it as plain.
    expect(prepareMock.mock.calls[0][1]).toEqual({ hdr })
    const [input] = bytesMock.mock.calls[0] as [{ bytes: Buffer }]
    expect(input.bytes.length).toBe(512)
  })

  it('a clip with no audio track is watched as such, from the one probe it already gets (ENG-1931)', async () => {
    acquireMock.mockResolvedValueOnce(await acquiredFile(2048))
    probeMock.mockResolvedValueOnce({ durationSeconds: 56, hdr: null, noAudioTrack: true })
    const res = await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client)
    expect(res.success).toBe(true)
    expect(probeMock).toHaveBeenCalledTimes(1)
    const [input] = bytesMock.mock.calls[0] as [{ noAudioTrack?: boolean }]
    expect(input.noAudioTrack).toBe(true)
  })

  it('a clip with audio is watched exactly as before (ENG-1931)', async () => {
    acquireMock.mockResolvedValueOnce(await acquiredFile(2048))
    await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client)
    const [input] = bytesMock.mock.calls[0] as [{ noAudioTrack?: boolean }]
    expect(input.noAudioTrack).toBe(false)
  })

  it('a shrunk clip takes the no-audio answer from the shrink’s own probe, not a second one (ENG-1931)', async () => {
    acquireMock.mockResolvedValueOnce(await acquiredFile(SHRINK_ABOVE_BYTES + 1))
    prepareMock.mockResolvedValueOnce({ bytes: Buffer.alloc(512, 2), durationSeconds: 56, noAudioTrack: true })
    await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client)
    expect(probeMock).not.toHaveBeenCalled()
    const [input] = bytesMock.mock.calls[0] as [{ noAudioTrack?: boolean }]
    expect(input.noAudioTrack).toBe(true)
  })

  it('a large source goes through the ffmpeg shrink (dynamic import) before the model', async () => {
    acquireMock.mockResolvedValueOnce(await acquiredFile(SHRINK_ABOVE_BYTES + 1))
    const res = await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client)
    expect(res.success).toBe(true)
    expect(prepareMock).toHaveBeenCalledTimes(1)
    const [input] = bytesMock.mock.calls[0] as [{ bytes: Buffer }]
    expect(input.bytes.length).toBe(512) // the shrunk output, not the source
  })

  it('a source over fifteen minutes is refused after acquisition and refunded, with no model call', async () => {
    acquireMock.mockResolvedValueOnce(await acquiredFile(2048, { durationSeconds: 16 * 60 }))
    const res = await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/15 minutes/)
    expect(res.error).toMatch(/refunded/)
    expect(bytesMock).not.toHaveBeenCalled()
    expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
  })

  it.each([
    ['unavailable', 'That TikTok could not be read — it may be private, removed, or region-locked.'],
    ['unsupported_post', 'That TikTok is a photo slideshow, which the agent cannot watch yet.'],
    ['too_large', 'That clip is over the 200 MB limit.'],
    ['indeterminate', 'The TikTok lookup did not finish in time and its outcome is unknown — it has been flagged for review.'],
  ])('an acquisition failure (%s) refunds and tells the operator why', async (code, reason) => {
    acquireMock.mockResolvedValueOnce({ ok: false, code, reason })
    const res = await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toContain(reason)
    expect(res.error).toMatch(/refunded/)
    expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
    expect(bytesMock).not.toHaveBeenCalled()
  })

  it('ENG-1926: a small clip whose file runs 20 minutes is refused as too long before the model, and refunded', async () => {
    // The platform reported no length; the 2 KB file is under the shrink threshold.
    acquireMock.mockResolvedValueOnce(await acquiredFile(2048, { durationSeconds: undefined }))
    probeMock.mockRejectedValueOnce(new WatchVideoError('too_long', 'That video is 20 minutes long; the agent can watch up to 15 minutes.'))
    const res = await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/20 minutes long/)
    expect(res.error).toMatch(/refunded/)
    expect(bytesMock).not.toHaveBeenCalled()
    expect(prepareMock).not.toHaveBeenCalled()
    expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
  })

  it('ENG-1926: a small clip whose probe cannot run keeps its old inline route', async () => {
    acquireMock.mockResolvedValueOnce(await acquiredFile(2048))
    probeMock.mockRejectedValueOnce(new Error('ffmpeg binary is unavailable'))
    const res = await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client)
    expect(res.success).toBe(true)
    expect(prepareMock).not.toHaveBeenCalled()
    expect(callLog).toEqual(['rpc:deduct_credits'])
  })

  it('ENG-1926: a large clip of unreadable length cut at 15 minutes comes back partial, naming the cut', async () => {
    acquireMock.mockResolvedValueOnce(await acquiredFile(SHRINK_ABOVE_BYTES + 1, { durationSeconds: undefined }))
    prepareMock.mockResolvedValueOnce({ bytes: Buffer.alloc(512, 2), durationSeconds: null, cutAtLimit: true })
    const res = await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.partial).toBe(true)
    expect(data.note).toMatch(/^INCOMPLETE: .*first 15 minutes/)
    expect(callLog).toEqual(['rpc:deduct_credits'])
  })

  it('ENG-1926: a clip that fits needs no cut and is not partial', async () => {
    acquireMock.mockResolvedValueOnce(await acquiredFile(SHRINK_ABOVE_BYTES + 1))
    const res = await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client)
    const data = res.data as Record<string, unknown>
    expect(data.partial).toBeFalsy()
    expect(data.note).not.toMatch(/INCOMPLETE|SOUND MISSING/)
  })

  it('a model failure after acquisition refunds too', async () => {
    acquireMock.mockResolvedValueOnce(await acquiredFile(2048))
    bytesMock.mockRejectedValueOnce(new WatchVideoError('too_large', 'That video is too large to send to the model in one piece.'))
    const res = await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
  })
})

describe('Facebook reel caption fallback', () => {
  it('returns the platform caption when the video file cannot be fetched', async () => {
    acquireMock.mockResolvedValueOnce({
      ok: false,
      code: 'unavailable',
      reason: 'That Facebook video could not be read — it may be private, removed, or not a video.',
    })
    facebookPostMock.mockResolvedValueOnce({
      text: "It's not just a phase. Artemis II astronauts captured these views.",
      pageName: 'NASA',
      images: [],
      hasVideo: true,
      postUrl: FB_REEL,
    })
    const res = await executeAgentTool('watch_video', { url: FB_REEL }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.platform).toBe('facebook')
    expect(data.author).toBe('NASA')
    expect(data.caption).toMatch(/not just a phase/)
    expect(data.partial).toBe(true)
    // ENG-1925 — labelled honestly and priced as caption-only: the difference goes back.
    expect(data.partial_reason).toBe('not_watched')
    expect(data.note).toMatch(/^NOT WATCHED: The video itself was not watched\. This is the post caption only, with no visual analysis\./)
    expect(data.note).not.toMatch(/OPENING|ended before it finished/)
    expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
    expect(refundAmounts).toEqual([WATCH_VIDEO_CREDIT_COST - WATCH_VIDEO_NOT_WATCHED_CREDIT_COST])
    // Andre, 10 Nov: 21¢ is kept, so 13¢ of the 34¢ watch goes back.
    expect(WATCH_VIDEO_NOT_WATCHED_CREDIT_COST).toBe(21)
    expect(refundAmounts).toEqual([13])
    expect(bytesMock).not.toHaveBeenCalled()
  })

  it('returns the caption when Gemini cannot watch the downloaded file', async () => {
    acquireMock.mockResolvedValueOnce(await acquiredFile(2048, {
      platform: 'facebook',
      sourceUrl: FB_REEL,
      authorHandle: 'NASA',
      caption: "It's not just a phase",
      seedTranscript: undefined,
    }))
    bytesMock.mockRejectedValueOnce(new WatchVideoError('vendor_error', 'The video analysis failed.'))
    const res = await executeAgentTool('watch_video', { url: FB_REEL }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.caption).toBe(fenceWatchText('caption', "It's not just a phase"))
    expect(data.partial).toBe(true)
    expect(data.partial_reason).toBe('not_watched')
    expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
    expect(refundAmounts).toEqual([WATCH_VIDEO_CREDIT_COST - WATCH_VIDEO_NOT_WATCHED_CREDIT_COST])
  })
})

describe('Instagram reel', () => {
  it('is routed the same way, with the owner handle from the actor', async () => {
    acquireMock.mockResolvedValueOnce(await acquiredFile(4096, { platform: 'instagram', sourceUrl: REEL, authorHandle: '@a47news.ai', seedTranscript: undefined }))
    const res = await executeAgentTool('watch_video', { url: REEL }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.platform).toBe('instagram')
    expect(data.author).toBe('@a47news.ai')
    expect(data.source_url).toBe(REEL)
    expect(data.note).not.toMatch(/SOUND MISSING/)
  })

  it('ENG-1926: a reel whose separate sound could not be joined says the sound is missing, not that the video is silent', async () => {
    acquireMock.mockResolvedValueOnce(await acquiredFile(4096, { platform: 'instagram', sourceUrl: REEL, seedTranscript: undefined, soundMissing: true }))
    bytesMock.mockResolvedValueOnce({ ...ANALYSIS, transcript: '(no spoken words)' })
    const res = await executeAgentTool('watch_video', { url: REEL }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.note).toMatch(/^SOUND MISSING: the sound could not be loaded, so the transcript is missing\./)
    expect(callLog).toEqual(['rpc:deduct_credits'])
  })
})

describe('X post with a video (ENG-1924)', () => {
  const X_POST = 'https://twitter.com/GulfNews/status/1843567890123456789?s=20'
  const X_CANONICAL = 'https://x.com/GulfNews/status/1843567890123456789'
  const xVideo = (durationSeconds: number | null) => ({ ok: true, video: { videoUrl: 'https://video.twimg.com/a.mp4', durationSeconds, text: 'Breaking', authorHandle: '@GulfNews' } })

  it('reads the post free, charges once, and returns the watch with platform x', async () => {
    readXPostMock.mockResolvedValueOnce(xVideo(42))
    acquireMock.mockResolvedValueOnce(await acquiredFile(2048, { platform: 'x', sourceUrl: X_CANONICAL, authorHandle: '@GulfNews', caption: 'Breaking', durationSeconds: 42, seedTranscript: undefined }))
    const res = await executeAgentTool('watch_video', { url: X_POST }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.platform).toBe('x')
    expect(data.source_url).toBe(X_CANONICAL)
    expect(data.author).toBe('@GulfNews')
    expect(data.transcript).toContain('Katy Perry')
    expect(data.breakdown).toContain('BREAKDOWN')
    expect(readXPostMock).toHaveBeenCalledWith(X_CANONICAL, expect.objectContaining({ maxBytes: 200 * 1024 * 1024 }))
    expect(acquireMock.mock.calls[0][0]).toMatchObject({ platform: 'x', url: X_CANONICAL })
    expect(callLog).toEqual(['rpc:deduct_credits'])
  })

  it('a text-only X post is refused by name, pointed at read_social_post, and nothing is charged', async () => {
    readXPostMock.mockResolvedValueOnce({ ok: false, code: 'unsupported_post', reason: 'That X post has no video.' })
    const res = await executeAgentTool('watch_video', { url: X_POST }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/has no video/)
    expect(res.error).toMatch(/read_social_post/)
    expect(res.error).toMatch(/Nothing was charged/)
    expect(callLog).toHaveLength(0)
    expect(acquireMock).not.toHaveBeenCalled()
  })

  it('an X video over fifteen minutes is refused before any charge', async () => {
    readXPostMock.mockResolvedValueOnce(xVideo(16 * 60))
    const res = await executeAgentTool('watch_video', { url: X_POST }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/16 minutes long/)
    expect(res.error).toMatch(/15 minutes/)
    expect(callLog).toHaveLength(0)
    expect(acquireMock).not.toHaveBeenCalled()
  })

  it('a missing or shared-video X post is refused free with its reason', async () => {
    readXPostMock.mockResolvedValueOnce({ ok: false, code: 'unavailable', reason: 'That X post could not be found: it may be private or deleted.' })
    const res = await executeAgentTool('watch_video', { url: X_POST }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/could not be found.*Nothing was charged/)
    expect(callLog).toHaveLength(0)
  })

  it('an X video with no reported length is charged, and a failed download is refunded', async () => {
    readXPostMock.mockResolvedValueOnce(xVideo(null))
    acquireMock.mockResolvedValueOnce({ ok: false, code: 'vendor_error', reason: 'The X video could not be downloaded.' })
    const res = await executeAgentTool('watch_video', { url: X_POST }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/refunded/)
    expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
    expect(bytesMock).not.toHaveBeenCalled()
  })

  it('an X profile is refused free without reading anything', async () => {
    const res = await executeAgentTool('watch_video', { url: 'https://x.com/GulfNews' }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/X profile or page/)
    expect(readXPostMock).not.toHaveBeenCalled()
    expect(callLog).toHaveLength(0)
  })
})

describe('YouTube is unchanged: watched by URL, nothing acquired', () => {
  it('never calls the acquisition module', async () => {
    const res = await executeAgentTool('watch_video', { url: 'https://youtu.be/jNQXAC9IVRw' }, WS, USER, client)
    expect(res.success).toBe(true)
    expect((res.data as Record<string, unknown>).platform).toBe('youtube')
    expect(acquireMock).not.toHaveBeenCalled()
    expect(youtubeMock).toHaveBeenCalledTimes(1)
    expect(youtubeTranscriptMock).not.toHaveBeenCalled()
  })

  it('ENG-1930: no captions, the watch is exactly as before (no hint passed)', async () => {
    const res = await executeAgentTool('watch_video', { url: 'https://youtu.be/jNQXAC9IVRw' }, WS, USER, client)
    expect(res.success).toBe(true)
    const [, , opts] = youtubeMock.mock.calls[0] as [string, unknown, Record<string, unknown>]
    expect(opts).not.toHaveProperty('seedTranscript')
  })

  it('ENG-1930: the video\'s own captions reach the watch as the hint, timed, on their own ledger line', async () => {
    captionReadMock.mockResolvedValueOnce({ ok: true, language: 'en', spoken: 'en', lines: [
      { start: 1, end: 3, text: 'Alright, so here we are' },
      { start: 65, end: 68, text: 'in front of the elephants' },
    ] })
    const res = await executeAgentTool('watch_video', { url: 'https://youtu.be/jNQXAC9IVRw' }, WS, USER, client)
    expect(res.success).toBe(true)
    const [, , opts] = youtubeMock.mock.calls[0] as [string, unknown, { seedTranscript?: string }]
    expect(opts.seedTranscript).toBe('[0:01] Alright, so here we are\n[1:05] in front of the elephants')
    const [, readOpts] = captionReadMock.mock.calls[0] as [string, { operation: string; sink: { workspaceId: string } }]
    expect(readOpts.operation).toBe(CAPTION_HINT_OPERATION)
    expect(readOpts.sink.workspaceId).toBe(WS)
  })

  it('ENG-1930: a broken caption read never fails the watch', async () => {
    captionReadMock.mockRejectedValueOnce(new Error('Apify 500'))
    const res = await executeAgentTool('watch_video', { url: 'https://youtu.be/jNQXAC9IVRw' }, WS, USER, client)
    expect(res.success).toBe(true)
    expect(youtubeMock).toHaveBeenCalledTimes(1)
  })

  it('falls back to a Monid transcript when Gemini cannot fetch the video', async () => {
    youtubeMock.mockRejectedValueOnce(new WatchVideoError('vendor_error', 'The video analysis failed.'))
    youtubeTranscriptMock.mockResolvedValueOnce('Spoken words from captions.')
    const res = await executeAgentTool('watch_video', { url: 'https://youtu.be/jNQXAC9IVRw' }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.platform).toBe('youtube')
    expect(data.transcript).toBe(fenceWatchText('transcript', 'Spoken words from captions.'))
    expect(data.partial).toBe(true)
    // ENG-1925 — captions only: the new label, its own sentence, and the caption-only price.
    expect(data.partial_reason).toBe('not_watched')
    expect(data.note).toMatch(/^NOT WATCHED: The video itself was not watched\. This is the video's captions only, with no visual analysis\./)
    expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
    expect(refundAmounts).toEqual([WATCH_VIDEO_CREDIT_COST - WATCH_VIDEO_NOT_WATCHED_CREDIT_COST])
  })

  it('ENG-1925 — a normal YouTube watch keeps the full price: one charge, no refund, no label', async () => {
    const res = await executeAgentTool('watch_video', { url: 'https://youtu.be/jNQXAC9IVRw' }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.partial_reason).toBeUndefined()
    expect(data.note).not.toMatch(/NOT WATCHED/)
    expect(callLog).toEqual(['rpc:deduct_credits'])
    expect(refundAmounts).toEqual([])
  })
})

describe('free refusals, before any charge', () => {
  it('a profile link, a hashtag page, or an unknown host never reaches deduct_credits', async () => {
    for (const url of ['https://www.tiktok.com/@tiktok', 'https://www.instagram.com/a47news.ai/', 'https://vimeo.com/1']) {
      const res = await executeAgentTool('watch_video', { url }, WS, USER, client)
      expect(res.success).toBe(false)
    }
    expect(callLog).toHaveLength(0)
    expect(acquireMock).not.toHaveBeenCalled()
  })

  it('the per-turn ceiling refuses the fourth watch before the charge, and counts refunded attempts', async () => {
    const ctx: AgentToolContext = { urls: createTurnUrlState('watch these') }
    for (let i = 0; i < MAX_WATCH_VIDEO_PER_TURN; i += 1) {
      acquireMock.mockResolvedValueOnce(await acquiredFile(1024))
      expect((await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client, null, ctx)).success).toBe(true)
    }
    expect(ctx.urls?.watchVideoCalls).toBe(MAX_WATCH_VIDEO_PER_TURN)
    const callsBefore = callLog.length
    const refused = await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client, null, ctx)
    expect(refused.success).toBe(false)
    expect(refused.error).toMatch(/already watched 3 videos/)
    expect(callLog).toHaveLength(callsBefore) // no deduct, no refund
    expect(acquireMock).toHaveBeenCalledTimes(MAX_WATCH_VIDEO_PER_TURN)
  })

  it('insufficient credits refuses before acquisition', async () => {
    const poor = makeClient({ insufficientCredits: true })
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: poor, actorUserId: USER, workspaceId: WS, via: 'owner' } as never)
    const res = await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, poor)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/weekly usage is used up/)
    expect(acquireMock).not.toHaveBeenCalled()
  })
})

// ENG-1927 — one clock for the whole watch. A stage that eats the time ends the watch with a named,
// refunded error BEFORE the model is paid for, and the result is a clean failure (never a lease
// expiry that would run the paid watch a second time).
describe('ENG-1927 — a watch that runs out of time', () => {
  it('hands the acquisition its deadline, and a slow acquisition stops the watch before Gemini, refunded once', async () => {
    // Stay near the real clock. A watch's temp sweep deletes `a47-watch-*` folders older than 10
    // minutes, and this test's scratch folder uses that prefix.
    let clock = Date.now()
    const now = vi.spyOn(Date, 'now').mockImplementation(() => clock)
    try {
      acquireMock.mockImplementationOnce(async (_target: unknown, options: { deadlineAt?: number }) => {
        expect(options.deadlineAt).toBe(clock + 270_000)
        clock += 250_000 // scraper, backup scraper and download, every one at its limit
        return acquiredFile(2048)
      })
      const res = await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client)
      expect(res.success).toBe(false)
      expect(res.error).toMatch(/took too long/)
      expect(res.error).toMatch(/never run twice/)
      expect(res.error).toMatch(/refunded/)
      expect(bytesMock).not.toHaveBeenCalled()
      expect(acquireMock).toHaveBeenCalledTimes(1)
      expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
    } finally {
      now.mockRestore()
    }
  })

  it('a download cut short by the clock is named as out of time, not as a vendor error', async () => {
    let clock = Date.now()
    const now = vi.spyOn(Date, 'now').mockImplementation(() => clock)
    try {
      acquireMock.mockImplementationOnce(async () => {
        clock += 269_000
        return { ok: false, code: 'vendor_error', reason: 'The download timed out.' }
      })
      const res = await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client)
      expect(res.success).toBe(false)
      expect(res.error).toMatch(/took too long/)
      expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
    } finally {
      now.mockRestore()
    }
  })

  it('a fast watch passes the same clock to the model and succeeds as before', async () => {
    acquireMock.mockResolvedValueOnce(await acquiredFile(2048))
    const res = await executeAgentTool('watch_video', { url: TIKTOK }, WS, USER, client)
    expect(res.success).toBe(true)
    const deadline = bytesMock.mock.calls[0][2] as { at: number; remainingMs: () => number }
    expect(deadline.remainingMs()).toBeGreaterThan(260_000)
    expect(callLog).toEqual(['rpc:deduct_credits'])
  })
})
