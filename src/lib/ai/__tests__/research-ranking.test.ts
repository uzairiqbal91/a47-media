import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'

import {
  authorityScore,
  depthScore,
  rankSearchedSurvivors,
  recencyScore,
  researchRecencySourceRecords,
  scoreSearchedSource,
} from '@/lib/ai/research-ranking'
import type { SearchedSource } from '@/lib/ai/research-topic'
import { EXCERPT_MAX_CHARS, MIN_EXCERPT_CHARS } from '@/lib/content/source-budget'

const NOW = new Date('2026-08-18T04:00:00.000Z')

/** A searched survivor, with only the fields the scorer actually reads varied per test. */
function searched(options: {
  url: string
  published?: string
  excerptChars?: number
  provider?: 'tavily' | 'grok'
  providerIndex?: number
  excerptVersion?: number
}): SearchedSource {
  const excerpt = 'x'.repeat(options.excerptChars ?? EXCERPT_MAX_CHARS)
  return {
    candidate: {
      title: options.url,
      url: options.url,
      ...(options.published ? { published_date: options.published } : {}),
    },
    finalUrl: options.url,
    excerpt,
    excerptHash: createHash('sha256').update(excerpt).digest('hex'),
    excerptVersion: options.excerptVersion ?? 2,
    score: 9,
    provider: options.provider ?? 'tavily',
    providerIndex: options.providerIndex ?? 0,
  }
}

const urls = (ranked: readonly SearchedSource[]) => ranked.map((s) => s.candidate.url)

describe('the three component scores (R7, R8 / KTD5)', () => {
  it('recency falls from 1 at the window opening to 0 at its edge, and floors there', () => {
    const fresh = searched({ url: 'https://a.example/1', published: NOW.toISOString() })
    const halfway = searched({ url: 'https://b.example/1', published: '2026-08-03T04:00:00.000Z' })
    const ancient = searched({ url: 'https://c.example/1', published: '2024-01-01T00:00:00.000Z' })

    expect(recencyScore(fresh, 30, NOW)).toBeCloseTo(1, 5)
    expect(recencyScore(halfway, 30, NOW)).toBeCloseTo(0.5, 5)
    // Out of the window floors at 0 rather than going negative — how far outside is not rankable.
    expect(recencyScore(ancient, 30, NOW)).toBe(0)
  })

  it('an undated source scores no recency at all', () => {
    expect(recencyScore(searched({ url: 'https://a.example/1' }), 30, NOW)).toBe(0)
  })

  it('an UNBOUNDED window still discriminates — it normalises against a year', () => {
    const recent = searched({ url: 'https://a.example/1', published: '2026-08-17T04:00:00.000Z' })
    const old = searched({ url: 'https://b.example/1', published: '2026-03-01T00:00:00.000Z' })

    expect(recencyScore(recent, null, NOW)).toBeGreaterThan(recencyScore(old, null, NOW))
    expect(recencyScore(recent, null, NOW)).toBeLessThanOrEqual(1)
  })

  it('a garbage publish date is treated as no date, never as a parse crash', () => {
    const junk = searched({ url: 'https://a.example/1', published: 'sometime last spring' })
    expect(recencyScore(junk, 30, NOW)).toBe(0)
    expect(scoreSearchedSource(junk, 'current_news', 30, NOW).undated).toBe(true)
  })

  it('a press-release wire scores LOWER authority than a .gov.my host, all else equal', () => {
    const wire = searched({ url: 'https://www.prnewswire.com/story', published: NOW.toISOString() })
    const official = searched({ url: 'https://www.mof.gov.my/story', published: NOW.toISOString() })

    expect(authorityScore(wire)).toBeLessThan(authorityScore(official))
  })

  it('scores an aggregator down by host AND by roundup path', () => {
    const plain = searched({ url: 'https://outlet.example/story' })
    const byHost = searched({ url: 'https://news.google.com/story' })
    const byPath = searched({ url: 'https://outlet.example/tag/malaysia' })

    expect(authorityScore(byHost)).toBeLessThan(authorityScore(plain))
    expect(authorityScore(byPath)).toBeLessThan(authorityScore(plain))
  })

  it('an unrecognised outlet is neither rewarded nor punished — there is no tier list', () => {
    const unknown = searched({ url: 'https://some-local-paper.example/story' })
    const alsoUnknown = searched({ url: 'https://another-masthead.example/story' })

    expect(authorityScore(unknown)).toBe(authorityScore(alsoUnknown))
  })

  it('depth rises with excerpt length on a curve anchored to the budget constants', () => {
    const stub = searched({ url: 'https://a.example/1', excerptChars: 400 })
    const thin = searched({ url: 'https://b.example/1', excerptChars: MIN_EXCERPT_CHARS })
    const full = searched({ url: 'https://c.example/1', excerptChars: EXCERPT_MAX_CHARS })

    expect(depthScore(full)).toBeCloseTo(1, 5)
    expect(depthScore(thin)).toBeLessThan(depthScore(full))
    expect(depthScore(stub)).toBeLessThan(depthScore(thin))
    // The steep part of the curve is BELOW the thin line: stub→thin must gain more than thin→full.
    expect(depthScore(thin) - depthScore(stub)).toBeGreaterThan(depthScore(full) - depthScore(thin))
  })

  it('a pre-contract excerpt scores no depth — page chrome is not evidence', () => {
    const legacy = searched({ url: 'https://a.example/1', excerptChars: EXCERPT_MAX_CHARS, excerptVersion: 1 })
    expect(depthScore(legacy)).toBe(0)
  })
})

