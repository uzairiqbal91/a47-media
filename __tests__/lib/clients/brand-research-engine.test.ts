/**
 * O5 — `runBrandDeepResearch`: a bounded, cost-capped web sweep + synthesis.
 *
 * search + synth are injected so the engine is exercised without hitting the network. The cost cap
 * is the hard bound on spend per "Run deep research" click.
 *
 * COMPETITORS AND HOW THEY PUBLISH. The engine used to run up to four queries and synthesize five
 * findings; ENG-241 deleted the fields for four of them, and the engine was narrowed to match
 * rather than keep paying for output with no destination. ENG-421 R17a widened it by exactly one —
 * a publishing-pattern pass whose reader is the human review document, named in the schema.
 *
 * These tests pin the boundary in both directions: the two queries that ARE issued are asserted by
 * their text (a refactor that kept the count but asked the audience question would pass a bare
 * count), and a model that still volunteers the deleted keys has them dropped rather than carried.
 */
import { describe, it, expect, vi } from 'vitest'
import {
  runBrandDeepResearch,
  BRAND_RESEARCH_COST_CAP_USD,
} from '@/lib/clients/brand-research-engine'
import type { WebSource } from '@/lib/ai/research-topic'

// Unique URLs PER QUERY (queries differ in full text) so the engine's URL-dedup doesn't collapse
// distinct searches — each search contributes 2 fresh sources.
const twoSources = (q: string): Promise<WebSource[]> => {
  const slug = encodeURIComponent(q)
  return Promise.resolve([
    { title: `About ${q}`, url: `https://ex.com/${slug}-1`, summary: 's' },
    { title: `More ${q}`, url: `https://ex.com/${slug}-2`, summary: 's' },
  ])
}

const synthJson = () =>
  Promise.resolve(
    JSON.stringify({
      competitors: ['Bernama', 'Utusan', 'berita ks'], // engine trusts the model; merge de-selfs elsewhere
      competitor_patterns: ['Bernama — daily wire copy, few explainers'],
    }),
  )

describe('runBrandDeepResearch', () => {
  it('runs the TWO competitor queries, synthesizes, and stays well under the default cap', async () => {
    const search = vi.fn(twoSources)
    const synth = vi.fn(synthJson)

    const result = await runBrandDeepResearch({
      clientName: 'berita ks',
      searchFn: search,
      synthFn: synth,
    })

    expect(search).toHaveBeenCalledTimes(2)
    // The queries themselves are asserted, not just the count: the point is WHICH questions are
    // asked. A refactor that kept two queries but made one the audience sweep would pass a bare
    // count assertion.
    expect(search.mock.calls[0][0]).toBe('berita ks competitors similar publications media outlets')
    expect(search.mock.calls[1][0]).toBe(
      'berita ks competitors coverage topics formats publishing frequency editorial',
    )
    expect(synth).toHaveBeenCalledTimes(1)
    expect(result.sources.length).toBe(4)
    expect(result.findings.competitors).toContain('Bernama')
    expect(result.findings.competitorPatterns).toContain('Bernama — daily wire copy, few explainers')
    expect(result.capped).toBe(false)
    // 2 searches (0.04) + 1 synth (0.03) = 0.07, against a 0.50 cap.
    expect(result.costUsd).toBeCloseTo(0.07, 5)
    expect(result.costUsd).toBeLessThanOrEqual(BRAND_RESEARCH_COST_CAP_USD)
  })

  it('asks about NOTHING but competitors and how they publish — no audience or positioning sweep', async () => {
    const search = vi.fn(twoSources)
    await runBrandDeepResearch({
      clientName: 'berita ks',
      searchFn: search,
      synthFn: synthJson,
    })

    const asked = search.mock.calls.map((c) => c[0]).join(' | ')
    expect(asked).not.toMatch(/audience|readership|demographics/i)
    expect(asked).not.toMatch(/positioning|mission|editorial focus/i)
    expect(asked).not.toMatch(/recent coverage/i)
  })

  it('drops the deleted keys when the model still volunteers them', async () => {
    // The synthesis prompt asks for one key, but it is a language model reading a schema, not a
    // compiler. Anything outside `competitors` must be dropped at the boundary rather than carried
    // into the merge as payload nothing reads — the exact failure ENG-241's review found twice.
    const chattySynth = () =>
      Promise.resolve(
        JSON.stringify({
          competitors: ['Bernama'],
          differentiation: 'Fast local politics.',
          categoryConventions: ['breaking-first'],
          primaryAudience: 'Urban Malay readers',
          audienceSignals: ['politics'],
          platformMix: ['Facebook', 'TikTok'],
        }),
      )

    const result = await runBrandDeepResearch({
      clientName: 'berita ks',
      searchFn: twoSources,
      synthFn: chattySynth,
    })

    expect(result.findings).toEqual({ competitors: ['Bernama'], competitorPatterns: [] })
    expect(Object.keys(result.findings).sort()).toEqual(['competitorPatterns', 'competitors'])
  })

  it('a cap below one search cost runs ZERO searches (capped, no spend, no findings)', async () => {
    const search = vi.fn(twoSources)
    const synth = vi.fn(synthJson)

    const result = await runBrandDeepResearch({
      clientName: 'berita ks',
      costCapUsd: 0.01, // < SEARCH_COST (0.02)
      searchFn: search,
      synthFn: synth,
    })

    expect(search).not.toHaveBeenCalled()
    expect(synth).not.toHaveBeenCalled()
    expect(result.searchesRun).toBe(0)
    expect(result.sources).toEqual([])
    expect(result.costUsd).toBe(0)
    expect(result.capped).toBe(true)
  })

  it('a cap that affords the search but not synthesis returns sources with empty findings', async () => {
    const search = vi.fn(twoSources)
    const synth = vi.fn(synthJson)

    // 0.04: allows both searches (0.02 each); synth (0.04 + 0.03 = 0.07) exceeds it.
    const result = await runBrandDeepResearch({
      clientName: 'berita ks',
      costCapUsd: 0.04,
      searchFn: search,
      synthFn: synth,
    })

    // 0.04 affords BOTH searches (0.02 + 0.02) and then stops: synthesis would be 0.07.
    expect(result.searchesRun).toBe(2)
    expect(synth).not.toHaveBeenCalled()
    // synthesis skipped → findings stay empty, but sources are still returned (and still cost).
    expect(result.findings.competitors).toEqual([])
    expect(result.findings.competitorPatterns).toEqual([])
    expect(result.sources.length).toBe(4)
    expect(result.capped).toBe(true)
    expect(result.costUsd).toBeLessThanOrEqual(0.04)
  })
})
