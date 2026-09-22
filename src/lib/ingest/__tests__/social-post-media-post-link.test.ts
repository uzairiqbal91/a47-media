/** ENG-787 — the two URL helpers the Post link tab relies on. */
import { describe, expect, it } from 'vitest'
import { canonicalInstagramPostUrl, isInstagramReelUrl } from '@/lib/ingest/social-post-media'

describe('isInstagramReelUrl', () => {
  it.each([
    'https://www.instagram.com/reel/C1234abcd/',
    'https://instagram.com/reels/C1234abcd',
    'https://www.instagram.com/tv/C1234abcd/?igsh=x',
    'https://www.instagram.com/share/reel/C1234abcd/',
    'https://www.instagram.com/restofworld/reel/C1234abcd/',
  ])('%s is a reel', (url) => {
    expect(isInstagramReelUrl(url)).toBe(true)
  })
  it.each([
    'https://www.instagram.com/p/C1234abcd/',
    'https://www.instagram.com/restofworld/p/C1234abcd/',
    'https://www.instagram.com/restofworld/',
    'https://www.tiktok.com/@x/video/1',
    'not a url',
  ])('%s is not', (url) => {
    expect(isInstagramReelUrl(url)).toBe(false)
  })
})

describe('canonicalInstagramPostUrl', () => {
  it('one spelling for every way a post link is pasted', () => {
    for (const pasted of [
      'https://www.instagram.com/p/DcwCEOJoCZd/',
      'instagram.com/p/DcwCEOJoCZd',
      'https://instagram.com/p/DcwCEOJoCZd?igsh=abc&utm_source=ig',
      'https://www.instagram.com/restofworld/p/DcwCEOJoCZd/',
    ]) {
      expect(canonicalInstagramPostUrl(pasted)).toBe('https://www.instagram.com/p/DcwCEOJoCZd/')
    }
  })
  it('is null for a reel, a profile, another site, or nonsense', () => {
    expect(canonicalInstagramPostUrl('https://www.instagram.com/reel/C1234abcd/')).toBeNull()
    expect(canonicalInstagramPostUrl('https://www.instagram.com/restofworld/')).toBeNull()
    expect(canonicalInstagramPostUrl('https://example.com/p/abc')).toBeNull()
    expect(canonicalInstagramPostUrl('')).toBeNull()
  })
})