describe('the undated partition and drop (R9 / AE3)', () => {
  const dated = searched({ url: 'https://dated.example/1', published: '2026-08-18T00:00:00.000Z' })
  // A high-authority undated source: official host, full excerpt — everything except a date.
  const undatedStrong = searched({ url: 'https://www.mof.gov.my/story', excerptChars: EXCERPT_MAX_CHARS })

  it('AE3 — an undated searched source is DROPPED at a 24-hour window', () => {
    const ranked = rankSearchedSurvivors([dated, undatedStrong], {
      posture: 'current_news', effectiveDays: 1, now: NOW,
    })

    expect(urls(ranked)).toEqual([dated.candidate.url])
  })

  it('AE3 — at 30 days the same source is kept but ranks BELOW every dated one', () => {
    const ranked = rankSearchedSurvivors([undatedStrong, dated], {
      posture: 'current_news', effectiveDays: 30, now: NOW,
    })

    expect(urls(ranked)).toEqual([dated.candidate.url, undatedStrong.candidate.url])
  })

  it('a stale-but-dated source still outranks an undated one under a news window', () => {
    const stale = searched({ url: 'https://stale.example/1', published: '2025-03-04T00:00:00.000Z' })
    const ranked = rankSearchedSurvivors([undatedStrong, stale], {
      posture: 'current_news', effectiveDays: 30, now: NOW,
    })

    // `stale` scores ZERO recency — it is outside the window — and still wins, because the partition
    // is absolute: R9 says every dated searched source outranks every undated one.
    expect(urls(ranked)).toEqual([stale.candidate.url, undatedStrong.candidate.url])
  })

  it('EVERGREEN applies no partition and drops nothing', () => {
    const ranked = rankSearchedSurvivors([dated, undatedStrong], {
      posture: 'evergreen', effectiveDays: 1, now: NOW,
    })

    expect(ranked).toHaveLength(2)
    // Evergreen zeroes recency, so the official full-text source wins on authority + depth.
    expect(urls(ranked)[0]).toBe(undatedStrong.candidate.url)
  })

  it('a FALLBACK-provider undated source is never dropped — the R9 exemption', () => {
    const fallbackUndated = searched({ url: 'https://grok.example/1', provider: 'grok' })
    const ranked = rankSearchedSurvivors([fallbackUndated], {
      posture: 'current_news', effectiveDays: 1, now: NOW,
    })

    expect(urls(ranked)).toEqual([fallbackUndated.candidate.url])
  })
})

