/**
 * ENG-1563 — the reel round client: the link check before a round starts, and the sample round
 * reading → planning → rendering → done on the clock, with a skipped example and a flagged look.
 */
import { describe, expect, it } from 'vitest'
import { createSampleReelProvider, reelLinkProblem, reelLinkUrl, reelPlatform, type SampleReelStore, type StoredSampleReelRound } from '../reel-round-client'
import { exampleLinks } from '../reel-style-round'

describe('reelLinkProblem', () => {
  it('takes Instagram reels, TikTok and X posts', () => {
    expect(reelLinkProblem('https://www.instagram.com/reel/DPx3kQ2gA1b/')).toBeNull()
    expect(reelLinkProblem('instagram.com/p/abc')).toBeNull()
    expect(reelLinkProblem('https://www.tiktok.com/@a47/video/7431')).toBeNull()
    expect(reelLinkProblem('https://x.com/a47news/status/123456')).toBeNull()
    expect(reelLinkProblem('')).toBeNull()
  })

  it('says why the rest are refused', () => {
    expect(reelLinkProblem('https://youtube.com/shorts/8sHc2Lk1')).toBe('YouTube links can\'t be read. Use Instagram, TikTok or X.')
    expect(reelLinkProblem('https://www.instagram.com/a47news/')).toBe('Use a link to one Instagram reel or post.')
    expect(reelLinkProblem('https://x.com/a47news')).toBe('Use a link to one post on X.')
    expect(reelLinkProblem('https://vimeo.com/1')).toBe('Use an Instagram, TikTok or X link.')
    expect(reelLinkProblem('not a link at all')).toBe('This isn\'t a link.')
  })

  it('names the platform', () => {
    expect(reelPlatform('https://www.instagram.com/reel/x/')).toBe('Instagram')
    expect(reelPlatform('https://vm.tiktok.com/x')).toBe('TikTok')
    expect(reelPlatform('https://twitter.com/a/status/1')).toBe('X')
  })
})

describe('sample reel round', () => {
  function harness() {
    let now = 1_000_000
    let stored: StoredSampleReelRound | null = null
    const store: SampleReelStore = { read: () => stored, write: (round) => { stored = round } }
    return { provider: createSampleReelProvider(store, { now: () => now }), advance: (s: number) => { now += s * 1000 } }
  }

  it('reads, plans, renders one look at a time, then is done', async () => {
    const { provider, advance } = harness()
    const links = ['https://www.instagram.com/reel/a/', 'https://www.instagram.com/reel/b/', 'https://www.tiktok.com/@a47/video/1']
    const started = await provider.start(links)
    expect(started.stage).toBe('reading')
    expect(started.status).toBe('running')
    expect(started.examples[2].error).toBe('This reel is private, so it was skipped.')

    advance(4)
    expect((await provider.read(started.id)).stage).toBe('planning')

    advance(3)
    const rendering = await provider.read(started.id)
    expect(rendering.stage).toBe('rendering')
    expect(rendering.looks.map((look) => look.status)).toEqual(['ready', 'painting', 'queued', 'queued', 'queued'])
    expect(rendering.looks[0].sample.stills.map((item) => item.url)).toEqual([
      '/style-sets/sample/reels/a-opening.jpg', '/style-sets/sample/reels/a-middle.jpg', '/style-sets/sample/reels/a-end.jpg',
    ])

    advance(15)
    const done = await provider.read(started.id)
    expect(done.status).toBe('ready')
    expect(done.stage).toBe('done')
    expect(done.looks.every((look) => look.status === 'ready')).toBe(true)
    expect(done.looks[3].checks.notes).toEqual(['Wide version: the logo sits on the clip.'])

    const saved = await provider.adopt(started.id, 'C', { name: 'Framed Calendar', useNow: true })
    expect(saved.styleId).toBe('sample-reel-style-c')
    expect((await provider.read(started.id)).looks[2].adoptedStyleId).toBe('sample-reel-style-c')
  })
})

describe('the link check agrees with the engine (review of #2135)', () => {
  const CASES = [
    'https://www.instagram.com/reel/DPx3kQ2gA1b/',
    'https://www.instagram.com/a47news/reel/DPx3kQ2gA1b/',
    'https://www.instagram.com/share/reel/BAbc123/',
    'https://www.instagram.com/s/aGlnaGxpZ2h0/',
    'https://www.instagram.com/p/abc',
    'https://m.instagram.com/reel/abc',
    'https://www.instagram.com/a47news/',
    'https://www.tiktok.com/@a47/video/7431234567',
    'https://vm.tiktok.com/ZMabc123/',
    'https://www.tiktok.com/t/ZTabc/',
    'https://www.tiktok.com/@a47',
    'https://x.com/a47news/status/123456',
    'https://mobile.twitter.com/a47news/status/1234567',
    'https://mobile.x.com/i/status/1234567',
    'https://m.x.com/a47news/status/1234567',
    'https://x.com/a47news',
    'https://youtube.com/shorts/8sHc2Lk1',
    'https://vimeo.com/1',
  ]

  it.each(CASES)('%s', (link) => {
    let engine = true
    try {
      exampleLinks([link, `${link}#second`])
    } catch {
      engine = false
    }
    expect(reelLinkProblem(link) === null).toBe(engine)
  })

  it('sends a link pasted without https:// as a full link', () => {
    expect(reelLinkProblem('instagram.com/reel/abc')).toBeNull()
    expect(reelLinkUrl('instagram.com/reel/abc')).toBe('https://instagram.com/reel/abc')
    expect(() => exampleLinks([reelLinkUrl('instagram.com/reel/abc'), reelLinkUrl('instagram.com/reel/def')])).not.toThrow()
  })
})
