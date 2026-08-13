import { describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'

import {
  findVerifiedResearchSources,
  type WebSource,
} from '@/lib/ai/research-topic'
import { createByteBudget, type VerifiedSource } from '@/lib/ai/verify-sources'

const candidate = (provider: string): WebSource => ({
  title: `${provider} result`,
  url: `https://${provider}.example/story`,
})

const survivor = (source: WebSource): VerifiedSource => {
  const excerpt = `${source.title} substantiates the requested topic.`
  return {
    candidate: source,
    finalUrl: source.url,
    excerpt,
    excerptHash: createHash('sha256').update(excerpt).digest('hex'),
    excerptVersion: 2,
    score: 9,
  }
}

describe('research provider verification-aware fallback', () => {
  it('calls Grok when Tavily returns candidates but none survive verification', async () => {
    const tavilyCandidate = candidate('tavily')
    const grokCandidate = candidate('grok')
    const tavily = vi.fn().mockResolvedValue([tavilyCandidate])
    const grok = vi.fn().mockResolvedValue([grokCandidate])
    const verify = vi
      .fn()
      .mockResolvedValueOnce({
        verified: [],
        rejected: [{
          url: tavilyCandidate.url,
          finalUrl: tavilyCandidate.url,
          reason: 'does_not_support',
          httpStatus: 200,
        }],
        outage: false,
      })
      .mockResolvedValueOnce({
        verified: [survivor(grokCandidate)],
        rejected: [],
        outage: false,
      })

    const budget = createByteBudget()
    const result = await findVerifiedResearchSources('query', 'topic', budget, 'current_news', {
      tavily,
      grok,
      verify,
    })

    expect(grok).toHaveBeenCalledOnce()
    expect(result.verified.map((item) => item.candidate.url)).toEqual([grokCandidate.url])
    expect(result.hadDefinitiveVerdict).toBe(true)
    expect(verify).toHaveBeenNthCalledWith(1, expect.objectContaining({ budget }))
    expect(verify).toHaveBeenNthCalledWith(2, expect.objectContaining({ budget }))
  })

  it('does not call Grok when Tavily has a verified survivor', async () => {
    const tavilyCandidate = candidate('tavily')
    const tavily = vi.fn().mockResolvedValue([tavilyCandidate])
    const grok = vi.fn()
    const verify = vi.fn().mockResolvedValue({
      verified: [survivor(tavilyCandidate)],
      rejected: [],
      outage: false,
    })

    const result = await findVerifiedResearchSources('query', 'topic', createByteBudget(), 'current_news', {
      tavily,
      grok,
      verify,
    })

    expect(grok).not.toHaveBeenCalled()
    expect(result.verified).toHaveLength(1)
  })

  it('distinguishes a real zero-survivor verdict from a total backend outage', async () => {
    const tavilyCandidate = candidate('tavily')
    const tavily = vi.fn().mockResolvedValue([tavilyCandidate])
    const grok = vi.fn().mockResolvedValue(null)
    const verify = vi.fn().mockResolvedValue({
      verified: [],
      rejected: [{
        url: tavilyCandidate.url,
        finalUrl: tavilyCandidate.url,
        reason: 'does_not_support',
        httpStatus: 200,
      }],
      outage: false,
    })

    const result = await findVerifiedResearchSources('query', 'topic', createByteBudget(), 'current_news', {
      tavily,
      grok,
      verify,
    })

    expect(result).toEqual({ verified: [], hadDefinitiveVerdict: true })
  })

  it('preserves Tavily zero-survivor evidence when the Grok call itself fails', async () => {
    const tavilyCandidate = candidate('tavily')
    const result = await findVerifiedResearchSources('query', 'topic', createByteBudget(), 'current_news', {
      tavily: vi.fn().mockResolvedValue([tavilyCandidate]),
      grok: vi.fn().mockRejectedValue(new Error('missing OPENROUTER_API_KEY')),
      verify: vi.fn().mockResolvedValue({
        verified: [],
        rejected: [{
          url: tavilyCandidate.url,
          finalUrl: tavilyCandidate.url,
          reason: 'does_not_support',
          httpStatus: 200,
        }],
        outage: false,
      }),
    })

    expect(result).toEqual({ verified: [], hadDefinitiveVerdict: true })
  })

  // The provider-fallback refactor arrived on a branch that predated research postures and had
  // 'news' + the score floor hardcoded. Nothing downstream would have thrown: an evergreen topic
  // would simply have been researched as breaking news. These pin the posture to each backend.
  it('researches an EVERGREEN topic as general, with no current-news score floor', async () => {
    const tavily = vi.fn().mockResolvedValue([candidate('tavily')])
    const grok = vi.fn().mockResolvedValue(null)
    const verify = vi.fn().mockResolvedValue({ verified: [], rejected: [], outage: false })

    await findVerifiedResearchSources('query', 'topic', createByteBudget(), 'evergreen', {
      tavily, grok, verify,
    })

    expect(tavily).toHaveBeenCalledWith('query', 'general', expect.objectContaining({ includeRawContent: true }))
    expect(tavily.mock.calls[0][2]).not.toHaveProperty('scoreFloor')
    expect(grok).toHaveBeenCalledWith('query', expect.objectContaining({ posture: 'evergreen' }))
  })

  it('researches a CURRENT_NEWS topic as news, with the score floor and the news posture', async () => {
    const tavily = vi.fn().mockResolvedValue([candidate('tavily')])
    const grok = vi.fn().mockResolvedValue(null)
    const verify = vi.fn().mockResolvedValue({ verified: [], rejected: [], outage: false })

    await findVerifiedResearchSources('query', 'topic', createByteBudget(), 'current_news', {
      tavily, grok, verify,
    })

    expect(tavily).toHaveBeenCalledWith('query', 'news', expect.objectContaining({ scoreFloor: expect.any(Number) }))
    expect(grok).toHaveBeenCalledWith('query', expect.objectContaining({ posture: 'current_news' }))
  })
})
