/** ENG-1172 — the never-repost list's handles are read one way, from a handle or a link. */
import { describe, expect, it } from 'vitest'

import { neverRepostKey, normalizeNeverRepostHandle } from '../never-repost'

describe('normalizeNeverRepostHandle', () => {
  it('reads a handle, an @handle or a profile/post link', () => {
    expect(normalizeNeverRepostHandle('GulfNews')).toBe('@gulfnews')
    expect(normalizeNeverRepostHandle('@@gulfnews')).toBe('@gulfnews')
    expect(normalizeNeverRepostHandle('https://www.instagram.com/gulfnews/')).toBe('@gulfnews')
    expect(normalizeNeverRepostHandle('https://www.tiktok.com/@dubai.weather/video/1')).toBe('@dubai.weather')
    expect(normalizeNeverRepostHandle('https://x.com/GulfNews/status/123')).toBe('@gulfnews')
  })

  it('refuses what is not a handle', () => {
    expect(normalizeNeverRepostHandle('gulf news')).toBeNull()
    expect(normalizeNeverRepostHandle('')).toBeNull()
    // A post link names no account.
    expect(normalizeNeverRepostHandle('https://www.instagram.com/p/ABC123/')).toBeNull()
    expect(normalizeNeverRepostHandle('https://x.com/i/status/123')).toBeNull()
  })

  it('one key per platform and handle, whatever the spelling', () => {
    expect(neverRepostKey('x', '@GulfNews')).toBe(neverRepostKey('x', 'gulfnews'))
    expect(neverRepostKey('x', 'gulfnews')).not.toBe(neverRepostKey('instagram', 'gulfnews'))
  })
})
