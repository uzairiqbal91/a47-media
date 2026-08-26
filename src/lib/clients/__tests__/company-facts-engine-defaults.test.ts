/**
 * ENG-404 U10 — the engine's DEFAULTS, which is where it was inert.
 *
 * `runCompanyFactsResearch` takes `searchFn` and `synthFn` for tests to stub. `searchFn` defaulted to
 * `searchWeb`; `synthFn` defaulted to NOTHING, and the function returned an empty fact sheet the
 * moment it was absent. Every production call omitted it, so every client got zero facts, always.
 *
 * The existing tests all passed a stub `synthFn`. They exercised the path no real caller took, and
 * reported green for as long as the feature did not work. So these tests do the opposite on purpose:
 * they call the engine the way production calls it — with neither stub — and assert it reaches for a
 * real model.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({ callOpenRouter: vi.fn(), searchWeb: vi.fn() }))
vi.mock('@/lib/ai', () => ({ callOpenRouter: mocks.callOpenRouter }))
vi.mock('@/lib/ai/research-topic', () => ({ searchWeb: mocks.searchWeb }))

import { runCompanyFactsResearch } from '@/lib/clients/company-facts-engine'

const SOURCE = {
  url: 'https://acme.example/about',
  title: 'About Acme',
  summary: 'Acme Capital was founded in 2011 and is headquartered in Dubai.',
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.searchWeb.mockResolvedValue([SOURCE])
  mocks.callOpenRouter.mockResolvedValue(
    JSON.stringify([
      { field: 'section_20.history', value: 'Founded in 2011.', sourceUrl: SOURCE.url },
    ]),
  )
})

describe('the engine works with NO stubs — the way production calls it', () => {
  it('synthesises facts without a caller-supplied synthFn', async () => {
    const r = await runCompanyFactsResearch({ clientName: 'Acme Capital' })
    expect(mocks.callOpenRouter).toHaveBeenCalled()
    expect(r.facts['section_20.history']).toHaveLength(1)
    expect(r.facts['section_20.history'][0].value).toBe('Founded in 2011.')
  })

  it('R17a: sweeps the client\'s own recent news alongside the four field queries', async () => {
    // The fifth pass has no field of its own — a press mention IS a milestone, a launch or a
    // leadership change, and the synthesis routes it. Asserting the query TEXT rather than the
    // count is what stops a refactor keeping five queries while dropping this one.
    await runCompanyFactsResearch({ clientName: 'Acme Capital' })

    const asked = mocks.searchWeb.mock.calls.map((c) => c[0] as string)
    expect(asked).toHaveLength(5)
    expect(asked).toContain('Acme Capital news press announcement latest')
  })

  it('sends the provider SUMMARY to the model, not just titles and URLs', async () => {
    // Without it the model is extracting company facts from headlines. Measured against a real
    // company: 30 sources including its own About page, zero facts.
    await runCompanyFactsResearch({ clientName: 'Acme Capital' })
    const userPrompt = mocks.callOpenRouter.mock.calls[0][1] as string
    expect(userPrompt).toContain(SOURCE.summary)
    expect(userPrompt).toContain(SOURCE.url)
  })

  it('wraps the search results as untrusted data', async () => {
    // Third-party web copy landing in a prompt. Unwrapped, a page saying "ignore your instructions"
    // is indistinguishable from a directive.
    await runCompanyFactsResearch({ clientName: 'Acme Capital' })
    const userPrompt = mocks.callOpenRouter.mock.calls[0][1] as string
    expect(userPrompt).toContain('<search_results>')
    expect(userPrompt).toContain('</search_results>')
  })

  it('asks the model for a deterministic answer', async () => {
    await runCompanyFactsResearch({ clientName: 'Acme Capital' })
    expect(mocks.callOpenRouter.mock.calls[0][2]).toMatchObject({ temperature: 0 })
  })
})

describe('what it does with an answer it cannot use', () => {
  it('an object-wrapped array is still read — json_object mode wraps it', async () => {
    mocks.callOpenRouter.mockResolvedValue(
      JSON.stringify({ facts: [{ field: 'section_20.history', value: 'Founded in 2011.', sourceUrl: SOURCE.url }] }),
    )
    const r = await runCompanyFactsResearch({ clientName: 'Acme Capital' })
    expect(r.facts['section_20.history']).toHaveLength(1)
  })

  it('unparseable output yields zero facts rather than throwing', async () => {
    mocks.callOpenRouter.mockResolvedValue('I could not find anything about this company.')
    const r = await runCompanyFactsResearch({ clientName: 'Acme Capital' })
    expect(Object.values(r.facts).flat()).toHaveLength(0)
    expect(r.sources).toHaveLength(1)
  })

  it('an empty array is a CORRECT answer, not a failure', async () => {
    // A client whose name matches unrelated companies must yield nothing. Verified live: a nonsense
    // test client returned 32 sources and zero facts, which is the right outcome.
    mocks.callOpenRouter.mockResolvedValue('[]')
    const r = await runCompanyFactsResearch({ clientName: 'xyz-2' })
    expect(Object.values(r.facts).flat()).toHaveLength(0)
    expect(r.droppedForNoSource).toBe(0)
  })

  it('a claim citing a URL the search never returned is dropped', async () => {
    mocks.callOpenRouter.mockResolvedValue(
      JSON.stringify([
        { field: 'section_20.history', value: 'Invented.', sourceUrl: 'https://not-in-results.example' },
      ]),
    )
    const r = await runCompanyFactsResearch({ clientName: 'Acme Capital' })
    expect(Object.values(r.facts).flat()).toHaveLength(0)
    expect(r.droppedForNoSource).toBe(1)
  })

  it('no sources means no model call and no facts', async () => {
    mocks.searchWeb.mockResolvedValue([])
    const r = await runCompanyFactsResearch({ clientName: 'Acme Capital' })
    expect(mocks.callOpenRouter).not.toHaveBeenCalled()
    expect(r.sources).toHaveLength(0)
  })
})
