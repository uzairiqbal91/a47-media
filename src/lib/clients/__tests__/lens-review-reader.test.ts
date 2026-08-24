/**
 * ENG-404 U12 — reading review runs back.
 *
 * The workspace filter is the load-bearing assertion here. Every caller reaches these functions with
 * a SERVICE client (staff sessions bypass RLS), so the tables' SELECT policies do NOT protect them;
 * the `.eq('client_workspace_id', …)` is the whole boundary. A refactor that drops it turns a run id
 * from a request body into a read of another client's stored quotes, and nothing else would notice.
 */
import { describe, it, expect } from 'vitest'
import { listLensReviewRuns, getLensReviewRun } from '@/lib/clients/lens-review-reader'
import type { SupabaseClient } from '@supabase/supabase-js'

const RUN_ROW = {
  id: 'run-1',
  lens_id: 'lens-1',
  lens_version_id: 'lv-1',
  trigger: 'auto',
  status: 'completed',
  failure_reason: null,
  model: 'anthropic/claude-opus-5',
  started_at: '2026-08-25T00:00:00Z',
  finished_at: '2026-08-25T00:04:00Z',
  walkthrough_finished_at: null,
  applied_lens_version_id: null,
  lens_review_findings: [
    { id: 'f-b', category: 'too_vague', summary: 'B', evidence: [], proposed_rewrite: null, outcome: null, edited_rewrite: null, decided_by: null, decided_at: null, created_at: '2026-08-25T00:03:00Z' },
    { id: 'f-a', category: 'self_contradiction', summary: 'A', evidence: [{ source: 'master_lens', quote: 'x' }], proposed_rewrite: 'y', outcome: 'accepted', edited_rewrite: null, decided_by: 'u-1', decided_at: '2026-08-25T01:00:00Z', created_at: '2026-08-25T00:03:00Z' },
  ],
}

/** Records every `.eq()` so a test can assert the workspace filter was applied. */
function makeClient(opts: { rows?: unknown; error?: { message: string } } = {}) {
  const filters: Array<[string, unknown]> = []
  const client = {
    filters,
    from() {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = (col: string, val: unknown) => {
        filters.push([col, val])
        return b
      }
      b.order = () => b
      b.limit = async () => ({ data: opts.rows ?? [RUN_ROW], error: opts.error ?? null })
      // `rows: []` must mean "no match", not "fall back to the default row" — otherwise the
      // not-in-this-workspace test would pass against a reader that ignores the filter.
      b.maybeSingle = async () => ({
        data: opts.rows ? ((opts.rows as unknown[])[0] ?? null) : opts.error ? null : RUN_ROW,
        error: opts.error ?? null,
      })
      return b
    },
  }
  return client as unknown as SupabaseClient & { filters: typeof filters }
}

describe('listLensReviewRuns', () => {
  it('scopes to the workspace', async () => {
    const c = makeClient()
    await listLensReviewRuns(c, 'ws-1')
    expect(c.filters).toContainEqual(['client_workspace_id', 'ws-1'])
  })

  it('orders findings stably so a reopened walk-through shows the same cards', async () => {
    // Findings are inserted in one batch, so created_at ties; the id breaks it.
    const [run] = await listLensReviewRuns(makeClient(), 'ws-1')
    expect(run.findings.map((f) => f.id)).toEqual(['f-a', 'f-b'])
  })

  it('carries the operator decision through', async () => {
    const [run] = await listLensReviewRuns(makeClient(), 'ws-1')
    expect(run.findings[0]).toMatchObject({ outcome: 'accepted', decidedBy: 'u-1' })
  })

  it('a read failure THROWS rather than returning an empty list', async () => {
    // An empty list reads as "this lens has never been reviewed" — a claim about the client's setup
    // rather than about our read.
    await expect(listLensReviewRuns(makeClient({ error: { message: 'boom' } }), 'ws-1')).rejects.toThrow(
      /lens review read failed/,
    )
  })

  it('tolerates a run whose evidence column is not an array', async () => {
    const rows = [{ ...RUN_ROW, lens_review_findings: [{ ...RUN_ROW.lens_review_findings[0], evidence: null }] }]
    const [run] = await listLensReviewRuns(makeClient({ rows }), 'ws-1')
    expect(run.findings[0].evidence).toEqual([])
  })
})

describe('getLensReviewRun', () => {
  it('applies BOTH the run id and the workspace filter', async () => {
    // The service client means the workspace filter is the only thing stopping a run id from a
    // request body reading another client's stored quotes.
    const c = makeClient()
    await getLensReviewRun(c, 'ws-1', 'run-1')
    expect(c.filters).toContainEqual(['id', 'run-1'])
    expect(c.filters).toContainEqual(['client_workspace_id', 'ws-1'])
  })

  it('returns null for a run that is not in this workspace', async () => {
    const r = await getLensReviewRun(makeClient({ rows: [] }), 'ws-1', 'run-1')
    expect(r).toBeNull()
  })
})
