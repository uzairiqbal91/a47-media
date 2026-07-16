/**
 * O5 — `runBrandDeepResearch`: bounded, cost-capped web sweep + synthesis.
 *
 * search + synth are injected so the engine is exercised without hitting the network. The cost cap
 * is the hard bound on spend per "Run deep research" click.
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
      differentiation: 'Fast local politics.',
      categoryConventions: ['breaking-first'],
      primaryAudience: 'Urban Malay readers',
      audienceSignals: ['politics'],
      platformMix: ['Facebook', 'TikTok'],
    }),
  )

describe('runBrandDeepResearch', () => {
  it('runs the sweep, synthesizes findings, dedupes sources, and stays under the default cap', async () => {
    const search = vi.fn(twoSources)
    const synth = vi.fn(synthJson)

    const result = await runBrandDeepResearch({
      clientName: 'berita ks',
      beats: ['politics'],
      searchFn: search,
      synthFn: synth,
    })

    // 4 queries (3 base + 1 beats), 2 sources each = 8 raw, all unique URLs.
    expect(search).toHaveBeenCalledTimes(4)
    expect(synth).toHaveBeenCalledTimes(1)
    expect(result.sources.length).toBe(8)
    expect(result.findings.competitors).toContain('Bernama')
    expect(result.findings.primaryAudience).toBe('Urban Malay readers')
    expect(result.capped).toBe(false)
    // 4 searches (0.02) + 1 synth (0.03) = 0.11, well under the 0.50 default cap.
    expect(result.costUsd).toBeCloseTo(0.11, 5)
    expect(result.costUsd).toBeLessThanOrEqual(BRAND_RESEARCH_COST_CAP_USD)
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

  it('a mid cap runs some searches but skips synthesis, staying under cap', async () => {
    const search = vi.fn(twoSources)
    const synth = vi.fn(synthJson)

    // 0.05: allows 2 searches (0.04); a 3rd (0.06) exceeds; synth (0.04+0.03=0.07) also exceeds.
    const result = await runBrandDeepResearch({
      clientName: 'berita ks',
      costCapUsd: 0.05,
      searchFn: search,
      synthFn: synth,
    })

    expect(result.searchesRun).toBe(2)
    expect(synth).not.toHaveBeenCalled()
    // synthesis skipped → findings stay empty, but sources are still returned.
    expect(result.findings.competitors).toEqual([])
    expect(result.sources.length).toBe(4)
    expect(result.capped).toBe(true)
    expect(result.costUsd).toBeLessThanOrEqual(0.05)
  })
})
