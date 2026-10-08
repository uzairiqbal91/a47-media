/** ENG-1149 — one signer for every reader of `ai_videos` links (private since ENG-691). */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { signAiVideoUrls, signedOr } from '../sign-ai-video-urls'

const PUB = 'https://proj.supabase.co/storage/v1/object/public'

function fake(ok: Record<string, string>) {
  const createSignedUrls = vi.fn(async (paths: string[], _ttl: number) => ({
    data: paths.map((path) => ({ path, signedUrl: ok[path] ?? null, error: ok[path] ? null : 'not found' })),
    error: null,
  }))
  const from = vi.fn(() => ({ createSignedUrls }))
  return { client: { storage: { from } } as never, from, createSignedUrls }
}

afterEach(() => { delete process.env.STUDIO_SIGNED_PLAYBACK })

describe('signAiVideoUrls', () => {
  it('signs ai_videos links once each, in one call, for one hour', async () => {
    const f = fake({ 'u/a.mp4': 'https://s/a?t', 'u/b.png': 'https://s/b?t' })
    const map = await signAiVideoUrls(f.client, [`${PUB}/ai_videos/u/a.mp4`, `${PUB}/ai_videos/u/b.png`, `${PUB}/ai_videos/u/a.mp4`, null, undefined])
    expect(map.get(`${PUB}/ai_videos/u/a.mp4`)).toBe('https://s/a?t')
    expect(map.get(`${PUB}/ai_videos/u/b.png`)).toBe('https://s/b?t')
    expect(f.from).toHaveBeenCalledWith('ai_videos')
    expect(f.createSignedUrls).toHaveBeenCalledTimes(1)
    expect(f.createSignedUrls.mock.calls[0][0]).toEqual(['u/a.mp4', 'u/b.png'])
    expect(f.createSignedUrls.mock.calls[0][1]).toBe(3600)
  })

  it('leaves other buckets, other hosts and unsignable links out of the map', async () => {
    const f = fake({})
    const urls = [`${PUB}/A47/x.png`, 'https://cdn.example/v.mp4', `${PUB}/ai_videos/u/gone.mp4`]
    const map = await signAiVideoUrls(f.client, urls)
    expect(map.size).toBe(0)
    expect(signedOr(map, urls[2])).toBe(urls[2])
    expect(signedOr(map, null)).toBeNull()
  })

  it('makes no storage call when nothing is in ai_videos, or when STUDIO_SIGNED_PLAYBACK=0', async () => {
    const f = fake({ 'u/a.mp4': 'https://s/a' })
    await signAiVideoUrls(f.client, ['https://cdn.example/v.mp4'])
    process.env.STUDIO_SIGNED_PLAYBACK = '0'
    expect((await signAiVideoUrls(f.client, [`${PUB}/ai_videos/u/a.mp4`])).size).toBe(0)
    expect(f.from).not.toHaveBeenCalled()
  })
})
