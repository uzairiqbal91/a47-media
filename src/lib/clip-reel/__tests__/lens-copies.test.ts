// @vitest-environment node
/**
 * ENG-1623 — reverse picture search: two stills to Google Lens (stored privately, signed links, deleted
 * after), the social video posts it finds kept as copies, Google's redirect links unwrapped, the clip
 * itself never returned, the run's cost on the ledger under the hunt's operation.
 */
import { describe, expect, it, vi } from 'vitest'

const recorded = vi.hoisted(() => [] as Array<{ operation: string }>)
vi.mock('../fetch-instagram-clip', async (orig) => ({ ...(await orig<typeof import('../fetch-instagram-clip')>()), recordApifyCost: async (_s: unknown, _r: unknown, operation: string) => { recorded.push({ operation }) } }))
vi.mock('sharp', () => ({ default: () => ({ resize: () => ({ jpeg: () => ({ toBuffer: async () => Buffer.from('jpg') }) }) }) }))

import { asLensPost, isGoogleRedirect, lensPosts, LENS_ACTOR, unwrapGoogleLink } from '../lens-copies'

describe('asLensPost', () => {
  it('keeps X, TikTok, Instagram and YouTube video posts, with the handle the link names', () => {
    expect(asLensPost('https://x.com/Amer_Abdulla/status/2112978620776128541', 't')).toMatchObject({ platform: 'x', account: '@Amer_Abdulla' })
    expect(asLensPost('https://www.tiktok.com/@liela77/video/7699021238991211797', 't')).toMatchObject({ platform: 'tiktok', account: '@liela77' })
    expect(asLensPost('https://www.instagram.com/p/DeurvU7CHou/', 't')).toMatchObject({ platform: 'instagram', account: '' })
    expect(asLensPost('https://www.youtube.com/shorts/sVePTOGeZVc', 't')).toMatchObject({ platform: 'youtube' })
    // YouTube: Shorts only (a long video's length is unknown until its paid download).
    expect(asLensPost('https://www.youtube.com/watch?v=GZCr2sOY7Kk', 't')).toBeNull()
    // Instagram's share prefixes are not accounts (staging, 24 Oct: "@_t" was credited).
    expect(asLensPost('https://www.instagram.com/_t/reel/Devo2SxqMQn/', 't')).toMatchObject({ platform: 'instagram', account: '' })
    // A profile, a news page or a shop is not a video post.
    expect(asLensPost('https://x.com/Amer_Abdulla', 't')).toBeNull()
    expect(asLensPost('https://www.khaleejtimes.com/uae/pink-dolphin', 't')).toBeNull()
  })
})

describe('unwrapping Google links (review)', () => {
  it('only Google\'s own hosts; a /url?q= link is read, never fetched; a /goto link takes one request that is not followed', async () => {
    expect(isGoogleRedirect('https://www.google.com/goto?url=AAA')).toBe(true)
    expect(isGoogleRedirect('https://www.google.ae/url?q=https://x.com/a/status/1')).toBe(true)
    expect(isGoogleRedirect('https://www.google.com.evil.io/url?q=https://x.com/a/status/1')).toBe(false)
    expect(isGoogleRedirect('https://evil.io/goto?url=AAA')).toBe(false)
    const fetchImpl = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://x.com/Amer_Abdulla/status/2112978620776128541' } }))
    expect(await unwrapGoogleLink('https://www.google.com/url?q=https://www.tiktok.com/@a/video/1', fetchImpl as never)).toBe('https://www.tiktok.com/@a/video/1')
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(await unwrapGoogleLink('https://www.google.com/goto?url=AAA', fetchImpl as never)).toBe('https://x.com/Amer_Abdulla/status/2112978620776128541')
    expect(fetchImpl).toHaveBeenCalledWith('https://www.google.com/goto?url=AAA', expect.objectContaining({ redirect: 'manual' }))
    expect(await unwrapGoogleLink('https://www.google.com.evil.io/goto?url=AAA', fetchImpl as never)).toBeNull()
  })
})

