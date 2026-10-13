// @vitest-environment node
/**
 * ENG-1279 (Q2) — a photo page's photo is checked against its story before the plan is shown:
 * the best passing photo is used, a watermarked one never, and none passing leaves the page as text.
 */
import { describe, expect, it, vi } from 'vitest'

import { pickStoryPhoto } from '../styled-photo'

const service = (image: string | null) => ({
  from: () => {
    const chain: Record<string, unknown> = {}
    chain.select = () => chain
    chain.eq = () => chain
    chain.maybeSingle = async () => ({ data: image ? { image_scrape_url: image } : null, error: null })
    return chain
  },
}) as never

const score = (candidateId: string, totalScore: number) => ({ slidePosition: 1, candidateId, totalScore, semanticRelevance: totalScore, entityMatch: 0.5, sameEvent: true, reasonCodes: [] })
const analysis = (candidateId: string, extra: Record<string, unknown> = {}) => ({ candidateId, visualSummary: `Photo ${candidateId}.`, subjects: [], entities: [], depictsIdentifiablePeople: false, ...extra })
const sources = [{ url: 'https://dnb.no/news/1', source_name: 'dnb.no' }, { url: 'https://reuters.com/x', source_name: 'Reuters' }]
const resolveSources = vi.fn(async () => [{ imageUrl: 'https://reuters.com/photo.jpg', sourceUrl: 'https://reuters.com/x', sourceName: 'Reuters' }])
/** A sharp, large photo, measured at the style's photo box. */
const big = { width: 2400, height: 1600, dhash: 'f0', sharpness: 400, window: { width: 1080, height: 720 }, coverScale: 0.45 }
/** The photo desk, as the matcher's answer over the candidates it was given (plus any it found), each measured. */
const deskOf = (match: () => Promise<unknown>, found: Array<Record<string, unknown>> = [], measure: (id: string) => object = () => big) => vi.fn(async (params: { verifiedCandidates: Array<{ id: string }> }) => {
  const candidates = [...params.verifiedCandidates, ...found] as Array<{ id: string }>
  return { imageMatch: await match(), candidates, measured: new Map(candidates.map((c) => [c.id, { bytes: Buffer.alloc(0), measurement: measure(c.id) }])) }
})

describe('a photo checked against its story', () => {
  it('takes the matcher\'s own pick (its subject, watermark and threshold gates applied), and says what it shows', async () => {
    const match = vi.fn(async () => ({ model: 'm', status: 'matched' as const, analyses: [analysis('story', { watermarked: true }), analysis('source-1')], scores: [score('story', 0.9), score('source-1', 0.7)], gateResults: [], assignments: [{ ...score('source-1', 0.7), candidate: {} }] }))
    const picked = await pickStoryPhoto({ service: service('https://dnb.no/top5.jpg'), newsId: 'n1', headline: 'DNB beats forecasts', body: 'Profit rose.', sources, deps: { desk: deskOf(match) as never, resolveSources } })
    expect(picked.photo).toEqual({ url: 'https://reuters.com/photo.jpg', sourceUrl: 'https://reuters.com/x', sourceName: 'Reuters', shows: 'Photo source-1.' })

  })

  it('never an http photo (the plan card could not show it): the desk searches without it', async () => {
    const match = vi.fn(async () => ({ model: 'm', status: 'matched' as const, analyses: [], scores: [], gateResults: [], assignments: [] }))
    const desk = deskOf(match)
    const picked = await pickStoryPhoto({ service: service('http://dnb.no/a.jpg'), newsId: 'n1', headline: 'h', body: '', sources: [], deps: { desk: desk as never, resolveSources: vi.fn(async () => []) } })
    expect((desk.mock.calls[0][0] as unknown as { verifiedCandidates: unknown[] }).verifiedCandidates).toEqual([])
    expect(picked).toEqual({ photo: null, reason: 'No photo of this story was found.' })
  })

  it('a "Top 5" thumbnail that scores low leaves the page as text, with the reason', async () => {
    const match = vi.fn(async () => ({ model: 'm', status: 'matched' as const, analyses: [analysis('story', { visualSummary: 'A "Top 5" graphic with text.' })], scores: [score('story', 0.3)], gateResults: [], assignments: [] }))
    // (the matcher assigns nothing under its threshold)
    const picked = await pickStoryPhoto({ service: service('https://dnb.no/top5.jpg'), newsId: 'n1', headline: 'DNB beats forecasts', body: '', sources: [], deps: { desk: deskOf(match) as never, resolveSources: vi.fn(async () => []) } })
    expect(picked).toEqual({ photo: null, reason: 'None of the 1 photo found shows this story (the closest: A "Top 5" graphic with text).' })
  })

  it('never an unchecked photo: a check that cannot run leaves the page as text', async () => {
    const match = vi.fn(async () => ({ model: 'm', status: 'vision_unavailable' as const, analyses: [], scores: [], gateResults: [], assignments: [] }))
    const picked = await pickStoryPhoto({ service: service('https://dnb.no/a.jpg'), newsId: 'n1', headline: 'h', body: '', sources: [], deps: { desk: deskOf(match) as never, resolveSources: vi.fn(async () => []) } })
    expect(picked.photo).toBeNull()
    expect(await pickStoryPhoto({ service: service(null), headline: 'h', body: '', sources: [], deps: { desk: deskOf(match) as never, resolveSources: vi.fn(async () => []) } })).toEqual({ photo: null, reason: 'The photos could not be checked just now, so this page shows text.' })
  })
})

