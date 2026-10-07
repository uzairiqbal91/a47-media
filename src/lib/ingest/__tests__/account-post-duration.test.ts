/** ENG-1033 — a video's length is read from the same rows the watch list already fetches. */
import { describe, expect, it } from 'vitest'

import { parseAccountPost } from '../instagram-account-posts'
import { parseTikTokAccountPost } from '../tiktok-account-posts'

describe('durationSeconds on an account post', () => {
  it('Instagram: videoDuration; a still image has none', () => {
    const reel = parseAccountPost({ url: 'https://www.instagram.com/reel/abc/', caption: 'A reel', type: 'Video', videoDuration: 42.5 }, '@a')
    expect(reel?.durationSeconds).toBe(42.5)
    const photo = parseAccountPost({ url: 'https://www.instagram.com/p/def/', caption: 'A photo', type: 'Image' }, '@a')
    expect(photo?.durationSeconds).toBeNull()
  })

  it('TikTok: videoMeta.duration', () => {
    const row = {
      webVideoUrl: 'https://www.tiktok.com/@a/video/1', text: 'A video', createTimeISO: new Date().toISOString(),
      videoMeta: { duration: 37 }, authorMeta: { name: 'a' },
    }
    const parsed = parseTikTokAccountPost(row, '@a', new Date(Date.now() - 86_400_000))
    expect(parsed?.durationSeconds).toBe(37)
  })
})

describe('ENG-1133 — the watched feed a post was found through', () => {
  it('Instagram: a collab keeps its real owner and records the watched account queried', () => {
    const collab = parseAccountPost(
      { url: 'https://www.instagram.com/p/DeKdbewDMHy/', caption: 'New food limits', ownerUsername: 'lovinabudhabi' },
      '@LovinDubai',
    )
    expect(collab?.account).toBe('@lovinabudhabi')
    expect(collab?.foundThrough).toBe('@lovindubai')
  })

  it('TikTok: the same', () => {
    const row = {
      webVideoUrl: 'https://www.tiktok.com/@b/video/2', text: 'A collab', createTimeISO: new Date().toISOString(),
      authorMeta: { name: 'b' },
    }
    const parsed = parseTikTokAccountPost(row, '@a', new Date(Date.now() - 86_400_000))
    expect(parsed?.account).toBe('@b')
    expect(parsed?.foundThrough).toBe('@a')
  })
})
