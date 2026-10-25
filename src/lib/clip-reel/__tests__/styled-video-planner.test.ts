// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import { cleanAreaFromReply, wholeFrame } from '../styled-clean-area'
import { heldVideoPages, readStyledRequest, videoPagesOf } from '../styled-request'
import { learnReference, planPages, readWriterReply, sourceKindOf, unsupportedNumbers } from '../styled-video-planner'

const story = (n: number) => ({ story: `Story ${n}`, newsId: `news-${n}`, title: `Title ${n}`, summary: `Summary ${n}`, article: 'It ships on 16 October from $2,599.', sources: [{ url: `https://s${n}.com`, title: 't', source_name: `s${n}.com` }] })
const words = (n: number) => ({ headline: `Headline ${n}`, body: `Body ${n}.`, stat: '16 OCT', clip_moment: `Moment ${n}` })

describe('planPages', () => {
  it('builds cover, a page per story and an end card for a carousel; the cover shows page 2\'s clip', () => {
    const pages = planPages('carousel', [story(1), story(2)], { cover: { headline: 'Cover', highlight: 'this week', dek: 'Dek' }, pages: [words(1), words(2)], end: { cta_title: 'That\'s the week.', cta_body: 'Follow us.' } }, 'Torchlight 10')
    expect(pages.map((p) => p.role)).toEqual(['cover', 'inside', 'inside', 'end'])
    expect(pages[0]).toMatchObject({ headline: 'Cover', highlight: 'this week', useClipOfPage: 2, kind: 'video' })
    expect(pages[1]).toMatchObject({ story: 'Story 1', newsId: 'news-1', headline: 'Headline 1', clipMoment: 'Moment 1', kind: 'video' })
    expect(pages[3]).toMatchObject({ role: 'end', kind: 'text' })
  })

  it('keeps a reel\'s page when the writer adds an empty end card or cover', () => {
    const reply = readWriterReply({ cover: { headline: '' }, pages: [words(1)], end: {} })
    expect(reply?.pages).toHaveLength(1)
    expect(reply?.end).toBeUndefined()
    expect(reply?.cover).toBeUndefined()
    expect(readWriterReply({ pages: [] })).toBeNull()
    // Pages past the stories are never used, so their numbers are never held against empty research.
    expect(unsupportedNumbers('Sold 3 million units', '')).toEqual(['3'])
  })

  it('builds one page for a reel', () => {
    const pages = planPages('reel', [story(1)], { pages: [words(1)] }, 'T10')
    expect(pages).toHaveLength(1)
    expect(pages[0].role).toBe('reel')
  })
})

