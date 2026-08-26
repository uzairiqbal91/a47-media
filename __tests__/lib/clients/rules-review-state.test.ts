/**
 * ENG-421 U4 (R15, R16 · KTD9) — the four rulebook states, and the three writing-limit states.
 *
 * The discrimination is the whole unit. Before this, one boolean answered "approved or not", and
 * under U3 that boolean reads "not" for every actively-maintained client forever — a lens save
 * inserts a fresh unreviewed version every time. `never_reviewed` and `regenerated_since_review`
 * call for completely different reactions from an operator, and collapsing them is what made the
 * old banner unreadable.
 */
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const findWorkspaceMasterLensId = vi.fn()
const resolveApprovedLensVersion = vi.fn()

vi.mock('@/lib/lens/approved-lens', () => ({
  findWorkspaceMasterLensId: (...a: unknown[]) => findWorkspaceMasterLensId(...a),
  resolveApprovedLensVersion: (...a: unknown[]) => resolveApprovedLensVersion(...a),
}))

import { resolveRulesReviewState } from '@/lib/clients/rules-review-state'

const WS = '11111111-1111-4111-8111-111111111111'
const LENS = '22222222-2222-4222-8222-222222222222'

type Row = Record<string, unknown>

interface Script {
  regenRuns?: Row[]
  guidelines?: Row[]
  versions?: Row[]
  lensVersions?: Row[]
  errors?: Partial<Record<string, string>>
}

/** A filter-honouring double. The states differ only by which rows survive the filters. */
function makeClient(script: Script): SupabaseClient {
  const tables: Record<string, Row[]> = {
    guideline_regen_runs: script.regenRuns ?? [],
    editorial_guidelines: script.guidelines ?? [],
    editorial_guideline_versions: script.versions ?? [],
    lens_versions: script.lensVersions ?? [],
  }
  function from(table: string) {
    let rows = [...(tables[table] ?? [])]
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.eq = (column: string, value: unknown) => {
      rows = rows.filter((row) => row[column] === value)
      return b
    }
    b.is = (column: string, value: unknown) => {
      rows = rows.filter((row) => (row[column] ?? null) === value)
      return b
    }
    b.order = () => b
    b.limit = (n: number) => {
      rows = rows.slice(0, n)
      return b
    }
    b.maybeSingle = async () => {
      const message = script.errors?.[table]
      if (message) return { data: null, error: { message } }
      return { data: rows[0] ?? null, error: null }
    }
    return b
  }
  return { from } as unknown as SupabaseClient
}

const PARENT = { id: 'g-1', client_workspace_id: WS, archived_at: null }

/** A confirmed, in-force lens version — so the writing-rules half stays out of the way. */
function withConfirmedLens(currentVersionId = 'lv-1') {
  findWorkspaceMasterLensId.mockResolvedValue({ ok: true, lensId: LENS })
  resolveApprovedLensVersion.mockResolvedValue({
    outcome: 'definitive',
    version: { id: 'lv-1', writer_constraints_confirmed_at: '2026-08-20T00:00:00Z' },
  })
  return [{ id: currentVersionId, lens_id: LENS, is_current: true }]
}