describe('lensPosts', () => {
  const store = () => {
    const uploaded: string[] = []
    const removed: string[][] = []
    return { uploaded, removed, storage: { upload: vi.fn(async (path: string) => { uploaded.push(path); return true }), sign: vi.fn(async (path: string) => `https://signed/${path}`), remove: vi.fn(async (paths: string[]) => { removed.push(paths) }) } }
  }

  it('searches two private, signed stills, unwraps Google links, drops the clip itself, and deletes the stills', async () => {
    const s = store()
    const runActor = vi.fn(async () => ({ status: 'SUCCEEDED', datasetId: 'd', costUsd: 0.012, runId: 'r', indeterminate: false }))
    const readDataset = vi.fn(async () => [
      { matches: [{ page_url: 'https://www.google.com/goto?url=AAA', title: 'the salute' }, { page_url: 'https://www.tiktok.com/@lovindubai/video/7699417392291679508', title: 'the repost itself' }] },
      { matches: [{ page_url: 'https://www.google.com/goto?url=BBB', title: 'shop' }, { page_url: 'https://www.google.com/goto?url=AAA', title: 'again' }] },
    ])
    const unwrap = vi.fn(async (u: string) => (u.endsWith('AAA') ? 'https://x.com/Amer_Abdulla/status/2112978620776128541' : 'https://shop.example.com/item'))
    recorded.length = 0
    const posts = await lensPosts({
      service: {} as never, sink: { service: {} as never, workspaceId: 'ws-1', actorUserId: 'owner-1' }, operation: 'reel_search',
      videoPath: '/tmp/o.mp4', durationSeconds: 20, workDir: '/tmp/lens-test', postUrl: 'https://www.tiktok.com/@lovindubai/video/7699417392291679508',
      runActor: runActor as never, readDataset: readDataset as never, frame: vi.fn(async () => Buffer.from('png')) as never, unwrap, storage: s.storage,
    })
    expect(posts).toEqual([{ platform: 'x', postUrl: 'https://x.com/Amer_Abdulla/status/2112978620776128541', account: '@Amer_Abdulla', title: 'the salute' }])
    expect(runActor).toHaveBeenCalledWith(LENS_ACTOR, expect.objectContaining({ image_urls: [expect.stringMatching(/^https:\/\/signed\/owner-1\/lens\//), expect.any(String)] }), expect.objectContaining({ maxChargeUsd: 0.05 }))
    expect(s.uploaded).toHaveLength(2)
    expect(s.removed).toEqual([s.uploaded])
    expect(recorded).toEqual([{ operation: 'reel_search' }])
  })

  it('a post both stills found comes first, then X, TikTok and YouTube before Instagram', async () => {
    const s = store()
    const readDataset = vi.fn(async () => [
      { matches: [{ page_url: 'https://www.instagram.com/p/AAAA/' }, { page_url: 'https://www.tiktok.com/@t/video/7699021238991211797' }, { page_url: 'https://x.com/a/status/1111111111111111111' }] },
      { matches: [{ page_url: 'https://www.tiktok.com/@t/video/7699021238991211797' }] },
    ])
    const posts = await lensPosts({
      service: {} as never, sink: { service: {} as never, workspaceId: 'ws-1', actorUserId: 'owner-1' }, operation: 'reel_search',
      videoPath: '/tmp/o.mp4', durationSeconds: 20, workDir: '/tmp/lens-test', postUrl: 'u',
      runActor: vi.fn(async () => ({ status: 'SUCCEEDED', datasetId: 'd', costUsd: 0.01, runId: 'r', indeterminate: false })) as never,
      readDataset: readDataset as never, frame: vi.fn(async () => Buffer.from('png')) as never, storage: s.storage,
    })
    expect(posts.map((p) => p.platform)).toEqual(['tiktok', 'x', 'instagram'])
  })

  it('review: with too little of the hunt\'s time left, nothing is uploaded or searched', async () => {
    const s = store()
    const runActor = vi.fn()
    expect(await lensPosts({
      service: {} as never, sink: { service: {} as never, workspaceId: 'ws-1', actorUserId: 'owner-1' }, operation: 'reel_search',
      videoPath: '/tmp/o.mp4', durationSeconds: 20, workDir: '/tmp/lens-test', postUrl: 'u', waitMs: 60_000,
      runActor: runActor as never, frame: vi.fn(async () => Buffer.from('png')) as never, storage: s.storage,
    })).toEqual([])
    expect(runActor).not.toHaveBeenCalled()
    expect(s.uploaded).toEqual([])
  })

  it('never throws: a failed run finds nothing and still deletes the stills', async () => {
    const s = store()
    const posts = await lensPosts({
      service: {} as never, sink: { service: {} as never, workspaceId: 'ws-1', actorUserId: 'owner-1' }, operation: 'reel_search',
      videoPath: '/tmp/o.mp4', durationSeconds: 20, workDir: '/tmp/lens-test', postUrl: 'u',
      runActor: vi.fn(async () => { throw new Error('down') }) as never, frame: vi.fn(async () => Buffer.from('png')) as never, storage: s.storage,
    })
    expect(posts).toEqual([])
    expect(s.removed).toEqual([s.uploaded])
  })
})