describe('checks', () => {
  it('names numbers a page states that its research never mentions', () => {
    expect(unsupportedNumbers('Ships 16 Oct from $2,599', 'It ships on 16 October from $2,599.')).toEqual([])
    expect(unsupportedNumbers('Sold 3 million units', 'It ships on 16 October.')).toEqual(['3'])
    // Research that spells a number backs the figure (staging, 13 Oct: "4 WEEKS" from "a four-week pilot").
    expect(unsupportedNumbers('100 PATIENTS · 4 WEEKS', 'At least 100 patients over a four-week pilot.')).toEqual([])
  })

  it('calls a clip official when the account is the story\'s subject', () => {
    expect(sourceKindOf('@Microsoft', 'Microsoft and Nvidia unveil the Surface Laptop Ultra')).toBe('official')
    expect(sourceKindOf('@CNBCTV18', 'Microsoft and Nvidia unveil the Surface Laptop Ultra')).toBe('news')
    expect(sourceKindOf('@openai', 'Open AI ships a new model')).toBe('official')
    // A company's own team account (staging, 13 Oct: Meta's clip of Wang was flagged a fan upload).
    expect(sourceKindOf('@AIatMeta', 'Meta Muse, the AI agent launched by Alexandr Wang')).toBe('official')
    expect(sourceKindOf('@getmuse', 'Meta Muse launches')).toBe('official')
  })

  it('flags anyone else as a fan upload, and never calls a fan account official for sharing a word', () => {
    expect(sourceKindOf('@nvidiafanclub', 'Nvidia unveils a new chip')).toBe('fan')
    expect(sourceKindOf('@appleinsider', 'Apple unveils the iPhone 18')).toBe('fan')
    expect(sourceKindOf('@techguy_99', 'Apple unveils the iPhone 18')).toBe('fan')
    expect(sourceKindOf('@swiftie', 'Taylor Swift tour')).toBe('fan')
    expect(sourceKindOf('@edwardclips', 'Apple unveils the iPhone 18')).toBe('fan')
    expect(sourceKindOf('@musefans', 'Meta Muse launches')).toBe('fan')
    expect(sourceKindOf('@theapplefan', 'Apple unveils the iPhone 18')).toBe('fan')
    expect(sourceKindOf('@FT', 'Apple unveils the iPhone 18')).toBe('news')
    expect(sourceKindOf('@foxnews', 'Apple unveils the iPhone 18')).toBe('news')
    expect(sourceKindOf('@DigitalTrends', 'Apple sets October 13 launch')).toBe('news') // staging, 13 Oct: flagged a fan upload
  })

  it('ENG-1322 — reads what matters and the clutter as source pixels; refuses nonsense', () => {
    // A timing tower down the left is another channel's mark here: cut off, the content kept whole.
    const area = cleanAreaFromReply({ content: { left: 0.2, top: 0.05, right: 1, bottom: 0.95 }, subject: { x: 0.05, y: 0.5 }, clutter: [{ kind: 'outlet_logo', what: 'timing tower', left: 0, top: 0.1, right: 0.17, bottom: 0.9 }] }, 1920, 1080)!
    expect(area.clean.x).toBe(346) // 0.17 + 1% margin
    expect(area.content).toMatchObject({ x: 384, y: 54 })
    expect(area.focus.x).toBeGreaterThanOrEqual(area.clean.x) // subject pulled inside what may be shown
    expect(area.clutter).toEqual(['timing tower'])
    expect(area.patches).toEqual([])
    expect(cleanAreaFromReply({ content: { left: 0.6, top: 0, right: 0.5, bottom: 1 }, subject: { x: 0.5, y: 0.5 } }, 1920, 1080)).toBeNull()
    // An unknown kind of "clutter" is not clutter (when unsure, keep it).
    expect(cleanAreaFromReply({ content: { left: 0, top: 0, right: 1, bottom: 1 }, subject: { x: 0.5, y: 0.5 }, clutter: [{ kind: 'graphic', what: 'name banner', left: 0, top: 0.7, right: 0.5, bottom: 0.9 }] }, 1920, 1080)!.clean).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
    const whole = wholeFrame(1080, 1920)
    expect(whole.checked).toBe(false)
    expect(whole.content).toEqual(whole.clean) // unsure: everything matters
  })
})

describe('the styled request', () => {
  it('holds the most video pages: a reel 1, a carousel its stories plus the cover (at most 10)', () => {
    expect(heldVideoPages('reel', 3)).toBe(1)
    expect(heldVideoPages('carousel', 5)).toBe(6)
    expect(heldVideoPages('carousel', 20)).toBe(10)
  })

  it('charges only pages that show a clip', () => {
    expect(videoPagesOf([{ kind: 'video' }, { kind: 'photo' }, { kind: 'video' }, { kind: 'text' }], 'carousel')).toBe(2)
  })

  it('reads a stored request, keeping the draft piece id', () => {
    const r = readStyledRequest({ version: 1, format: 'reel', stories: ['x'], hold: { videoPages: 1, cents: 55 }, draftPieceId: 'p1' })
    expect(r?.draftPieceId).toBe('p1')
    expect(r?.plan.status).toBe('researching')
  })
})

