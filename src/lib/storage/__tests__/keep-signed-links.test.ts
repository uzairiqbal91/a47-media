/** ENG-588 (1a) — polls and refetches keep one signed link per picture, so nothing re-downloads. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { currentSignedLinks, keepSignedLink, keepSignedLinks, resetKeptSignedLinks, signedLinksRefreshAtMs } from '../keep-signed-links'

const NOW = Date.parse('2026-10-25T00:00:00Z')

function token(expSeconds: number, salt: string): string {
  const payload = btoa(JSON.stringify({ url: 'A47/x', iat: salt.length, exp: expSeconds })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  return `eyJhbGciOiJIUzI1NiJ9.${payload}.${salt}`
}
const signed = (path: string, exp: number, salt: string) =>
  `https://proj.supabase.co/storage/v1/object/sign/A47/${path}?token=${token(exp, salt)}`

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
  resetKeptSignedLinks()
})
afterEach(() => vi.unstubAllEnvs())

describe('keepSignedLink', () => {
  it('keeps the first link for a picture while it has more than five minutes left', () => {
    const hourOut = NOW / 1000 + 3600
    const first = signed('v-1/slide-1.png', hourOut, 'a')
    const second = signed('v-1/slide-1.png', hourOut + 10, 'b')
    expect(keepSignedLink(first, NOW)).toBe(first)
    expect(keepSignedLink(second, NOW + 30_000)).toBe(first)
    expect(keepSignedLink(second, NOW + 50 * 60_000)).toBe(first)
  })

  it('takes the new link once the kept one is within five minutes of expiring', () => {
    const first = signed('v-1/slide-1.png', NOW / 1000 + 3600, 'a')
    const fresh = signed('v-1/slide-1.png', NOW / 1000 + 7200, 'b')
    keepSignedLink(first, NOW)
    expect(keepSignedLink(fresh, NOW + 56 * 60_000)).toBe(fresh)
    expect(keepSignedLink(signed('v-1/slide-1.png', NOW / 1000 + 7300, 'c'), NOW + 57 * 60_000)).toBe(fresh)
  })

  it('shows a new picture (a new path) at once, and leaves unsigned links alone', () => {
    const exp = NOW / 1000 + 3600
    keepSignedLink(signed('v-1/slide-1.png', exp, 'a'), NOW)
    const next = signed('v-2/slide-1.png', exp, 'b')
    expect(keepSignedLink(next, NOW)).toBe(next)
    const pub = 'https://proj.supabase.co/storage/v1/object/public/A47/v-1/slide-1.png'
    expect(keepSignedLink(pub, NOW)).toBe(pub)
    expect(keepSignedLink('https://cdn.example/a.png', NOW)).toBe('https://cdn.example/a.png')
  })
})

describe('keepSignedLinks', () => {
  it('keeps links across a whole response, including inside an article body', () => {
    const exp = NOW / 1000 + 3600
    const a = signed('v-1/slide-1.png', exp, 'a')
    const b = signed('v-1/slide-1.png', exp, 'b')
    const first = keepSignedLinks({ items: [{ thumbnailUrl: a, count: 1 }], body: `![](${a}) text`, none: null }, NOW)
    const poll = keepSignedLinks({ items: [{ thumbnailUrl: b, count: 1 }], body: `![](${b}) text`, none: null }, NOW + 5_000)
    expect(poll).toEqual(first)
    expect(poll.items[0].thumbnailUrl).toBe(a)
    expect(poll.body).toBe(`![](${a}) text`)
  })

  it('swaps only the link itself: punctuation, markdown and a second link after it survive', () => {
    const exp = NOW / 1000 + 3600
    const a1 = signed('v-1/slide-1.png', exp, 'a')
    const a2 = signed('v-1/slide-1.png', exp, 'b')
    const c1 = signed('v-1/slide-2.png', exp, 'c')
    const c2 = signed('v-1/slide-2.png', exp, 'd')
    keepSignedLinks(`${a1},${c1}`, NOW)
    expect(keepSignedLinks(`${a2},${c2}`, NOW)).toBe(`${a1},${c1}`)
    for (const tail of [';', '*', '&', '.', ')', ' and more']) {
      expect(keepSignedLinks(`**${a2}${tail}`, NOW)).toBe(`**${a1}${tail}`)
    }
  })
})

describe('signedLinksRefreshAtMs', () => {
  it('is five seconds after the soonest link enters its last five minutes, else null', () => {
    const soon = signed('v-1/slide-1.png', NOW / 1000 + 600, 'a')
    const later = signed('v-1/slide-2.png', NOW / 1000 + 3600, 'b')
    expect(signedLinksRefreshAtMs({ items: [{ thumbnailUrl: later }], body: `![](${soon}) text` }, NOW)).toBe(NOW + 600_000 - 300_000 + 5_000)
    expect(signedLinksRefreshAtMs({ thumbnailUrl: 'https://cdn.example/a.png', n: 1 }, NOW)).toBeNull()
  })

  it('is late enough that the kept link is then replaced, so a refetch always renews it', () => {
    const first = signed('v-1/slide-1.png', NOW / 1000 + 3600, 'a')
    const fresh = signed('v-1/slide-1.png', NOW / 1000 + 7200, 'b')
    keepSignedLink(first, NOW)
    const at = signedLinksRefreshAtMs(first, NOW)!
    expect(keepSignedLink(fresh, at)).toBe(fresh)
  })
})

describe('ENG-588 review — only this project\'s live picture links count', () => {
  const at = (bucket: string, path: string, exp: number, salt: string, host = 'https://proj.supabase.co') =>
    `${host}/storage/v1/object/sign/${bucket}/${path}?token=${token(exp, salt)}`

  it('ignores an expired stored link, another bucket and another host when timing the refresh', () => {
    const live = signed('v-1/slide-1.png', NOW / 1000 + 3600, 'a')
    const payload = {
      audioFile: { file_url: at('audio-files', 'u/a.mp3', NOW / 1000 + 60, 'b') },
      heroImage: { image_url: at('A47', 'x/y.png', NOW / 1000 + 60, 'c', 'https://api.junia.ai') },
      stale: signed('v-0/slide-1.png', NOW / 1000 - 600, 'd'),
      thumbnailUrl: live,
    }
    expect(signedLinksRefreshAtMs(payload, NOW)).toBe(NOW + 3_600_000 - 300_000 + 5_000)
    expect(signedLinksRefreshAtMs({ stale: payload.stale, audio: payload.audioFile }, NOW)).toBeNull()
  })

  it('keeps nothing for another host or bucket', () => {
    const exp = NOW / 1000 + 3600
    const audio = at('audio-files', 'u/a.mp3', exp, 'a')
    expect(keepSignedLink(audio, NOW)).toBe(audio)
    const audio2 = at('audio-files', 'u/a.mp3', exp, 'b')
    expect(keepSignedLink(audio2, NOW)).toBe(audio2)
  })
})

describe('currentSignedLinks', () => {
  it('swaps an older copy for the renewed link of the same picture, keeping identity when unchanged', () => {
    const old = signed('v-1/slide-1.png', NOW / 1000 + 200, 'a')
    const fresh = signed('v-1/slide-1.png', NOW / 1000 + 3800, 'b')
    keepSignedLink(old, NOW)
    keepSignedLink(fresh, NOW)
    const items = [{ image: old, headline: 'Gold' }]
    expect(currentSignedLinks(items)).toEqual([{ image: fresh, headline: 'Gold' }])
    const same = [{ image: fresh, headline: 'Gold' }]
    expect(currentSignedLinks(same)).toBe(same)
  })
})
