import { describe, expect, it } from 'vitest'

import { isFacebookCdnHost } from '@/lib/net/social-hosts'

describe('isFacebookCdnHost', () => {
  it('matches fbcdn.net and its subdomains, and rejects a host that merely ends with those letters', () => {
    expect(isFacebookCdnHost('https://fbcdn.net/a.jpg')).toBe(true)
    expect(isFacebookCdnHost('https://scontent.xx.fbcdn.net/ok.jpg')).toBe(true)
    expect(isFacebookCdnHost('https://video.xx.fbcdn.net./v/x.mp4')).toBe(true)
    expect(isFacebookCdnHost('https://notfbcdn.net/evil.jpg')).toBe(false)
    expect(isFacebookCdnHost('https://fbcdn.net.evil.com/a.jpg')).toBe(false)
    expect(isFacebookCdnHost('https://www.facebook.com/nasa/posts/1')).toBe(false)
    expect(isFacebookCdnHost('not a url')).toBe(false)
  })
})
