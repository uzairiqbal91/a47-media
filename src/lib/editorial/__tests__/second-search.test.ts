/**
 * The second search engine (Exa through OpenRouter, Andre 6 Oct): its answer becomes search results,
 * a date in the page's address drops pages from before the window, and it never throws.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const callOpenRouterWithCitations = vi.fn()
vi.mock('@/lib/ai/openrouter', () => ({ callOpenRouterWithCitations }))

const { dateFromUrl, exaWebSearch } = await import('../second-search')

const OPTIONS = { maxResults: 8, startDate: '2026-10-03', endDate: '2026-10-05' }

describe('exaWebSearch', () => {
  beforeEach(() => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    callOpenRouterWithCitations.mockReset()
  })
  afterEach(() => vi.unstubAllEnvs())

  it('asks Exa and returns its pages; a dated address before the window is dropped', async () => {
    callOpenRouterWithCitations.mockResolvedValue({
      content: 'OK',
      citations: [
        { url: 'https://www.khaleejtimes.com/lifestyle/salman-khan-dubai-beautyworld', title: 'Salman Khan is coming to Dubai', content: 'Bollywood star…' },
        { url: 'https://integratormedia.com/2026/10/04/salman-khan-kenz-de-rasasi/', title: 'Salman Khan to attend Kenz De Rasasi unveiling' },
        { url: 'https://whatson.ae/2026/09/a-three-day-music-festival/', title: 'A three-day festival is coming' },
        { url: 'https://dailyguardian.ae/2026/10/02/salman-khan/', title: 'Two days before the window' },
        { url: 'https://example.com/untitled' },
      ],
    })
    const out = await exaWebSearch('Salman Khan is coming to Dubai tomorrow', 'general', OPTIONS)
    expect(callOpenRouterWithCitations.mock.calls[0][2]).toMatchObject({ engine: 'exa', maxResults: 8, timeout: 8_000, tag: 'editorial.second-search' })
    expect(out.status).toBe('ok')
    expect(out.sources!.map((s) => s.url)).toEqual([
      'https://www.khaleejtimes.com/lifestyle/salman-khan-dubai-beautyworld',
      'https://integratormedia.com/2026/10/04/salman-khan-kenz-de-rasasi/',
    ])
    expect(out.sources![0]).not.toHaveProperty('published_date')
    expect(out.sources![1].published_date).toBe('2026-10-04')
  })

  it('no key, a failed call, or nothing back is never a throw', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '')
    expect(await exaWebSearch('q', 'general', OPTIONS)).toEqual({ sources: null, status: 'unavailable' })
    expect(callOpenRouterWithCitations).not.toHaveBeenCalled()
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    callOpenRouterWithCitations.mockRejectedValue(new Error('timeout'))
    expect(await exaWebSearch('q', 'general', OPTIONS)).toEqual({ sources: null, status: 'unavailable' })
    callOpenRouterWithCitations.mockResolvedValue({ content: 'OK', citations: [] })
    expect(await exaWebSearch('q', 'general', OPTIONS)).toEqual({ sources: null, status: 'empty' })
  })
})

describe('dateFromUrl', () => {
  it('reads a day or a month from the address, and nothing else', () => {
    expect(dateFromUrl('https://a.com/2026/10/02/story/')).toEqual({ day: '2026-10-02' })
    expect(dateFromUrl('https://a.com/news/2026-10-04-story')).toEqual({ day: '2026-10-04' })
    expect(dateFromUrl('https://a.com/2026/09/story')).toEqual({ monthEnd: '2026-09-30' })
    expect(dateFromUrl('https://a.com/2026/02/story')).toEqual({ monthEnd: '2026-02-28' })
    expect(dateFromUrl('https://gulfnews.com/uae/story-1.500634460')).toBeNull()
    expect(dateFromUrl('https://a.com/product/20261/')).toBeNull()
    expect(dateFromUrl('not a url')).toBeNull()
  })
})