describe('ENG-1272 — clip order', () => {
  it('the story subject\'s own account first, then news, then anyone else; found order within each', async () => {
    const { rankClipCandidates } = await import('../styled-video-planner')
    const ranked = rankClipCandidates([
      { account: '@fanpage', postUrl: 'a' },
      { account: '@cnbc', postUrl: 'b' },
      { account: '@musefans', postUrl: 'c' },
      { account: '@meta', postUrl: 'd' },
    ], 'Meta launches Muse')
    expect(ranked.map((c) => c.postUrl)).toEqual(['d', 'b', 'a', 'c'])
  })
})

describe('V11 — learning the operator\'s reference link', () => {
  function db(row: Record<string, unknown> | null) {
    const deleted: string[] = []
    const inserted: Array<Record<string, unknown>> = []
    const service = {
      from: () => {
        const chain: Record<string, unknown> = {}
        const self = () => chain
        for (const name of ['select', 'eq', 'neq', 'not', 'or']) chain[name] = self
        chain.insert = (r: Record<string, unknown>) => { inserted.push(r); return { select: () => ({ single: async () => ({ data: { id: 'style-1' }, error: null }) }) } }
        chain.delete = () => { deleted.push('style-1'); return chain }
        chain.maybeSingle = async () => ({ data: row, error: null })
        chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null, count: 0 })
        return chain
      },
    }
    return { service: service as never, deleted, inserted }
  }
  const request = readStyledRequest({ version: 1, format: 'carousel', stories: ['A'], hold: { videoPages: 2, cents: 110 }, referenceUrl: 'https://www.instagram.com/evolving.ai/p/AAA/' })!
  const row = { id: 'r1', client_workspace_id: 'ws', requested_by: 'u1', conversation_id: null, chat_charge: null, cost_refs: [], styled: request }

  it('a learned reference becomes this video\'s one-off look, kept out of the brand\'s list until saved', async () => {
    const { service, inserted } = db(null)
    const learn = vi.fn(async () => 'ready' as const)
    const next = await learnReference(service, row as never, request, { learnReference: learn as never })
    expect(next.referenceStyleId).toBe('style-1')
    expect(inserted[0]).toMatchObject({ origin: 'chat_reference', status: 'learning', format: 'carousel', name: 'Look from @evolving.ai', examples: [{ url: request.referenceUrl }] })
    expect(learn).toHaveBeenCalledWith(service, 'style-1', 'u1', {}, 1, []) // its reads go on the video's cost record
  })

  it('a reference that cannot be learned says why, is not kept, and the brand\'s style is used', async () => {
    const { service, deleted } = db({ error: 'Only 0 of 1', examples: [{ url: 'x', error: 'This example is not a carousel.' }] })
    const next = await learnReference(service, row as never, request, { learnReference: (async () => 'failed') as never })
    expect(next.referenceStyleId).toBeUndefined()
    expect(next.referenceNote).toBe('The reference is not a carousel. This video uses the brand\'s own style.')
    expect(deleted).toHaveLength(1)
  })

  it('a reference too slow to read gives way to the brand\'s style, and keeps nothing', async () => {
    const { service, deleted } = db(null)
    const next = await learnReference(service, row as never, request, { learnReference: (() => new Promise(() => undefined)) as never, referenceBudgetMs: 20 })
    expect(next.referenceStyleId).toBeUndefined()
    expect(next.referenceNote).toMatch(/took too long/)
    expect(deleted).toHaveLength(1)
  })
})

