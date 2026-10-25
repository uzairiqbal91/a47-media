// @vitest-environment node
/** ENG-1303 — a company's own post may be a piece's only source only when a person pasted it, and the piece is about that company. */
import { describe, expect, it } from 'vitest'

import { EXECUTION_INSTRUCTION_LEAD } from '@/lib/editorial/sweep/execution-directive'
import { companyPostSource, pastedByPerson, postAccount, postKeyOf } from '../own-post-source'

const x = 'https://x.com/videoclaw/status/2100262282878202360'

describe('companyPostSource — PURE', () => {
  it('one company post, about that company: it is the source', () => {
    expect(companyPostSource([{ url: x }, { url: `${x}?s=46` }], 'VideoClaw launches an AI video agent')).toBe(x)
  })
  it('never with an outside source beside it, for another subject, or for a non-social page', () => {
    expect(companyPostSource([{ url: x }, { url: 'https://www.einpresswire.com/videoclaw' }], 'VideoClaw launches')).toBeNull()
    expect(companyPostSource([{ url: 'https://x.com/aiupdates/status/1' }], 'Apple ships a chip')).toBeNull()
    expect(companyPostSource([{ url: 'https://videoclaw.ai/blog' }], 'VideoClaw launches')).toBeNull()
    expect(companyPostSource([], 'VideoClaw')).toBeNull()
  })
  it('an Instagram link that names no account: the stored source\'s author (review of #1696)', () => {
    const ig = 'https://www.instagram.com/reel/ABC123/'
    expect(companyPostSource([{ url: ig, title: '@videoclaw on Instagram', source_name: 'instagram.com' }], 'VideoClaw launches')).toBe(ig)
    expect(companyPostSource([{ url: ig, title: 'A reel', source_name: 'instagram.com' }], 'VideoClaw launches')).toBeNull()
  })
  it('reads X, Instagram and TikTok accounts; one post is one key', () => {
    expect(postAccount(x)).toBe('videoclaw')
    expect(postAccount('https://www.tiktok.com/@nasa/video/7412345678901234567')).toBe('nasa')
    expect(postAccount('https://www.instagram.com/reel/ABC/')).toBeNull()
    // ENG-1667 — X's own `/i/status/` path (a canonical `/i/web/status/` link) names no account.
    expect(postAccount('https://x.com/i/status/2113941743997510084')).toBeNull()
    expect(postAccount('https://x.com/i/web/status/2113941743997510084')).toBeNull()
    expect(postAccount('https://x.com/I/status/1')).toBeNull()
    expect(postKeyOf('https://twitter.com/VideoClaw/status/2100262282878202360?t=1')).toBe(postKeyOf(x))
  })
})

describe('pastedByPerson', () => {
  const service = (messages: string[]) => ({
    from: () => ({ select: () => ({ eq: () => ({ limit: async () => ({ data: messages.map((message) => ({ message })), error: null }) }) }) }),
  }) as never
  it('a person\'s message carrying the post: yes; the morning routine\'s own request: no', async () => {
    expect(await pastedByPerson(service([`create a carousel about this ${x}.`]), 'conv', x)).toBe(true)
    expect(await pastedByPerson(service([`${EXECUTION_INSTRUCTION_LEAD}\n\nSources:\n1. ${x}`]), 'conv', x)).toBe(false)
    expect(await pastedByPerson(service(['make it longer']), 'conv', x)).toBe(false)
    expect(await pastedByPerson(service([x]), null, x)).toBe(false)
  })
})
