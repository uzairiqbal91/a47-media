import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'

import {
  authorityScore,
  depthScore,
  rankSearchedSurvivors,
  recencyScore,
  researchRecencySourceRecords,
  scoreSearchedSource,
  undatedDropRecords,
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
  /** ENG-276 — the gate's verdict. Defaults to `on_topic`, the ordinary case. */
  relevance?: SearchedSource['relevance']
  sourceClass?: SearchedSource['sourceClass']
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
    headSlice: excerpt,
    relevance: options.relevance ?? { verdict: 'on_topic', score: 9 },
    ...(options.sourceClass ? { sourceClass: options.sourceClass } : {}),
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
      // ENG-276 R4/KTD6 — the fourth component is persisted too, so ENG-338's study stays
      // reproducible from the audit record alone rather than needing the judge re-run.
      relevance: expect.any(Number),
      total: expect.any(Number),
      undated: false,
      // ENG-339 — persisted on every row, including false, so a later study can ask how often a
      // client's declared outlet fired without re-deriving it. `false` here is not incidental: this
      // call passes no `declaredOutlets`, which is the ENG-335 behaviour ENG-338 measured.
      client_declared: false,
    }])
  })

  it('ENG-339 — a client-declared outlet raises authority, and only for that client', () => {
    // The guard that keeps ENG-338's measured ordering intact: identical source, identical clock,
    // scored twice. Without a declared set the score must be byte-identical to what shipped.
    const source = searched({
      url: 'https://www.khaleejtimes.com/business/x', published: NOW.toISOString(),
      provider: 'tavily', providerIndex: 0,
    })
    const opts = { posture: 'current_news' as const, effectiveDays: 30 as const, now: NOW }

    const undeclared = rankSearchedSurvivors([source], opts)[0]!.ranking
    const declared = rankSearchedSurvivors([source], {
      ...opts, declaredOutlets: new Set(['khaleejtimes']),
    })[0]!.ranking

    expect(undeclared.clientDeclared).toBe(false)
    expect(declared.clientDeclared).toBe(true)
    expect(declared.authority).toBeGreaterThan(undeclared.authority)
    expect(declared.total).toBeGreaterThan(undeclared.total)
    // Nothing else may move — the boost is an authority signal, not a re-weighting.
    expect(declared.recency).toBe(undeclared.recency)
    expect(declared.depth).toBe(undeclared.depth)
    expect(declared.relevance).toBe(undeclared.relevance)

    // A different client's list must not touch it.
    const otherClient = rankSearchedSurvivors([source], {
      ...opts, declaredOutlets: new Set(['thestar', 'malaysiakini']),
    })[0]!.ranking
    expect(otherClient.authority).toBe(undeclared.authority)
    expect(otherClient.total).toBe(undeclared.total)
  })

  it('ENG-276 — an UNJUDGED source persists relevance as null, never as a zero', () => {
    // The distinction ENG-338 depends on. A zero would read as "measured, maximally off-topic"; the
    // truth is "never measured", and a study that averaged those zeros in would understate the
    // relevance of every corpus that hit a judge outage.
    const source = searched({
      url: 'https://a.example/1',
      published: NOW.toISOString(),
      relevance: { verdict: 'judge_failed', score: null },
    })
    const ranked = rankSearchedSurvivors([source], { posture: 'current_news', effectiveDays: 30, now: NOW })
    expect(researchRecencySourceRecords(ranked)[0].relevance).toBeNull()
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

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// ENG-276 U3 — relevance as the fourth ranking component (R4 / KTD6)
// ═══════════════════════════════════════════════════════════════════════════════════════════════

describe('ENG-276 U3 — relevance as a ranking component (R4 / KTD6)', () => {
  /** Two sources identical in every shipped component, differing only in relevance verdict. */
  const pair = (a: SearchedSource['relevance'], b: SearchedSource['relevance']) => [
    searched({ url: 'https://a.example/1', published: NOW.toISOString(), providerIndex: 0, relevance: a }),
    searched({ url: 'https://b.example/1', published: NOW.toISOString(), providerIndex: 1, relevance: b }),
  ]

  it('KD1 — a tangential source ranks BELOW an on-topic one at equal recency, authority and depth', () => {
    const [onTopic, tangential] = pair({ verdict: 'on_topic', score: 9 }, { verdict: 'tangential', score: 4 })
    // Deliberately handed to the ranker tangential-FIRST, so a pass cannot be input order surviving.
    const ranked = rankSearchedSurvivors([tangential, onTopic], {
      posture: 'current_news', effectiveDays: 30, now: NOW,
    })
    expect(urls(ranked)).toEqual(['https://a.example/1', 'https://b.example/1'])
    expect(ranked[0].ranking.total).toBeGreaterThan(ranked[1].ranking.total)
  })

  it('the same holds under evergreen posture, where recency contributes nothing', () => {
    const [onTopic, tangential] = pair({ verdict: 'on_topic', score: 9 }, { verdict: 'tangential', score: 4 })
    const ranked = rankSearchedSurvivors([tangential, onTopic], {
      posture: 'evergreen', effectiveDays: null, now: NOW,
    })
    expect(urls(ranked)[0]).toBe('https://a.example/1')
  })

  it('KTD5 — a judge_failed source scores on the RENORMALIZED three, not a zeroed four', () => {
    // The precise claim, not an inequality: with the shipped table the renormalized weights are
    // exactly ENG-335's (0.6 / 0.3 / 0.1), so an unjudged source's total equals what it would have
    // scored before this ticket existed — to the digit.
    const source = searched({
      url: 'https://a.example/1',
      published: NOW.toISOString(),
      relevance: { verdict: 'judge_failed', score: null },
    })
    const [ranked] = rankSearchedSurvivors([source], {
      posture: 'current_news', effectiveDays: 30, now: NOW,
    })
    const { recency, authority, depth } = ranked.ranking
    expect(ranked.ranking.relevance).toBeNull()
    expect(ranked.ranking.total).toBeCloseTo(recency * 0.6 + authority * 0.3 + depth * 0.1, 10)
  })

  it('a judge_failed source is NOT punished — it outranks a tangential peer, as if unjudged', () => {
    // The failure this guards. Substituting 0 for a missing verdict would sink every source in a run
    // where the judge was down, below even the material the gate meant to demote. An outage on our
    // side must not reorder a corpus.
    const [unjudged, tangential] = pair(
      { verdict: 'judge_failed', score: null },
      { verdict: 'tangential', score: 4 },
    )
    const ranked = rankSearchedSurvivors([tangential, unjudged], {
      posture: 'current_news', effectiveDays: 30, now: NOW,
    })
    expect(urls(ranked)[0]).toBe('https://a.example/1')
  })

  it('relevance does not OVERTURN a genuinely better source — a tangential fresh page beats a stale on-topic one', () => {
    // The other half of KD1: borderline material sinks, it does not vanish, and nothing wins on
    // aboutness alone. A 20% component that could invert recency in a news window would be a
    // relevance-first ordering wearing a weighted one's clothes.
    const stale = searched({
      url: 'https://stale.example/1',
      published: new Date(NOW.getTime() - 29 * 24 * 60 * 60 * 1000).toISOString(),
      relevance: { verdict: 'on_topic', score: 9 },
    })
    const fresh = searched({
      url: 'https://fresh.example/1',
      published: NOW.toISOString(),
      providerIndex: 1,
      relevance: { verdict: 'tangential', score: 4 },
    })
    const ranked = rankSearchedSurvivors([stale, fresh], {
      posture: 'current_news', effectiveDays: 30, now: NOW,
    })
    expect(urls(ranked)[0]).toBe('https://fresh.example/1')
  })
})

describe('ENG-276 KTD8 — the undated drop is finally audited', () => {
  const undated = () => searched({ url: 'https://a.example/1', provider: 'tavily' })

  it('records the undated removal the ranker makes silently', () => {
    const options = { posture: 'current_news' as const, effectiveDays: 2, now: NOW }
    const sources = [undated()]
    // The ranker removes it...
    expect(rankSearchedSurvivors(sources, options)).toHaveLength(0)
    // ...and the audit builder now says so, which nothing could before.
    expect(undatedDropRecords(sources, options)).toEqual([
      { url: 'https://a.example/1', provider: 'tavily', reason: 'undated' },
    ])
  })

  it('the two functions agree exactly — a source the ranker KEEPS is never recorded as dropped', () => {
    // One predicate, two readers. This is the property that keeps the record from drifting into
    // describing removals that did not happen, which is worse than no record at all.
    const options = { posture: 'current_news' as const, effectiveDays: 30, now: NOW }
    const sources = [undated()]
    expect(rankSearchedSurvivors(sources, options)).toHaveLength(1)
    expect(undatedDropRecords(sources, options)).toEqual([])
  })

  it('the fallback provider is never recorded as an undated drop (R9 exempts it)', () => {
    const options = { posture: 'current_news' as const, effectiveDays: 2, now: NOW }
    const sources = [searched({ url: 'https://g.example/1', provider: 'grok' })]
    expect(rankSearchedSurvivors(sources, options)).toHaveLength(1)
    expect(undatedDropRecords(sources, options)).toEqual([])
  })
})
