import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ call: vi.fn() }))
vi.mock('@/lib/ai/openrouter', async (original) => ({
  ...(await original<typeof import('@/lib/ai/openrouter')>()),
  callOpenRouterWithFinishReason: (...args: unknown[]) => mocks.call(...args),
}))

import {
  cleanLibraryQuery,
  interleaveLibraryQueries,
  photoLibraryQueries,
  PHOTO_LIBRARY_QUERIES_TAG,
} from '@/lib/content/photo-library-queries'

const slides = [
  { position: 2, headline: 'Huawei leans on homegrown chips', body: 'The Kirin chip is made in China.' },
  { position: 3, headline: 'Why it matters', body: 'Export curbs cut access to advanced chipmaking tools.' },
]

describe('ENG-982 — free-library queries from each uncovered slide', () => {
  const key = process.env.OPENROUTER_API_KEY
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.OPENROUTER_API_KEY = 'test'
  })
  afterEach(() => {
    if (key === undefined) delete process.env.OPENROUTER_API_KEY
    else process.env.OPENROUTER_API_KEY = key
  })

  it('reads each slide\'s queries from one tagged call, cleaned, at most two each, only for the slides asked about', async () => {
    mocks.call.mockResolvedValueOnce({
      finishReason: 'stop',
      content: JSON.stringify({ slides: [
        { position: 2, queries: ['Huawei Kirin chip', 'semiconductor wafer!', 'Huawei Kirin chip', 'third'] },
        { position: 3, queries: ['chipmaking lithography machine', '2026'] },
        { position: 9, queries: ['not asked'] },
      ] }),
    })
    const result = await photoLibraryQueries({ articleTitle: 'Huawei Mate 90', slides })
    expect(result.status).toBe('completed')
    expect([...result.bySlide]).toEqual([
      [2, ['Huawei Kirin chip', 'semiconductor wafer']],
      [3, ['chipmaking lithography machine']],
    ])
    const [, prompt, options] = mocks.call.mock.calls[0]
    expect(prompt).toContain('Huawei leans on homegrown chips')
    expect(options).toMatchObject({ tag: PHOTO_LIBRARY_QUERIES_TAG, responseFormat: { type: 'json_object' } })
  })

  it('fails open: a truncated, unreadable or failed reply gives no queries; no slides or no key asks nothing', async () => {
    mocks.call.mockResolvedValueOnce({ finishReason: 'length', content: '{"slides":[' })
    expect(await photoLibraryQueries({ articleTitle: 't', slides })).toMatchObject({ status: 'failed', bySlide: new Map() })
    mocks.call.mockResolvedValueOnce({ finishReason: 'stop', content: 'no json here' })
    expect(await photoLibraryQueries({ articleTitle: 't', slides })).toMatchObject({ status: 'failed' })
    mocks.call.mockRejectedValueOnce(new Error('timeout'))
    expect(await photoLibraryQueries({ articleTitle: 't', slides })).toMatchObject({ status: 'failed', error: 'timeout' })
    expect(await photoLibraryQueries({ articleTitle: 't', slides: [] })).toMatchObject({ status: 'skipped' })
    delete process.env.OPENROUTER_API_KEY
    expect(await photoLibraryQueries({ articleTitle: 't', slides })).toMatchObject({ status: 'skipped' })
    expect(mocks.call).toHaveBeenCalledTimes(3)
  })

  it('a query a library can answer: 1–5 words, no punctuation, not just a number', () => {
    expect(cleanLibraryQuery('  Dubai Metro — train ')).toBe('Dubai Metro train')
    expect(cleanLibraryQuery("Abu Dhabi's Corniche")).toBe("Abu Dhabi's Corniche")
    expect(cleanLibraryQuery('2026')).toBeNull()
    expect(cleanLibraryQuery('ab')).toBeNull()
    expect(cleanLibraryQuery('one two three four five six')).toBeNull()
  })

  it('orders the queries each slide\'s best first, then each slide\'s second, then the fallbacks, without repeats', () => {
    const bySlide = new Map([[3, ['robot arm', 'data centre']], [2, ['semiconductor wafer', 'Robot Arm']]])
    expect(interleaveLibraryQueries(bySlide, ['Huawei', 'semiconductor wafer'], 4)).toEqual(['semiconductor wafer', 'robot arm', 'data centre', 'Huawei'])
    expect(interleaveLibraryQueries(new Map(), ['Dubai', 'Blue Line'], 3)).toEqual(['Dubai', 'Blue Line'])
  })
})