describe('ENG-1322 — the framing check: only real clutter, never the poster\'s own marks', () => {
  it('names the poster; clutter is only another outlet\'s logo, a platform watermark or a reposter\'s captions', async () => {
    const { cleanAreaPrompt } = await import('../styled-clean-area')
    const prompt = cleanAreaPrompt({ account: '@a16z' })
    expect(prompt).toMatch(/posted by @a16z/)
    // ENG-1502 — a company's own logo stays; a news outlet's or aggregator's is clutter even on its own post.
    expect(prompt).toContain("INCLUDING @a16z's own when @a16z is one")
    expect(prompt).toContain("A creator's, person's or company's own logo or handle is not clutter")
    expect(prompt).toMatch(/chat or prompt boxes/)
    expect(prompt).toMatch(/When unsure, it is not clutter/)
    expect(prompt).not.toMatch(/name banner \(lower third\), a news ticker/)
  })

  it('crops off clutter outside what matters, blurs clutter inside it, never below the smallest share', async () => {
    const { frameAroundClutter } = await import('../styled-clean-area')
    const content = { x: 400, y: 100, width: 1100, height: 880 }
    // A watermark in the bottom-right corner, right of the content: cut from the right.
    expect(frameAroundClutter(content, [{ x: 1600, y: 950, width: 300, height: 100 }], 1920, 1080)).toEqual({ clean: { x: 0, y: 0, width: 1600, height: 1080 }, patches: [] })
    // A logo over the content: blurred where it is, nothing cut.
    const over = { x: 900, y: 500, width: 200, height: 100 }
    expect(frameAroundClutter(content, [over], 1920, 1080)).toEqual({ clean: { x: 0, y: 0, width: 1920, height: 1080 }, patches: [over] })
    // Cutting would keep under 30% of the frame: blurred instead.
    // A small logo that cannot be cut off without going under 30% is blurred...
    expect(frameAroundClutter({ x: 100, y: 0, width: 1700, height: 1080 }, [{ x: 0, y: 0, width: 80, height: 80 }, { x: 1840, y: 1000, width: 80, height: 80 }], 1920, 1080).clean.width).toBeGreaterThan(1700)
    // ...but a big piece over what matters is left in, never a blurred slab (review of #1723).
    expect(frameAroundClutter(content, [{ x: 400, y: 300, width: 1100, height: 600 }], 1920, 1080)).toEqual({ clean: { x: 0, y: 0, width: 1920, height: 1080 }, patches: [] })
  })

  it('an edge a hair past the frame is the frame\'s edge; a piece left in is not named on the card', async () => {
    const { cleanAreaFromReply } = await import('../styled-clean-area')
    const area = cleanAreaFromReply({ content: { left: 0, top: 0, right: 0.8, bottom: 1 }, subject: { x: 0.4, y: 0.5 }, clutter: [{ kind: 'watermark', what: 'TikTok watermark', left: 0.85, top: 0.9, right: 1.01, bottom: 1.02 }, { kind: 'captions', what: 'meme caption', left: 0.1, top: 0.2, right: 0.75, bottom: 0.8 }] }, 1920, 1080)!
    expect(area.clean.width).toBeLessThan(1920) // the watermark was cut off, not lost
    expect(area.clutter).toEqual(['TikTok watermark'])
    expect(area.patches).toEqual([])
  })

  it('ENG-1442 — captions burned in are never cropped or blurred, even when listed; the prompt calls them content', async () => {
    const { cleanAreaFromReply, cleanAreaPrompt } = await import('../styled-clean-area')
    const area = cleanAreaFromReply({ content: { left: 0, top: 0.2, right: 1, bottom: 0.8 }, subject: { x: 0.5, y: 0.5 }, clutter: [{ kind: 'captions', what: 'caption bar', left: 0, top: 0.85, right: 1, bottom: 0.95 }, { kind: 'captions', what: 'small caption', left: 0.4, top: 0.4, right: 0.5, bottom: 0.45 }] }, 1080, 1920)!
    expect(area.clean).toEqual({ x: 0, y: 0, width: 1080, height: 1920 })
    expect(area.patches).toEqual([])
    expect(area.clutter).toEqual([])
    // Kept for the slide, so our subtitles stay off it (long-YouTube talk slides have no watch).
    expect(area.captions).toEqual([{ x: 0, y: 1632, width: 1080, height: 192 }, { x: 432, y: 768, width: 108, height: 96 }])
    const prompt = cleanAreaPrompt({ account: '@lovindubai' })
    expect(prompt).toMatch(/captions or headlines written over the footage/)
    expect(prompt).toMatch(/Exactly two kinds/)
  })

  it('ENG-1442 — a styled clip showing captions has ours off, their rows kept clear of the fade', async () => {
    const { withOwnSubtitles } = await import('../styled-video-planner')
    const window = { startSeconds: 0, endSeconds: 20 }
    expect(withOwnSubtitles({ clutter: [{ kind: 'captions', top: 0.8, bottom: 0.9, from_seconds: null, to_seconds: null }] }, window)).toEqual({ ownSubtitles: true, ownSubtitleRows: [{ top: 0.8, bottom: 0.9 }] })
    expect(withOwnSubtitles({ clutter: [{ kind: 'watermark', top: 0.8, bottom: 0.9, from_seconds: null, to_seconds: null }] }, window)).toEqual({})
    expect(withOwnSubtitles({}, window)).toEqual({})
  })
})

