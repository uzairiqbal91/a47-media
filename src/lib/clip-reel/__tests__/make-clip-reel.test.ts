/**
 * ENG-535 — the orchestrator's refusals, which are the part a client actually sees.
 *
 * Each one has to happen BEFORE the spend it protects against: a regulated workspace cannot publish
 * video at all, and an unlicensed or too-short clip is knowable from metadata. Discovering any of
 * them after Apify has billed and ffmpeg has run is a bill for a piece nobody can use.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIP_MAX_BYTES, INSTAGRAM_MEDIA_HOST_SUFFIXES, type ResolvedFootage } from '../fetch-instagram-clip'
import { makeClipReel } from '../make-clip-reel'

const mocks = vi.hoisted(() => ({
  regulated: vi.fn(async () => false),
  download: vi.fn(),
  render: vi.fn(),
  compose: vi.fn(),
  store: vi.fn(),
  create: vi.fn(),
  joinAudio: vi.fn(),
}))

vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: mocks.regulated }))
vi.mock('@/lib/net/download-bounded-video', () => ({ downloadBoundedVideo: mocks.download }))
vi.mock('@/lib/ingest/instagram-audio', () => ({ withSeparateAudio: mocks.joinAudio }))
vi.mock('../render-reel-still', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../render-reel-still')>()),
  renderReelStill: mocks.render,
}))
vi.mock('../compose-seventy-thirty', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../compose-seventy-thirty')>()),
  composeSeventyThirty: mocks.compose,
  extractClipFrame: vi.fn(async () => null),
}))
vi.mock('../store-reel', () => ({
  storeClipReel: mocks.store,
  deleteStoredReel: vi.fn(async () => ({ ok: true })),
}))
vi.mock('../create-reel-output', () => ({ createClipReelContentOutput: mocks.create }))

const service = {
  from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
    insert: async () => ({ error: null }),
  }),
} as never

const FETCHED: ResolvedFootage = {
  status: 'fetched',
  source_post_url: 'https://www.instagram.com/p/ABC123/',
  source_account: 'dubaimedia',
  credit_line: 'Video: @dubaimedia',
  licence_note: 'Written permission',
  clip: {
    videoUrl: 'https://scontent.cdninstagram.com/v/clip.mp4',
    ownerHandle: 'dubaimedia',
    durationSeconds: 24,
  },
}

const PARAMS = {
  workspaceId: 'ws-1',
  ownerUserId: 'user-1',
  headline: 'Dubai Metro Blue Line Opens',
  caption: 'The Blue Line opens today.',
  sources: [{ url: 'https://www.gulfnews.com/uae/blue-line' }],
  footage: FETCHED,
}

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset()
  mocks.regulated.mockResolvedValue(false)
  mocks.download.mockResolvedValue({ ok: true, path: '/tmp/clip.mp4', bytes: 1000, contentType: 'video/mp4' })
  mocks.joinAudio.mockResolvedValue({ joined: false, bytes: null, soundLost: false })
})

describe('makeClipReel — the gate is the signature', () => {
  it('refuses footage that never passed the clearance gate', async () => {
    for (const status of ['unlicensed', 'none', 'candidate'] as const) {
      const result = await makeClipReel(service, {
        ...PARAMS,
        footage: { status, reason: 'nope' } as ResolvedFootage,
      })
      expect(result).toMatchObject({ ok: false, stage: 'licence' })
      expect(mocks.download).not.toHaveBeenCalled()
    }
  })

  it('refuses `fetched` footage that carries no clip', async () => {
    const result = await makeClipReel(service, { ...PARAMS, footage: { status: 'fetched' } })
    expect(result).toMatchObject({ ok: false, stage: 'licence' })
    expect(mocks.download).not.toHaveBeenCalled()
  })
})

describe('makeClipReel — refusals that come before the spend', () => {
  it('refuses a regulated workspace before touching Apify or ffmpeg', async () => {
    // The compliance gate fail-closes on any `video_url` (`regulated_video_unsupported`, thrown in
    // BOTH submit and approve), so a reel made here is a piece that can never be published.
    mocks.regulated.mockResolvedValue(true)
    const result = await makeClipReel(service, PARAMS)
    expect(result).toMatchObject({ ok: false, stage: 'licence' })
    expect(result.ok === false && result.reason).toContain('regulated_video_unsupported')
    expect(mocks.download).not.toHaveBeenCalled()
    expect(mocks.compose).not.toHaveBeenCalled()
  })

  it('refuses a too-short clip from its METADATA, before downloading a byte', async () => {
    const result = await makeClipReel(service, {
      ...PARAMS,
      footage: { ...FETCHED, clip: { ...FETCHED.clip!, durationSeconds: 4 } },
    })
    expect(result).toMatchObject({ ok: false, stage: 'download' })
    expect(result.ok === false && result.reason).toContain('at least 10s')
    expect(mocks.download).not.toHaveBeenCalled()
  })

  it('reports a download refusal as its own stage, in the downloader\'s words', async () => {
    mocks.download.mockResolvedValue({ ok: false, reason: 'That clip is over the 80 MB limit.' })
    const result = await makeClipReel(service, PARAMS)
    expect(result).toMatchObject({ ok: false, stage: 'download', reason: 'That clip is over the 80 MB limit.' })
    expect(mocks.joinAudio).not.toHaveBeenCalled()
  })
})

describe('makeClipReel — ENG-2339: a clip whose sound is a separate file', () => {
  it('joins the sound to the downloaded clip before composing, behind the Instagram hosts only', async () => {
    const audioUrl = 'https://scontent.cdninstagram.com/o1/v/sound.mp4'
    mocks.render.mockRejectedValue(new Error('stop after the download'))
    await makeClipReel(service, {
      ...PARAMS,
      footage: { ...FETCHED, clip: { ...FETCHED.clip!, audioUrl } },
    })
    expect(mocks.joinAudio).toHaveBeenCalledTimes(1)
    const [clipPath, url, opts] = mocks.joinAudio.mock.calls[0]
    expect(clipPath).toBe(mocks.download.mock.calls[0][1].destPath)
    expect(url).toBe(audioUrl)
    expect(opts).toMatchObject({ allowHostSuffixes: INSTAGRAM_MEDIA_HOST_SUFFIXES, maxBytes: CLIP_MAX_BYTES })
    expect(mocks.compose).not.toHaveBeenCalled()
  })

  it('a clip with no separate sound is passed through unchanged', async () => {
    mocks.render.mockRejectedValue(new Error('stop after the download'))
    await makeClipReel(service, PARAMS)
    expect(mocks.joinAudio).toHaveBeenCalledWith(expect.stringMatching(/clip\.mp4$/), undefined, expect.anything())
  })
})

describe('makeClipReel — a throw at the record step still cleans up', () => {
  beforeEach(() => {
    mocks.render.mockResolvedValue({ png: Buffer.from('png'), layout: { bandHeight: 1248 } })
    mocks.compose.mockResolvedValue({ path: '/tmp/out.mp4', durationSeconds: 24, geometry: {}, fileSizeBytes: 100 })
    mocks.store.mockResolvedValue({
      videoUrl: 'https://x/storage/v1/object/public/ai_videos/u/r.mp4',
      storagePath: 'u/r.mp4',
      storageProvider: 'supabase',
      thumbnailUrl: null,
      thumbnailPath: null,
    })
  })

  it('turns a THROW from the writer into a retryable failure, not an unhandled rejection', async () => {
    // Only `{ok:false}` used to reach the cleanup — a transport throw inside the writer escaped
    // `makeClipReel` entirely, after the MP4 and poster were already uploaded.
    mocks.create.mockRejectedValue(new Error('socket hang up'))
    const result = await makeClipReel(service, PARAMS)
    expect(result).toMatchObject({ ok: false, stage: 'record', retryable: true })
  })

  it('keeps the files on a RETRYABLE writer failure', async () => {
    const { deleteStoredReel } = await import('../store-reel')
    mocks.create.mockResolvedValue({ ok: false, reason: 'format_spec_read_failed: reset', retryable: true })
    const result = await makeClipReel(service, PARAMS)
    expect(result).toMatchObject({ ok: false, stage: 'record', retryable: true })
    expect(vi.mocked(deleteStoredReel)).not.toHaveBeenCalled()
  })

  it('deletes the uploaded files on a SETTLED writer refusal', async () => {
    const { deleteStoredReel } = await import('../store-reel')
    mocks.create.mockResolvedValue({ ok: false, reason: 'no active video format spec' })
    const result = await makeClipReel(service, PARAMS)
    expect(result).toMatchObject({ ok: false, stage: 'record' })
    expect(result.ok === false && result.retryable).toBeUndefined()
    expect(vi.mocked(deleteStoredReel)).toHaveBeenCalledTimes(1)
  })
})