describe('the rulebook half (R15)', () => {
  it('never_reviewed: a rulebook no human has ever signed off', async () => {
    const client = makeClient({
      guidelines: [PARENT],
      versions: [{ id: 'v1', editorial_guideline_id: 'g-1', is_current: true, is_approved: false }],
      lensVersions: withConfirmedLens(),
    })

    const state = await resolveRulesReviewState(client, WS)

    expect(state.guideline).toEqual({ kind: 'never_reviewed' })
  })

  it('regenerated_since_review: reviewed once, rebuilt since — NOT the same as never', async () => {
    // The state every actively-maintained client sits in after a voice edit. The old boolean
    // reported it identically to `never_reviewed`, which is what made the banner permanent noise.
    const client = makeClient({
      guidelines: [PARENT],
      versions: [
        { id: 'v2', editorial_guideline_id: 'g-1', is_current: true, is_approved: false },
        { id: 'v1', editorial_guideline_id: 'g-1', is_current: false, is_approved: true },
      ],
      lensVersions: withConfirmedLens(),
    })

    const state = await resolveRulesReviewState(client, WS)

    expect(state.guideline).toEqual({ kind: 'regenerated_since_review' })
  })

  it('reviewed_current: the version on screen is the one that was signed off', async () => {
    const client = makeClient({
      guidelines: [PARENT],
      versions: [{ id: 'v1', editorial_guideline_id: 'g-1', is_current: true, is_approved: true }],
      lensVersions: withConfirmedLens(),
    })

    const state = await resolveRulesReviewState(client, WS)

    expect(state.guideline).toEqual({ kind: 'reviewed_current' })
  })

  it('rebuilding outranks everything — a document mid-write is neither reviewed nor stale', async () => {
    const client = makeClient({
      regenRuns: [{ id: 'r1', client_workspace_id: WS, status: 'running', rerun_requested: false, started_at: 'now', finished_at: null, lens_version_id: 'lv-1' }],
      guidelines: [PARENT],
      versions: [{ id: 'v1', editorial_guideline_id: 'g-1', is_current: true, is_approved: true }],
      lensVersions: withConfirmedLens(),
    })

    const state = await resolveRulesReviewState(client, WS)

    expect(state.guideline).toEqual({ kind: 'rebuilding' })
  })

  it('a FINISHED regeneration does not read as rebuilding', async () => {
    const client = makeClient({
      regenRuns: [{ id: 'r1', client_workspace_id: WS, status: 'completed', rerun_requested: false, started_at: 'now', finished_at: 'then', lens_version_id: 'lv-1' }],
      guidelines: [PARENT],
      versions: [{ id: 'v1', editorial_guideline_id: 'g-1', is_current: true, is_approved: true }],
      lensVersions: withConfirmedLens(),
    })

    const state = await resolveRulesReviewState(client, WS)

    expect(state.guideline).toEqual({ kind: 'reviewed_current' })
  })

  it('absent: no rulebook yet is not a review problem', async () => {
    const client = makeClient({ guidelines: [], lensVersions: withConfirmedLens() })

    const state = await resolveRulesReviewState(client, WS)

    expect(state.guideline).toEqual({ kind: 'absent' })
  })

  it('unknown: a read that failed says so, rather than guessing in either direction', async () => {
    const client = makeClient({
      guidelines: [PARENT],
      errors: { editorial_guidelines: 'boom' },
      lensVersions: withConfirmedLens(),
    })

    const state = await resolveRulesReviewState(client, WS)

    expect(state.guideline).toEqual({ kind: 'unknown' })
  })
})

describe('the writing-limits half (R16)', () => {
  it('unconfirmed: nobody agreed the limits, so house defaults are what is in force', async () => {
    findWorkspaceMasterLensId.mockResolvedValue({ ok: true, lensId: LENS })
    resolveApprovedLensVersion.mockResolvedValue({
      outcome: 'definitive',
      version: { id: 'lv-1', writer_constraints_confirmed_at: null },
    })
    const client = makeClient({
      guidelines: [PARENT],
      versions: [{ id: 'v1', editorial_guideline_id: 'g-1', is_current: true, is_approved: true }],
      lensVersions: [{ id: 'lv-1', lens_id: LENS, is_current: true }],
    })

    const state = await resolveRulesReviewState(client, WS)

    expect(state.writingRules).toEqual({ kind: 'unconfirmed' })
  })

  it('confirmed_current: the agreement sits on the voice that is in force', async () => {
    const client = makeClient({
      guidelines: [PARENT],
      versions: [{ id: 'v1', editorial_guideline_id: 'g-1', is_current: true, is_approved: true }],
      lensVersions: withConfirmedLens('lv-1'),
    })

    const state = await resolveRulesReviewState(client, WS)

    expect(state.writingRules).toEqual({ kind: 'confirmed_current' })
  })

  it('confirmed_older_version: the agreement holds, but the voice has moved on', async () => {
    // Nothing is broken — the confirmed numbers are still enforced. What changed is the SUGGESTION
    // beside them, so re-confirming is one click on refreshed numbers.
    const client = makeClient({
      guidelines: [PARENT],
      versions: [{ id: 'v1', editorial_guideline_id: 'g-1', is_current: true, is_approved: true }],
      lensVersions: withConfirmedLens('lv-2'),
    })

    const state = await resolveRulesReviewState(client, WS)

    expect(state.writingRules).toEqual({ kind: 'confirmed_older_version' })
  })

  it('unknown when the lens lookup itself failed', async () => {
    findWorkspaceMasterLensId.mockResolvedValue({ ok: false })
    const client = makeClient({
      guidelines: [PARENT],
      versions: [{ id: 'v1', editorial_guideline_id: 'g-1', is_current: true, is_approved: true }],
    })

    const state = await resolveRulesReviewState(client, WS)

    expect(state.writingRules).toEqual({ kind: 'unknown' })
  })

  it('a thrown lookup is contained — the other half still resolves', async () => {
    // The two halves are independent facts. One failing must not blank the other.
    findWorkspaceMasterLensId.mockRejectedValue(new Error('connection reset'))
    const client = makeClient({
      guidelines: [PARENT],
      versions: [{ id: 'v1', editorial_guideline_id: 'g-1', is_current: true, is_approved: true }],
    })

    const state = await resolveRulesReviewState(client, WS)

    expect(state.writingRules).toEqual({ kind: 'unknown' })
    expect(state.guideline).toEqual({ kind: 'reviewed_current' })
  })
})
