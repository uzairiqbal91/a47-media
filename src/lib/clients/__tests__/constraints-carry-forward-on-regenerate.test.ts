/**
 * ENG-404 — a REGENERATED master lens keeps the constraints the client agreed to.
 *
 * ─── This reverses a deliberate decision, so the reasoning matters ───
 *
 * `master-lens-generator.ts` used to say the band and the attestation were "deliberately NOT
 * carried: they are attestations about prose this row does not contain". That reads as the cautious
 * choice and is the opposite of one. `HOUSE_DEFAULT_CONSTRAINTS` sets both `forbid*` to FALSE and
 * states no band, so dropping the attestation does not withhold a rule — it DISARMS one.
 *
 * Observed end to end on production 2026-08-25 (andre-trungphan): v1 carried a 500-700 band
 * confirmed by a named person, a regenerate produced v2 with none, a lens review applied onto v2
 * produced v3, and promoting v3 made the constraint-free version live. Three ordinary actions and
 * no warning at any step.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({ resolveApprovedLensVersion: vi.fn() }))
vi.mock('@/lib/lens/approved-lens', () => ({
  resolveApprovedLensVersion: mocks.resolveApprovedLensVersion,
}))

import { constraintsToCarryForward } from '@/lib/clients/lens-writer-constraints'

const client = {} as SupabaseClient

const CONFIRMED_ROW = {
  id: 'v1',
  writer_constraints_confirmed_at: '2026-08-17T00:00:00Z',
  writer_constraints_confirmed_by: 'u-1',
  writer_constraints_confirmed_by_name: 'pengu',
  writer_article_min_words: 500,
  writer_article_max_words: 700,
  writer_max_sentence_words: 20,
  writer_forbid_body_questions: true,
  writer_forbid_body_exclamations: true,
  writer_research_posture: 'current_news',
  // NOT carried by this helper — it has its own resolver with its own fallback.
  writer_target_article_words: 600,
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.resolveApprovedLensVersion.mockResolvedValue({ outcome: 'none', version: null })
})

describe('a regenerate keeps what the client agreed to', () => {
  it('carries the band, the voice rules AND the attestation from the replaced version', async () => {
    const carried = await constraintsToCarryForward(client, {
      lensId: 'lens-1',
      replacedVersion: CONFIRMED_ROW,
    })
    expect(carried).toMatchObject({
      writer_article_min_words: 500,
      writer_article_max_words: 700,
      writer_forbid_body_questions: true,
      writer_forbid_body_exclamations: true,
      writer_constraints_confirmed_by_name: 'pengu',
      writer_constraints_confirmed_at: '2026-08-17T00:00:00Z',
    })
  })

  it('does NOT carry the target — that column has its own resolver', async () => {
    // Carrying it here would double-write it and let this helper win over `targetToCarryForward`,
    // whose fallback reaches the in-force version when the replaced row has none.
    const carried = await constraintsToCarryForward(client, {
      lensId: 'lens-1',
      replacedVersion: CONFIRMED_ROW,
    })
    expect(carried).not.toHaveProperty('writer_target_article_words')
  })

  it('falls back to the IN-FORCE version when the replaced row carries nothing', async () => {
    // Regenerating on top of an unpromoted draft must not lose what the live version agreed to.
    mocks.resolveApprovedLensVersion.mockResolvedValue({ outcome: 'definitive', version: CONFIRMED_ROW })
    const carried = await constraintsToCarryForward(client, {
      lensId: 'lens-1',
      replacedVersion: { id: 'v2', writer_constraints_confirmed_at: null },
    })
    expect(carried).toMatchObject({ writer_article_min_words: 500, writer_constraints_confirmed_by_name: 'pengu' })
  })
})

describe('what it must never do', () => {
  it('a client who confirmed NOTHING still carries nothing — no invented agreement', async () => {
    expect(await constraintsToCarryForward(client, { lensId: 'lens-1', replacedVersion: null })).toEqual({})
  })

  it('a stray band with NO attestation is not carried', async () => {
    // Gated on the attestation, not on any single value being present: a row with a leftover band
    // and no `confirmed_at` was never agreed to by anyone, and copying it would manufacture an
    // agreement out of a leftover.
    const carried = await constraintsToCarryForward(client, {
      lensId: 'lens-1',
      replacedVersion: { id: 'v2', writer_article_min_words: 900, writer_constraints_confirmed_at: null },
    })
    expect(carried).toEqual({})
  })

  it('a failed fallback read yields nothing rather than taking down the generation', async () => {
    mocks.resolveApprovedLensVersion.mockRejectedValue(new Error('db down'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await constraintsToCarryForward(client, { lensId: 'lens-1', replacedVersion: null })).toEqual({})
  })
})

describe('the generator actually uses it', () => {
  it('carries the constraints onto the regenerated row', async () => {
    // The wiring, asserted directly — the original bug was a carry that existed for one column and
    // not the other thirteen, and no test could see the difference.
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const src = readFileSync(join(process.cwd(), 'src/lib/clients/master-lens-generator.ts'), 'utf8')
    expect(src).toMatch(/await constraintsToCarryForward\(/)
    expect(src).toContain('columns: { ...carriedConstraints, writer_target_article_words: carriedTarget }')
    expect(src).toContain('WRITER_CONSTRAINT_SELECT')
  })
})
