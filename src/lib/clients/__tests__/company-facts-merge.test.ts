/**
 * ENG-404 U10 — researching a client's own company facts, inside the deep-research sweep.
 *
 * ─── Why the first two tests assert WIRING rather than behaviour ───
 *
 * The engine shipped with ZERO CALLERS. It had tests, the confirm UI had tests, both were green, and
 * no client could ever have a fact to confirm because nothing joined them. 9,200 passing tests could
 * not see it, because every one of them checked whether a piece worked rather than whether the
 * pieces were connected. So the connection is asserted here, explicitly.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({
  runCompanyFactsResearch: vi.fn(),
  getCurrentLiveVersion: vi.fn(),
  saveGuidelineInPlace: vi.fn(),
}))
vi.mock('@/lib/clients/company-facts-engine', () => ({
  runCompanyFactsResearch: mocks.runCompanyFactsResearch,
}))
vi.mock('@/lib/clients/editorial-guideline-persistence', () => ({
  getCurrentLiveVersion: mocks.getCurrentLiveVersion,
}))
vi.mock('@/lib/clients/editorial-guideline-saver', () => ({
  saveGuidelineInPlace: mocks.saveGuidelineInPlace,
}))

import { researchAndMergeCompanyFacts } from '@/lib/clients/company-facts-merge'
import { FACT_CONFIRMED, FACT_NEEDS_VALIDATION } from '@/lib/clients/company-facts'

const client = {} as SupabaseClient
const PARAMS = { workspaceId: 'ws-1', clientName: 'Acme Capital', websiteUrl: 'https://acme.example' }

const fresh = (id: string) => ({
  id,
  value: `Researched claim ${id}.`,
  sourceUrl: 'https://example.com/a',
  marker: FACT_NEEDS_VALIDATION,
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getCurrentLiveVersion.mockResolvedValue({
    id: 'gv-1',
    version_number: 1,
    version: 5,
    json_payload: { sections: {} },
  })
  mocks.runCompanyFactsResearch.mockResolvedValue({
    facts: {
      'section_20.products': [fresh('p1')],
      'section_20.key_people': [],
      'section_20.history': [],
      'section_20.milestones': [],
    },
    sources: [{ url: 'https://example.com/a', title: 'About' }],
    costUsd: 0.02,
    searchesRun: 4,
    capped: false,
    droppedForNoSource: 1,
  })
  mocks.saveGuidelineInPlace.mockResolvedValue({ status: 'ok' })
})

describe('the wiring that was missing', () => {
  it('the deep-research sweep calls this, so ONE button produces facts', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/app/api/clients/[workspaceId]/brand-research/route.ts'),
      'utf8',
    )
    expect(src).toMatch(/await researchAndMergeCompanyFacts\(/)
  })

  it('there is no SECOND research button — §20 explains where facts come from instead', () => {
    // Two "research" controls on one page left an operator guessing which to press. The fix was to
    // fold the pass into the existing sweep, so this asserts the second control stayed gone.
    const src = readFileSync(
      join(process.cwd(), 'src/components/clients/EditorialGuidelineEditor.tsx'),
      'utf8',
    )
    expect(src).not.toContain('/company-facts/research')
    expect(src).toContain('Run deep research')
  })
})

describe('researchAndMergeCompanyFacts', () => {
  it('locks on `version`, NOT `version_number`', () => {
    // The live failure this file exists to prevent a repeat of: they are different columns.
    // `version_number` is the document's version (1); `version` is the save counter (5). Passing the
    // former made every save return `stale`, so the research ran, spent money, and was discarded.
    return researchAndMergeCompanyFacts(client, PARAMS).then(() => {
      expect(mocks.saveGuidelineInPlace.mock.calls[0][1].expectedVersion).toBe(5)
    })
  })

  it('merges researched facts and reports what it found', async () => {
    const r = await researchAndMergeCompanyFacts(client, PARAMS)
    expect(r).toMatchObject({ status: 'merged', pending: 1, keptConfirmed: 0, droppedUncited: 1 })
    expect(mocks.runCompanyFactsResearch).toHaveBeenCalledWith(
      expect.objectContaining({ clientName: 'Acme Capital', websiteUrl: 'https://acme.example' }),
    )
  })

  it('cannot produce a confirmed fact (KD8)', async () => {
    await researchAndMergeCompanyFacts(client, PARAMS)
    const call = mocks.saveGuidelineInPlace.mock.calls[0][1]
    const patch = call.jsonPayloadPatch
    const fields = patch.sections.section_20.fields as Record<
      string,
      { value: unknown[]; marker?: string }
    >
    for (const field of Object.values(fields)) {
      expect(field.marker).not.toBe(FACT_CONFIRMED)
      for (const f of field.value as Array<{ marker: string }>) {
        expect(f.marker).not.toBe(FACT_CONFIRMED)
      }
    }
    // The structural half: no human is behind this write, and the saver refuses a confirmation
    // stamped by nobody. Without this the research path could manufacture the very approval the
    // marker exists to record.
    expect(call.actor).toBeNull()
  })

  it('flags NEEDS-VALIDATION only on the fields that actually gained a pending fact', async () => {
    // Stamping every field on every sweep put a permanent "needs validation" badge on fields where
    // nothing was pending — training operators to ignore the badge, which is the failure the
    // panel's not_live / awaiting_first_use split was designed to avoid.
    await researchAndMergeCompanyFacts(client, PARAMS)
    const fields = mocks.saveGuidelineInPlace.mock.calls[0][1].jsonPayloadPatch.sections.section_20
      .fields as Record<string, { value: unknown[]; marker?: string }>
    expect(fields['section_20.products'].marker).toBe(FACT_NEEDS_VALIDATION)
    // The other three fields got no fresh facts in the fixture, so they declare no marker at all
    // and the saver preserves whatever they already carried.
    expect(fields['section_20.key_people'].marker).toBeUndefined()
    expect(fields['section_20.history'].marker).toBeUndefined()
    expect(fields['section_20.milestones'].marker).toBeUndefined()
  })

  it('a re-run KEEPS confirmed facts and replaces only the pending ones', async () => {
    mocks.getCurrentLiveVersion.mockResolvedValue({
      id: 'gv-1',
      version_number: 1,
      version: 5,
      json_payload: {
        sections: {
          section_20: {
            fields: {
              'section_20.products': {
                value: [
                  { id: 'keep', value: 'A human said yes.', sourceUrl: 'https://example.com/x', marker: FACT_CONFIRMED },
                  { id: 'stale', value: 'Old pending.', sourceUrl: 'https://example.com/y', marker: FACT_NEEDS_VALIDATION },
                ],
              },
            },
          },
        },
      },
    })
    const r = await researchAndMergeCompanyFacts(client, PARAMS)
    expect(r).toMatchObject({ status: 'merged', keptConfirmed: 1, pending: 1 })

    const patch = mocks.saveGuidelineInPlace.mock.calls[0][1].jsonPayloadPatch
    const products = patch.sections.section_20.fields['section_20.products'].value as Array<{ id: string }>
    expect(products.map((f) => f.id)).toEqual(['keep', 'p1'])
  })

  it('saves as `system` — who is WRITING, never who vouched', async () => {
    await researchAndMergeCompanyFacts(client, PARAMS)
    expect(mocks.saveGuidelineInPlace.mock.calls[0][1].editSource).toBe('system')
  })

  it('a client with no guideline is reported, not invented', async () => {
    mocks.getCurrentLiveVersion.mockResolvedValue(null)
    expect(await researchAndMergeCompanyFacts(client, PARAMS)).toEqual({ status: 'no_guideline' })
    expect(mocks.runCompanyFactsResearch).not.toHaveBeenCalled()
  })

  it('a research failure writes nothing and is REPORTED, not thrown', async () => {
    // The sweep that calls this is named for its competitor pass; a fact-search failure must not
    // lose a completed brand research.
    mocks.runCompanyFactsResearch.mockRejectedValue(new Error('search provider down'))
    const r = await researchAndMergeCompanyFacts(client, PARAMS)
    expect(r).toMatchObject({ status: 'research_failed' })
    expect(mocks.saveGuidelineInPlace).not.toHaveBeenCalled()
  })

  it('a stale save is reported rather than looking like success', async () => {
    mocks.saveGuidelineInPlace.mockResolvedValue({ status: 'stale', currentVersion: 9 })
    expect(await researchAndMergeCompanyFacts(client, PARAMS)).toMatchObject({
      status: 'save_failed',
      reason: 'stale',
    })
  })
})
