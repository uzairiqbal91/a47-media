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

describe('a photo checked against its story', () => {
  it('takes the matcher\'s own pick (its subject, watermark and threshold gates applied), and says what it shows', async () => {
    const match = vi.fn(async () => ({ model: 'm', status: 'matched' as const, analyses: [analysis('story', { watermarked: true }), analysis('source-1')], scores: [score('story', 0.9), score('source-1', 0.7)], gateResults: [], assignments: [{ ...score('source-1', 0.7), candidate: {} }] }))
    const picked = await pickStoryPhoto({ service: service('https://dnb.no/top5.jpg'), newsId: 'n1', headline: 'DNB beats forecasts', body: 'Profit rose.', sources, deps: { match: match as never, resolveSources } })
    expect(picked.photo).toEqual({ url: 'https://reuters.com/photo.jpg', sourceUrl: 'https://reuters.com/x', sourceName: 'Reuters', shows: 'Photo source-1.' })
    // The carousels' subject requirements are built for the page, so the identity gate runs.
    const requirements = (match.mock.calls[0] as unknown[])[2] as Array<{ position: number }>
    expect(requirements.map((r) => r.position)).toEqual([1])
  })

  it('never an http photo (the plan card could not show it)', async () => {
    const match = vi.fn()
    const picked = await pickStoryPhoto({ service: service('http://dnb.no/a.jpg'), newsId: 'n1', headline: 'h', body: '', sources: [], deps: { match: match as never, resolveSources: vi.fn(async () => []) } })
    expect(picked).toEqual({ photo: null, reason: 'No photo of this story was found.' })
    expect(match).not.toHaveBeenCalled()
  })

  it('a "Top 5" thumbnail that scores low leaves the page as text, with the reason', async () => {
    const match = vi.fn(async () => ({ model: 'm', status: 'matched' as const, analyses: [analysis('story', { visualSummary: 'A "Top 5" graphic with text.' })], scores: [score('story', 0.3)], gateResults: [], assignments: [] }))
    // (the matcher assigns nothing under its threshold)
    const picked = await pickStoryPhoto({ service: service('https://dnb.no/top5.jpg'), newsId: 'n1', headline: 'DNB beats forecasts', body: '', sources: [], deps: { match: match as never, resolveSources: vi.fn(async () => []) } })
    expect(picked).toEqual({ photo: null, reason: 'None of the 1 photo found shows this story (the closest: A "Top 5" graphic with text).' })
  })

  it('never an unchecked photo: a check that cannot run leaves the page as text', async () => {
    const match = vi.fn(async () => ({ model: 'm', status: 'vision_unavailable' as const, analyses: [], scores: [], gateResults: [], assignments: [] }))
    const picked = await pickStoryPhoto({ service: service('https://dnb.no/a.jpg'), newsId: 'n1', headline: 'h', body: '', sources: [], deps: { match: match as never, resolveSources: vi.fn(async () => []) } })
    expect(picked.photo).toBeNull()
    expect(await pickStoryPhoto({ service: service(null), headline: 'h', body: '', sources: [], deps: { match: match as never, resolveSources: vi.fn(async () => []) } })).toEqual({ photo: null, reason: 'No photo of this story was found.' })
  })
})
