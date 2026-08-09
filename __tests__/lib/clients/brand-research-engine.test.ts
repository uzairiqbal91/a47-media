/**
 * O5 — `runBrandDeepResearch`: a bounded, cost-capped web sweep + synthesis.
 *
 * search + synth are injected so the engine is exercised without hitting the network. The cost cap
 * is the hard bound on spend per "Run deep research" click.
 *
 * COMPETITORS ONLY (2026-08-10). The engine used to run up to four queries and synthesize five
 * findings; ENG-241 deleted the fields for four of them, and the engine was then narrowed to match
 * rather than keep paying for output with no destination. These tests pin the narrowing in both
 * directions — one query is issued, and a model that still volunteers the old keys has them
 * dropped rather than carried.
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
    }),
  )

describe('runBrandDeepResearch', () => {
  it('runs ONE competitor query, synthesizes, and stays well under the default cap', async () => {
    const search = vi.fn(twoSources)
    const synth = vi.fn(synthJson)

    const result = await runBrandDeepResearch({
      clientName: 'berita ks',
      searchFn: search,
      synthFn: synth,
    })

    expect(search).toHaveBeenCalledTimes(1)
    // The query itself is asserted, not just the count: the point of the narrowing is WHICH
    // question is asked. A refactor that kept one query but made it the audience sweep would pass
    // a bare count assertion.
    expect(search.mock.calls[0][0]).toBe('berita ks competitors similar publications media outlets')
    expect(synth).toHaveBeenCalledTimes(1)
    expect(result.sources.length).toBe(2)
    expect(result.findings.competitors).toContain('Bernama')
    expect(result.capped).toBe(false)
    // 1 search (0.02) + 1 synth (0.03) = 0.05 — was 0.11 with the four-query sweep.
    expect(result.costUsd).toBeCloseTo(0.05, 5)
    expect(result.costUsd).toBeLessThanOrEqual(BRAND_RESEARCH_COST_CAP_USD)
  })

  it('asks about NOTHING but competitors — no audience, positioning or beat-coverage sweep', async () => {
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

    expect(result.findings).toEqual({ competitors: ['Bernama'] })
    expect(Object.keys(result.findings)).toEqual(['competitors'])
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

    // 0.04: allows the search (0.02); synth (0.02 + 0.03 = 0.05) exceeds it.
    const result = await runBrandDeepResearch({
      clientName: 'berita ks',
      costCapUsd: 0.04,
      searchFn: search,
      synthFn: synth,
    })

    expect(result.searchesRun).toBe(1)
    expect(synth).not.toHaveBeenCalled()
    // synthesis skipped → findings stay empty, but sources are still returned (and still cost).
    expect(result.findings.competitors).toEqual([])
    expect(result.sources.length).toBe(2)
    expect(result.capped).toBe(true)
    expect(result.costUsd).toBeLessThanOrEqual(0.04)
  })
})
