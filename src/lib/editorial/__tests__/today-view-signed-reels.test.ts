/**
 * ENG-691 made `ai_videos` private (promoted 7 Oct). The card's video and cover links are stored as
 * `/object/public/` pointers; the Today view must hand the card signed links, and store none.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { signReelMedia, type TodayReel } from '../today-view'

const BASE = 'https://proj.supabase.co/storage/v1/object/public'

function reel(over: Partial<TodayReel>): TodayReel {
  return {
    id: 'r', status: 'ready', error: null, videoUrl: null, coverUrl: null, headline: null, caption: null, headlineNote: null,
    headlineOnVideo: false, account: '@a', platform: 'instagram', sourcePostUrl: 'https://www.instagram.com/p/x/', sourceSeconds: 20,
    windowStart: 0, windowEnd: 20, changing: null, changeError: null, version: 1, style: null, ...over,
  }
}

function client(signed: Record<string, string>) {
  const createSignedUrls = vi.fn(async (paths: string[], ttl: number) => ({
    data: paths.map((path) => ({ path, signedUrl: signed[path] ?? null, error: signed[path] ? null : 'not found', ttl })),
    error: null,
  }))
  const from = vi.fn(() => ({ createSignedUrls }))
  return { client: { storage: { from } } as never, from, createSignedUrls }
}

afterEach(() => { delete process.env.STUDIO_SIGNED_PLAYBACK })

describe('the Today view signs reel media links', () => {
  it('signs the video and cover in ai_videos for one hour, in one call', async () => {
    const fake = client({ 'u/v.mp4': 'https://signed/v?token=1', 'u/c.png': 'https://signed/c?token=1' })
    const reels = { item: reel({ videoUrl: `${BASE}/ai_videos/u/v.mp4`, coverUrl: `${BASE}/ai_videos/u/c.png` }) }
    await signReelMedia(fake.client, reels)
    expect(reels.item.videoUrl).toBe('https://signed/v?token=1')
    expect(reels.item.coverUrl).toBe('https://signed/c?token=1')
    expect(fake.from).toHaveBeenCalledWith('ai_videos')
    expect(fake.createSignedUrls).toHaveBeenCalledTimes(1)
    expect(fake.createSignedUrls.mock.calls[0][1]).toBe(3600)
  })

  it('leaves a link outside ai_videos, and one that could not be signed, as it was', async () => {
    const fake = client({})
    const reels = { a: reel({ videoUrl: 'https://cdn.example/v.mp4' }), b: reel({ videoUrl: `${BASE}/ai_videos/u/gone.mp4` }) }
    await signReelMedia(fake.client, reels)
    expect(reels.a.videoUrl).toBe('https://cdn.example/v.mp4')
    expect(reels.b.videoUrl).toBe(`${BASE}/ai_videos/u/gone.mp4`)
  })

  it('STUDIO_SIGNED_PLAYBACK=0 rolls it back', async () => {
    process.env.STUDIO_SIGNED_PLAYBACK = '0'
    const fake = client({ 'u/v.mp4': 'https://signed/v' })
    const reels = { item: reel({ videoUrl: `${BASE}/ai_videos/u/v.mp4` }) }
    await signReelMedia(fake.client, reels)
    expect(reels.item.videoUrl).toBe(`${BASE}/ai_videos/u/v.mp4`)
    expect(fake.from).not.toHaveBeenCalled()
  })
})
