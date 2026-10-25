// @vitest-environment node
/**
 * ENG-1665 (prod, 25 Oct) — a morning reel's video carousel was cut from @lovindubai's cluttered repost,
 * while the reel itself used the clean copy the morning found (@eusimonahapciuc's own Instagram post).
 * The one-video carousel now watches the clean copy it is given, named for its poster (an Instagram
 * `/p/` link does not name one) and credited to the original creator, as the reel is.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/editorial/never-repost', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/editorial/never-repost')>()),
  loadNeverRepostKeys: vi.fn(async () => new Set<string>()),
}))
vi.mock('../chat-reel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../chat-reel')>()),
  chatBrandFitBrief: vi.fn(async () => ({})),
}))
vi.mock('../chat-reel-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../chat-reel-store')>()),
  refundChatReel: vi.fn(async () => undefined),
  tellChatVideoFailed: vi.fn(async () => undefined),
}))
vi.mock('../video-kit-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../video-kit-store')>()),
  resolveVideoKit: vi.fn(async () => null),
}))

import { classifyReelSourceUrl } from '@/lib/ingest/social-post-media'
import { downloadYouTubeClip, youtubeVideoId } from '@/lib/ingest/youtube-clips'
import { huntStyledClips, isTalkCarousel, momentsCredit } from '../styled-video-planner'

const CLEAN = 'https://www.instagram.com/p/DezkCi_scAh/'
const REEL = '7b1f0c2e-1665-4d1e-9c55-0d9a8c1e2f30'

function db(moments: Record<string, unknown>) {
  const row = {
    id: REEL, client_workspace_id: 'ws-1', requested_by: 'user-1', conversation_id: null, chat_charge: null, cost_refs: [], chat_request: { morningItemId: 'item-1' },
    styled: {
      version: 1, format: 'carousel', stories: [], pastedUrls: [moments.url], subtitles: true, styleName: null, styleRef: 'preset:clean', draftPieceId: 'piece-1',
      hold: { videoPages: 6, cents: 330 },
      moments: { slides: 6, subtitles: [], ...moments },
      plan: { status: 'hunting', pages: [], dropped: [] },
      made: [],
    },
  }
  const chain: Record<string, unknown> = {}
  const self = () => chain
  for (const name of ['select', 'eq', 'is', 'in', 'neq', 'order', 'limit', 'insert', 'upsert', 'delete', 'not', 'gte', 'lte', 'match', 'update']) chain[name] = self
  chain.maybeSingle = async () => ({ data: row, error: null })
  chain.single = async () => ({ data: row, error: null })
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
  return { from: () => chain, rpc: async () => ({ data: null, error: null }), storage: { from: () => ({ remove: async () => ({ data: null, error: null }) }) } } as never
}

describe('ENG-1665 — a one-video carousel of a clean copy', () => {
  it('watches the clean copy, named for its poster and credited to the original creator', async () => {
    const watch = vi.fn(async () => null)
    const credit = { postUrl: 'https://www.tiktok.com/@maker/video/1', account: '@maker', platform: 'tiktok' }
    await huntStyledClips(db({ url: CLEAN, account: '@eusimonahapciuc', credit }), REEL, { watch: watch as never })
    expect(watch).toHaveBeenCalledTimes(1)
    expect(watch.mock.calls[0]).toEqual([
      expect.objectContaining({ keepWhole: true }),
      { postUrl: CLEAN, account: '@eusimonahapciuc', platform: 'instagram', caption: '', credit },
      null,
      true,
    ])
  })

  it('a pasted link with neither (the operator\'s own one-video carousel): as before', async () => {
    const watch = vi.fn(async () => null)
    const url = 'https://www.tiktok.com/@lovindubai/video/7700232060278983943'
    await huntStyledClips(db({ url }), REEL, { watch: watch as never })
    expect((watch.mock.calls[0] as unknown[])[1]).toEqual({ postUrl: url, account: '@lovindubai', platform: 'tiktok', caption: '' })
  })
})

describe('review of #2035 — a YouTube clean copy passed as its Short link', () => {
  const SHORT = 'https://www.youtube.com/shorts/abcdefghijk'

  it('is cut from whole as a Short (not the long-video transcript path), named for its poster', async () => {
    expect(isTalkCarousel({ moments: { url: SHORT, slides: 6, subtitles: [] } })).toBe(false)
    const watch = vi.fn(async () => null)
    await huntStyledClips(db({ url: SHORT, account: '@maker' }), REEL, { watch: watch as never })
    expect((watch.mock.calls[0] as unknown[])[1]).toMatchObject({ postUrl: SHORT, account: '@maker', platform: 'youtube' })
  })

  it('the downloader reads only the video id: a Short link fetches the same video', async () => {
    expect(classifyReelSourceUrl(SHORT)).toMatchObject({ ok: true, platform: 'youtube' })
    expect(youtubeVideoId(SHORT)).toBe(youtubeVideoId('https://www.youtube.com/watch?v=abcdefghijk'))
    const runActor = vi.fn(async () => ({ status: 'FAILED', datasetId: null, runId: 'r', costUsd: 0 }))
    await downloadYouTubeClip(SHORT, { destPath: '/tmp/x.mp4', maxBytes: 1e8, runActor: runActor as never })
    expect((runActor.mock.calls[0] as unknown[])[1]).toMatchObject({ startUrls: ['https://www.youtube.com/watch?v=abcdefghijk'] })
  })
})

describe('momentsCredit (pure)', () => {
  it('only a whole credit on a platform a clip can come from', () => {
    expect(momentsCredit({})).toBeNull()
    expect(momentsCredit({ credit: { postUrl: CLEAN, account: '', platform: 'instagram' } })).toBeNull()
    expect(momentsCredit({ credit: { postUrl: CLEAN, account: '@a', platform: 'facebook' } })).toBeNull()
    expect(momentsCredit({ credit: { postUrl: CLEAN, account: '@a', platform: 'instagram' } })).toEqual({ postUrl: CLEAN, account: '@a', platform: 'instagram' })
  })
})