describe('the photo desk searches further when the story\'s own photos do not show it', () => {
  it('a web photo the desk found and its matcher assigned is used, credited to its outlet', async () => {
    const match = async () => ({ model: 'm', status: 'matched' as const, analyses: [analysis('story'), analysis('web-1')], scores: [score('story', 0.3), score('web-1', 0.8)], gateResults: [], assignments: [{ ...score('web-1', 0.8), candidate: {} }] })
    const desk = deskOf(match, [{ id: 'web-1', imageUrl: 'https://gulfnews.com/mubadala.jpg', sourceUrl: 'https://gulfnews.com/a', outlet: 'gulfnews.com' }])
    const picked = await pickStoryPhoto({ service: service('https://x.com/top5.jpg'), newsId: 'n1', headline: 'Mubadala targets $39 billion', body: '', sources: [{ url: 'https://thenationalnews.com/a', source_name: 'The National' }], deps: { desk: desk as never, resolveSources: vi.fn(async () => []) } })
    expect(picked.photo).toMatchObject({ url: 'https://gulfnews.com/mubadala.jpg', sourceName: 'gulfnews.com' })
    // The carousels' subject requirements are built for the page, so the identity gate runs.
    expect((desk.mock.calls[0][0] as unknown as { requirements: Array<{ position: number }> }).requirements.map((r) => r.position)).toEqual([1])
  })
})

describe('review of #1655', () => {
  const match = (id: string) => async () => ({ model: 'm', status: 'matched' as const, analyses: [analysis(id, { editorialPhoto: true })], scores: [score(id, 0.8)], gateResults: [], assignments: [] })
  it('a Commons photo is credited with its author and licence; a web photo with its outlet, never the page title', async () => {
    const commons = { id: 'web-commons-1', imageUrl: 'https://upload.wikimedia.org/a.jpg', sourceUrl: 'https://commons.wikimedia.org/wiki/File:A.jpg', sourceName: 'Dubai Metro train', outlet: 'Jane Doe / Wikimedia Commons, CC BY-SA 4.0' }
    const picked = await pickStoryPhoto({ service: service(null), headline: 'Dubai Metro', body: '', sources: [], deps: { desk: deskOf(match('web-commons-1'), [commons]) as never, resolveSources: vi.fn(async () => []) } })
    expect(picked.photo).toMatchObject({ sourceName: 'Jane Doe / Wikimedia Commons, CC BY-SA 4.0' })
    const web = { id: 'web-1', imageUrl: 'https://gulfnews.com/p.jpg', sourceUrl: 'https://gulfnews.com/a', sourceName: 'Mubadala targets $39bn | Gulf News', outlet: 'gulfnews.com' }
    const fromWeb = await pickStoryPhoto({ service: service(null), headline: 'Mubadala', body: '', sources: [], deps: { desk: deskOf(match('web-1'), [web]) as never, resolveSources: vi.fn(async () => []) } })
    expect(fromWeb.photo).toMatchObject({ sourceName: 'gulfnews.com' })
  })
  it('a photo too small for the photo box is never used, however well it matches', async () => {
    const small = { id: 'web-1', imageUrl: 'https://gulfnews.com/thumb.jpg', sourceUrl: 'https://gulfnews.com/a', outlet: 'gulfnews.com' }
    const picked = await pickStoryPhoto({ service: service(null), headline: 'Mubadala', body: '', sources: [], deps: { desk: deskOf(match('web-1'), [small], () => ({ ...big, width: 640, height: 340, coverScale: 3.2 })) as never, resolveSources: vi.fn(async () => []) } })
    expect(picked.photo).toBeNull()
  })
  it('only the story\'s own photos when there is no time for a search', async () => {
    const desk = deskOf(match('story'))
    await pickStoryPhoto({ service: service('https://x.com/a.jpg'), newsId: 'n', headline: 'h', body: '', sources: [], searchOutside: false, deps: { desk: desk as never, resolveSources: vi.fn(async () => []) } })
    expect(desk.mock.calls[0][0]).toMatchObject({ outsideSearch: false })
  })
})