describe('ENG-1303 — a pasted company\'s own post as the only source', () => {
  const x = 'https://x.com/videoclaw/status/2100262282878202360'
  const page = (urls: string[], headline = 'VideoClaw launches an AI video agent') => ({ headline, body: '', sources: urls.map((url) => ({ url, title: '', source_name: '' })) })
  const story = 'AI video creation is getting more powerful. That is why I built Videoclaw.'
  it('allowed only when the post was pasted, is the only source, and its account is the story\'s subject', async () => {
    const { companyPostOnly } = await import('../styled-video-planner')
    expect(companyPostOnly({ moments: { url: x, slides: 7, subtitles: [], postText: story } }, [page([x]), page([`${x}?s=46`])])).toBe(true)
    expect(companyPostOnly({ storyLink: x }, [page([x])])).toBe(true)
    // An outside source beside it needs no exception.
    expect(companyPostOnly({ storyLink: x }, [page([x, 'https://www.einpresswire.com/videoclaw'])])).toBe(false)
    // An account that is not the story's subject, even one that names itself in its own post (review).
    expect(companyPostOnly({ storyLink: 'https://x.com/aiupdates/status/1' }, [page(['https://x.com/aiupdates/status/1'], 'Apple ships a new chip')])).toBe(false)
    // Nothing pasted (a searched story).
    expect(companyPostOnly({}, [page([x])])).toBe(false)
    // An Instagram reel names no account in its link: the account its clip was credited to (review).
    const reel = 'https://www.instagram.com/reel/ABC123/'
    expect(companyPostOnly({ storyLink: reel }, [{ ...page([reel]), clip: { postUrl: reel, account: '@videoclaw' } as never }])).toBe(true)
  })

  it('review of #2035: a clean copy\'s POSTER is the post\'s account, not the creator it credits', async () => {
    const { companyPostOnly } = await import('../styled-video-planner')
    const post = 'https://www.instagram.com/p/ABC123/'
    const base = { account: '@videoclaw' } as never
    // Posted by a fan, credited to the company: not the company's own post.
    expect(companyPostOnly({ moments: { url: post, slides: 6, subtitles: [], account: '@somefan', base } }, [page([post])])).toBe(false)
    // Posted by the company itself: still allowed.
    expect(companyPostOnly({ moments: { url: post, slides: 6, subtitles: [], account: '@videoclaw', base } }, [page([post])])).toBe(true)
  })
})