describe('the ordering itself (R7, R10, R11)', () => {
  it('the same survivors order DIFFERENTLY under news and evergreen weights', () => {
    // Same-day coverage from an ordinary outlet, versus a near-edge-of-window official source.
    // Under news weights recency dominates; under evergreen it is worth nothing at all.
    const freshOrdinary = searched({
      url: 'https://fresh.example/1', published: NOW.toISOString(), excerptChars: EXCERPT_MAX_CHARS, providerIndex: 0,
    })
    const olderOfficial = searched({
      url: 'https://www.mof.gov.my/story', published: '2026-07-24T04:00:00.000Z', excerptChars: EXCERPT_MAX_CHARS, providerIndex: 1,
    })

    const news = rankSearchedSurvivors([freshOrdinary, olderOfficial], {
      posture: 'current_news', effectiveDays: 30, now: NOW,
    })
    const evergreen = rankSearchedSurvivors([freshOrdinary, olderOfficial], {
      posture: 'evergreen', effectiveDays: 30, now: NOW,
    })

    expect(urls(news)[0]).toBe(freshOrdinary.candidate.url)
    expect(urls(evergreen)[0]).toBe(olderOfficial.candidate.url)
  })

  it('captures the provider index BEFORE reordering — ENG-338 needs the frozen baseline', () => {
    const first = searched({ url: 'https://a.example/1', published: '2026-01-01T00:00:00.000Z', providerIndex: 0 })
    const second = searched({ url: 'https://b.example/1', published: NOW.toISOString(), providerIndex: 1 })

    const ranked = rankSearchedSurvivors([first, second], {
      posture: 'current_news', effectiveDays: 365, now: NOW,
    })

    // Our order flipped them; the provider's own positions are untouched.
    expect(urls(ranked)).toEqual([second.candidate.url, first.candidate.url])
    expect(ranked.map((s) => s.providerIndex)).toEqual([1, 0])
  })

  it('ties keep provider order, so a rerun of the same inputs is reproducible', () => {
    const a = searched({ url: 'https://a.example/1', published: NOW.toISOString(), providerIndex: 0 })
    const b = searched({ url: 'https://b.example/1', published: NOW.toISOString(), providerIndex: 1 })
    const c = searched({ url: 'https://c.example/1', published: NOW.toISOString(), providerIndex: 2 })

    const forwards = rankSearchedSurvivors([a, b, c], { posture: 'current_news', effectiveDays: 30, now: NOW })
    const shuffled = rankSearchedSurvivors([c, a, b], { posture: 'current_news', effectiveDays: 30, now: NOW })

    expect(urls(forwards)).toEqual(urls(shuffled))
    expect(urls(forwards)).toEqual([a.candidate.url, b.candidate.url, c.candidate.url])
  })

  it('never mutates the array it was handed', () => {
    const a = searched({ url: 'https://a.example/1', published: '2026-01-01T00:00:00.000Z', providerIndex: 0 })
    const b = searched({ url: 'https://b.example/1', published: NOW.toISOString(), providerIndex: 1 })
    const input = [a, b]

    rankSearchedSurvivors(input, { posture: 'current_news', effectiveDays: 365, now: NOW })

    expect(urls(input)).toEqual([a.candidate.url, b.candidate.url])
  })
})

describe('the persisted audit rows (R10 / KTD6)', () => {
  it('carries url, provider, provider order and every component score', () => {
    const source = searched({
      url: 'https://a.example/1', published: NOW.toISOString(), provider: 'tavily', providerIndex: 3,
    })
    const ranked = rankSearchedSurvivors([source], { posture: 'current_news', effectiveDays: 30, now: NOW })

    expect(researchRecencySourceRecords(ranked)).toEqual([{
      url: 'https://a.example/1',
      provider: 'tavily',
      provider_index: 3,
      recency: expect.any(Number),
      authority: expect.any(Number),
      depth: expect.any(Number),
      total: expect.any(Number),
      undated: false,
    }])
  })

  it('separates the primary and fallback populations, which is what the study compares', () => {
    const primary = searched({ url: 'https://a.example/1', provider: 'tavily', published: NOW.toISOString() })
    const fallback = searched({ url: 'https://b.example/1', provider: 'grok', published: NOW.toISOString() })
    const ranked = rankSearchedSurvivors([primary, fallback], {
      posture: 'current_news', effectiveDays: 30, now: NOW,
    })

    expect(researchRecencySourceRecords(ranked).map((r) => r.provider).sort()).toEqual(['grok', 'tavily'])
  })
})
