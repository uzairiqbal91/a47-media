/**
 * ENG-404 U13 (R22; KD13, KTD6) — recording one card decision.
 *
 * Three things this must not do, each of which looks harmless until it happens to a client:
 *   - accept an edit with no wording (the lens would be edited to say nothing)
 *   - let a decision change after Finish (the stored decisions would disagree with the version
 *     already written from them)
 *   - reach a run in another workspace (the caller supplies the run id)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { recordFindingDecision, isFindingOutcome } from '@/lib/clients/lens-review-decisions'

function makeClient(opts: { run?: unknown; updated?: unknown } = {}) {
  const filters: Record<string, Array<[string, unknown]>> = {}
  const updates: unknown[] = []
  const client = {
    filters,
    updates,
    from(table: string) {
      filters[table] ??= []
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.update = (payload: unknown) => {
        updates.push(payload)
        return b
      }
      b.eq = (col: string, val: unknown) => {
        filters[table].push([col, val])
        return b
      }
      b.maybeSingle = async () => ({
        data:
          table === 'lens_review_runs'
            ? (opts.run === undefined ? { id: 'run-1', walkthrough_finished_at: null } : opts.run)
            : (opts.updated === undefined ? { id: 'f-1' } : opts.updated),
        error: null,
      })
      return b
    },
  }
  return client as unknown as SupabaseClient & { filters: typeof filters; updates: unknown[] }
}

const BASE = {
  workspaceId: 'ws-1',
  runId: 'run-1',
  findingId: 'f-1',
  actorUserId: 'user-1',
} as const

beforeEach(() => vi.clearAllMocks())

describe('recordFindingDecision', () => {
  it('records the outcome with WHO decided and when', async () => {
    const c = makeClient()
    const r = await recordFindingDecision(c, { ...BASE, outcome: 'accepted' })
    expect(r.status).toBe('ok')
    expect(c.updates[0]).toMatchObject({ outcome: 'accepted', decided_by: 'user-1' })
    expect((c.updates[0] as { decided_at: string }).decided_at).toBeTruthy()
  })

  it('scopes the run lookup to the workspace — the run id comes from the caller', async () => {
    const c = makeClient()
    await recordFindingDecision(c, { ...BASE, outcome: 'rejected' })
    expect(c.filters.lens_review_runs).toContainEqual(['client_workspace_id', 'ws-1'])
  })

  it('scopes the finding update to its run', async () => {
    const c = makeClient()
    await recordFindingDecision(c, { ...BASE, outcome: 'rejected' })
    expect(c.filters.lens_review_findings).toContainEqual(['run_id', 'run-1'])
    expect(c.filters.lens_review_findings).toContainEqual(['id', 'f-1'])
  })

  it('refuses an edit with no wording', async () => {
    const c = makeClient()
    const r = await recordFindingDecision(c, {
      ...BASE,
      outcome: 'accepted_edited',
      editedRewrite: '   ',
    })
    expect(r.status).toBe('edit_requires_wording')
    expect(c.updates).toHaveLength(0)
  })

  it('stores the trimmed operator wording', async () => {
    const c = makeClient()
    await recordFindingDecision(c, {
      ...BASE,
      outcome: 'accepted_edited',
      editedRewrite: '  Use "we".  ',
    })
    expect(c.updates[0]).toMatchObject({ edited_rewrite: 'Use "we".' })
  })

  it('CLEARS stale operator wording when the decision changes to a plain accept', async () => {
    // Otherwise the apply path picks up wording from a decision the operator moved away from.
    const c = makeClient()
    await recordFindingDecision(c, { ...BASE, outcome: 'accepted', editedRewrite: 'old text' })
    expect(c.updates[0]).toMatchObject({ edited_rewrite: null })
  })

  it('refuses to re-decide a card after the review was finished', async () => {
    const c = makeClient({ run: { id: 'run-1', walkthrough_finished_at: '2026-08-25T00:00:00Z' } })
    const r = await recordFindingDecision(c, { ...BASE, outcome: 'accepted' })
    expect(r.status).toBe('already_applied')
    expect(c.updates).toHaveLength(0)
  })

  it('reports a run in another workspace as not found', async () => {
    const c = makeClient({ run: null })
    expect((await recordFindingDecision(c, { ...BASE, outcome: 'accepted' })).status).toBe('not_found')
    expect(c.updates).toHaveLength(0)
  })

  it('reports a finding that did not match as not found', async () => {
    const c = makeClient({ updated: null })
    expect((await recordFindingDecision(c, { ...BASE, outcome: 'accepted' })).status).toBe('not_found')
  })
})

describe('isFindingOutcome', () => {
  it('accepts the three real outcomes and nothing else', () => {
    for (const v of ['accepted', 'accepted_edited', 'rejected']) expect(isFindingOutcome(v)).toBe(true)
    for (const v of ['applied', '', null, 1, undefined]) expect(isFindingOutcome(v)).toBe(false)
  })
})