describe('ENG-1326 — a carousel from a long YouTube video', () => {
  it('is a YouTube video that is not a Short', async () => {
    const { isTalkCarousel } = await import('../styled-video-planner')
    const at = (url: string) => isTalkCarousel({ moments: { url, slides: 6, subtitles: [] } })
    expect(at('https://www.youtube.com/watch?v=PkxR1Y41T-M')).toBe(true)
    expect(at('https://youtu.be/PkxR1Y41T-M')).toBe(true)
    expect(at('https://www.youtube.com/shorts/abcdefghijk')).toBe(false)
    expect(at('https://x.com/a/status/1')).toBe(false)
    expect(isTalkCarousel({})).toBe(false)
  })

  it('a video to find: YouTube first (a long one only while long videos are on), then X; nothing found is null', async () => {
    const { findSlidesVideo } = await import('../styled-video-planner')
    const row = { id: 'r', client_workspace_id: 'w', requested_by: 'u', cost_refs: [] } as never
    const yt = [{ platform: 'youtube', postUrl: 'https://www.youtube.com/watch?v=long1', account: '@ycombinator', channelName: 'Y Combinator', caption: 'Garry Tan talk', postedAt: null, durationSeconds: 7000, views: 1, short: false, long: true }]
    const x = { videos: [{ postUrl: 'https://x.com/garrytan/status/1', account: 'garrytan', platform: 'x', caption: 'clip' }], searches: [] }
    vi.stubEnv('YOUTUBE_LONG_VIDEOS_ENABLED', 'true')
    try {
      expect(await findSlidesVideo('Garry Tan YC talk', { service: {} as never, row, deps: { searchYouTube: async () => yt as never, search: async () => x as never } })).toBe('https://www.youtube.com/watch?v=long1')
    } finally {
      vi.unstubAllEnvs()
    }
    expect(await findSlidesVideo('Garry Tan YC talk', { service: {} as never, row, deps: { searchYouTube: async () => yt as never, search: async () => x as never } })).toBe('https://x.com/garrytan/status/1')
    expect(await findSlidesVideo('nothing', { service: {} as never, row, deps: { searchYouTube: async () => [], search: async () => ({ videos: [], searches: [] }) as never } })).toBeNull()
  })
})

describe('ENG-1333 — no clip shows the reel\'s story', () => {
  it('the chat says why, that nothing was charged, and what to do next', async () => {
    const { noClipMessage } = await import('../styled-video-planner')
    expect(noClipMessage('Fable 5.5', '@chetaslua: an animation made with Opus 5.5, not footage of Fable 5.5.')).toBe("I couldn't find a clip that actually shows Fable 5.5 (@chetaslua: an animation made with Opus 5.5, not footage of Fable 5.5). Nothing was made or charged. Paste a video link (YouTube, Instagram, TikTok or X), or I can make it as a photo carousel instead.")
    expect(noClipMessage('', '')).toMatch(/^I couldn't find a clip that actually shows this story\. Nothing was made/)
  })
})

describe('ENG-1330 — a YouTube video that cannot be cut into parts', () => {
  it('is refused in plain words: why, nothing charged, what to do instead', async () => {
    const { UNCUTTABLE_MESSAGE } = await import('../styled-video-planner')
    expect(UNCUTTABLE_MESSAGE).toBe("YouTube won't let us cut this video into parts (even a 3-second piece didn't download in time). Nothing was made or charged. Paste the same video from X, TikTok or Instagram, or try a different YouTube video.")
  })
})

describe('ENG-1333 — a writer field a little too long is cut, never the reason a reel fails', () => {
  it('trims over-long words; a page with no headline is still unusable', () => {
    const reply = readWriterReply({ pages: [{ headline: 'H'.repeat(150), body: 'B'.repeat(400), stat: '22 SEP · OPUS 5.5 · LOWER PRICES · FABLE-LEVEL', clip_moment: 'Opus 5.5 demo' }] })
    // ENG-1664 — cut between words (the stat's separator dropped); only an unbroken run is cut where it
    // stands, and a body never past the 320 a plan edit allows.
    expect(reply?.pages[0]).toMatchObject({ headline: 'H'.repeat(140), body: 'B'.repeat(320), stat: '22 SEP · OPUS 5.5 · LOWER PRICES' })
    expect(readWriterReply({ pages: [{ headline: 'h', body: `${'Long words here. '.repeat(30)}` }] })?.pages[0].body.length).toBeLessThanOrEqual(320)
    expect(readWriterReply({ pages: [{ headline: '', body: 'x' }] })).toBeNull()
  })
})
