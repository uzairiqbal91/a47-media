/**
 * ENG-404 U9 — AE5 and the invariants around it (R13, R14; KD7, KTD7).
 *
 * AE5: an operator saves a guideline edit at T, and a piece generated at T+1 reflects it. Before
 * this unit the answer was no, and nothing said so — an instrumented trace found guideline edits
 * reaching no model at all until somebody re-approved. "My change did nothing" was frequently true
 * and always invisible.
 *
 * The tests below drive the READER, because that is where the lie lived. The `.eq('is_approved',
 * true)` this file exists to police was one line, and it is the line that made a saved edit
 * unreadable.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn(async () => undefined) }))

import { loadApprovedEditorialGuideline } from '@/lib/brand/brand-identity'

const WS = '11111111-1111-1111-1111-111111111111'

type VersionRow = Record<string, unknown>

/**
 * A double that HONOURS filters. It has to: the whole claim under test is that a specific `.eq`
 * was removed, and a double replaying a canned row would return the same answer either way and
 * prove nothing at all.
 */
function makeClient(versions: VersionRow[]) {
  const filters: Array<[string, unknown]> = []
  const from = (table: string) => {
    let rows: VersionRow[] =
      table === 'editorial_guidelines'
        ? [{ id: 'g-1', client_workspace_id: WS, archived_at: null }]
        : table === 'editorial_guideline_versions'
          ? [...versions]
          : []
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.eq = (col: string, val: unknown) => {
      if (table === 'editorial_guideline_versions') filters.push([col, val])
      rows = rows.filter((r) => r[col] === val)
      return b
    }
    b.is = (col: string, val: unknown) => {
      rows = rows.filter((r) => (r[col] ?? null) === val)
      return b
    }
    b.maybeSingle = async () => ({ data: rows[0] ?? null, error: null })
    return b
  }
  return { client: { from } as unknown as SupabaseClient, filters }
}

const base = {
  id: 'v-1',
  editorial_guideline_id: 'g-1',
  is_current: true,
  archived_at: null,
  json_payload: {},
}

beforeEach(() => vi.clearAllMocks())

describe('AE5 — a saved edit is what the writer reads', () => {
  it('serves an APPROVED-THEN-EDITED row’s current render, not an approval-time snapshot', async () => {
    // The production case this shipped for: MENA Fintech had four competitor publications added
    // after approval and the writer read none of them for five days.
    const { client } = makeClient([
      {
        ...base,
        is_approved: true,
        rendered_generation_markdown: '# Rulebook\n\n- Fintech Middle East\n- Financial IT',
        rendered_markdown: '# full',
      },
    ])

    const read = await loadApprovedEditorialGuideline(WS, client)

    expect(read.outcome).toBe('resolved')
    expect(read.guideline?.markdown).toContain('Financial IT')
  })

  it('serves a NEVER-APPROVED draft — the reversal, stated plainly', async () => {
    const { client } = makeClient([
      {
        ...base,
        is_approved: false,
        rendered_generation_markdown: '# Rulebook\n\nNever approved, still live.',
        rendered_markdown: '# full',
      },
    ])

    const read = await loadApprovedEditorialGuideline(WS, client, { alertNeverApproved: false })

    expect(read.outcome).toBe('resolved')
    expect(read.guideline?.markdown).toContain('Never approved, still live')
    // That the row is also REPORTED as unapproved — so the panel and the never-approved signal can
    // both say so — is the classifier's contract, not this loader's, and is pinned in
    // `guideline-approval-state.test.ts`. Serving a draft is not the same as pretending someone
    // signed it off, and the two facts live in two functions on purpose.
  })

  it('the reader does NOT filter on is_approved — asserted, not merely un-asserted', async () => {
    // The single line this unit removed. A test that only checked the returned row would still pass
    // if someone re-added the filter and the fixture happened to be approved.
    const { client, filters } = makeClient([
      { ...base, is_approved: true, rendered_generation_markdown: '# x', rendered_markdown: '# x' },
    ])

    await loadApprovedEditorialGuideline(WS, client)

    expect(filters.map(([col]) => col)).toContain('is_current')
    expect(filters.map(([col]) => col)).not.toContain('is_approved')
  })

  it('still reports NOTHING when there is no current version at all', async () => {
    // Liveness widens WHICH version is read. It does not invent one.
    const { client } = makeClient([])
    const read = await loadApprovedEditorialGuideline(WS, client, { alertNeverApproved: false })
    expect(read.outcome).toBe('none')
    expect(read.guideline).toBeNull()
  })

  it('an archived version is still ignored', async () => {
    const { client } = makeClient([
      {
        ...base,
        archived_at: '2026-01-01T00:00:00Z',
        is_approved: false,
        rendered_generation_markdown: '# archived',
        rendered_markdown: '# archived',
      },
    ])
    const read = await loadApprovedEditorialGuideline(WS, client, { alertNeverApproved: false })
    expect(read.outcome).toBe('none')
  })

  it('an APPROVED row whose generation view is blank still asserts no rules', async () => {
    // U16's deliberate silence survives the reversal: an approved-and-blank view is an editorial
    // choice, and it must not start reading as a broken draft.
    const { client } = makeClient([
      { ...base, is_approved: true, rendered_generation_markdown: '   ', rendered_markdown: '# full' },
    ])
    const read = await loadApprovedEditorialGuideline(WS, client, { alertNeverApproved: false })
    expect(read.outcome).toBe('none')
    expect(read.guideline).toBeNull()
  })
})
