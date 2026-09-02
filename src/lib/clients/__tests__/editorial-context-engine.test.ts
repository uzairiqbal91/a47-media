import { describe, expect, it, vi } from 'vitest'

import { runEditorialContextResearch } from '../editorial-context-engine'

/**
 * ENG-477 — the §9 / §14 sweep.
 *
 * The assertions that matter are all about REFUSING things, because that is what separates research
 * from a plausible-sounding list: an entry whose citation is not a URL the search returned is
 * dropped, and a sweep that finds nothing says so rather than filling the fields.
 *
 * The search and synthesis are injected, so nothing here reaches a provider.
 */

const SOURCES = [
  { url: 'https://example.com/gulf-media', title: 'Gulf media landscape', summary: '…' },
  { url: 'https://example.com/regulator', title: 'The regulator', summary: '…' },
]

function run(synthJson: unknown, opts: { sources?: typeof SOURCES } = {}) {
  return runEditorialContextResearch({
    clientName: 'Torchlight AI',
    beat: 'AI infrastructure for enterprise buyers',
    searchFn: async () => (opts.sources ?? SOURCES) as never,
    synthFn: async () => JSON.stringify(synthJson),
  })
}

describe('what it keeps', () => {
  it('keeps entries cited to a URL the search actually returned', async () => {
    const result = await run({
      tier_one_sources: [{ outlet: 'Gulf News', sourceUrl: 'https://example.com/gulf-media' }],
      review_named_entities: [{ value: 'The regulator', sourceUrl: 'https://example.com/regulator' }],
      review_keywords: [{ value: 'lawsuit', sourceUrl: 'https://example.com/regulator' }],
    })

    expect(result.findings.tierOneSources).toEqual([
      { outlet: 'Gulf News', sourceUrl: 'https://example.com/gulf-media' },
    ])
    expect(result.findings.reviewNamedEntities).toEqual(['The regulator'])
    expect(result.findings.reviewKeywords).toEqual(['lawsuit'])
    expect(result.droppedForNoSource).toBe(0)
  })

  it('de-dupes an outlet two sources both named', async () => {
    // One entry to confirm, not two identical rows an operator ticks twice.
    const result = await run({
      tier_one_sources: [
        { outlet: 'Gulf News', sourceUrl: 'https://example.com/gulf-media' },
        { outlet: 'gulf news', sourceUrl: 'https://example.com/regulator' },
      ],
    })

    expect(result.findings.tierOneSources).toHaveLength(1)
  })
})

describe('what it drops', () => {
  it('DROPS an entry citing a URL the search never returned', async () => {
    // The whole control. A model-invented URL looks exactly like a real one to someone skimming a
    // confirm screen, so "cited" would mean nothing if this passed.
    const result = await run({
      tier_one_sources: [{ outlet: 'Invented Times', sourceUrl: 'https://not-a-source.example/x' }],
    })

    expect(result.findings.tierOneSources).toEqual([])
    expect(result.droppedForNoSource).toBe(1)
  })

  it('drops an entry with no citation at all', async () => {
    const result = await run({ review_keywords: [{ value: 'lawsuit' }] })

    expect(result.findings.reviewKeywords).toEqual([])
    expect(result.droppedForNoSource).toBe(1)
  })

  it('ignores a key the schema does not name', async () => {
    // §15 and the client's own policy fields are deliberately out of scope. A model that answers
    // with them must not have that answer stored.
    const result = await run({
      section_15_red_lines: ['never publish on Sundays'],
      tier_one_sources: [{ outlet: 'Gulf News', sourceUrl: 'https://example.com/gulf-media' }],
    })

    expect(Object.keys(result.findings)).toEqual([
      'tierOneSources',
      'reviewNamedEntities',
      'reviewKeywords',
    ])
  })
})

describe('when there is nothing to say', () => {
  it('returns empty findings when the search finds nothing', async () => {
    const result = await runEditorialContextResearch({
      clientName: 'Torchlight AI',
      searchFn: async () => [],
      synthFn: async () => {
        throw new Error('synthesis should not run with no sources')
      },
    })

    expect(result.findings.tierOneSources).toEqual([])
    expect(result.sources).toEqual([])
    // The searches RAN and cost money; they just came back empty. Reporting zero would hide spend
    // the operator's run row is supposed to total up.
    expect(result.searchesRun).toBe(3)
    expect(result.costUsd).toBeGreaterThan(0)
  })

  it('returns empty findings when the synthesis fails, rather than throwing', async () => {
    // The caller records a failed leg and moves on; a throw here would lose the sibling sweeps and
    // the spend they already cost.
    const result = await runEditorialContextResearch({
      clientName: 'Torchlight AI',
      searchFn: async () => SOURCES as never,
      synthFn: async () => 'not json at all',
    })

    expect(result.findings.tierOneSources).toEqual([])
    expect(result.sources).toHaveLength(2)
  })

  it('keeps the sweeps that succeeded when one search throws', async () => {
    let call = 0
    const result = await runEditorialContextResearch({
      clientName: 'Torchlight AI',
      beat: 'AI infrastructure',
      searchFn: async () => {
        call += 1
        if (call === 2) throw new Error('provider hiccup')
        return SOURCES as never
      },
      synthFn: async () =>
        JSON.stringify({
          tier_one_sources: [{ outlet: 'Gulf News', sourceUrl: 'https://example.com/gulf-media' }],
        }),
    })

    expect(result.searchesRun).toBe(2)
    expect(result.findings.tierOneSources).toHaveLength(1)
  })
})

describe('the spend', () => {
  it('stops searching once the cap would be exceeded', async () => {
    const searchFn = vi.fn(async () => SOURCES as never)
    const result = await runEditorialContextResearch({
      clientName: 'Torchlight AI',
      // Room for one search ($0.02) and nothing more.
      costCapUsd: 0.03,
      searchFn,
      synthFn: async () => JSON.stringify({}),
    })

    expect(searchFn).toHaveBeenCalledTimes(1)
    expect(result.capped).toBe(true)
  })

  it('skips the synthesis rather than overspending on it', async () => {
    const synthFn = vi.fn(async () => JSON.stringify({}))
    const result = await runEditorialContextResearch({
      clientName: 'Torchlight AI',
      // One search fits; the $0.03 synthesis does not.
      costCapUsd: 0.04,
      searchFn: async () => SOURCES as never,
      synthFn,
    })

    expect(synthFn).not.toHaveBeenCalled()
    expect(result.capped).toBe(true)
  })
})
