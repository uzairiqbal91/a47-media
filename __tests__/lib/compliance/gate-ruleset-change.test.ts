/**
 * ENG-404 U4 — two gate behaviours the jurisdiction dropdown makes necessary (KTD3).
 *
 * 1. A missing baseline rulebook is a TYPED, readable refusal instead of a raw 500. The one
 *    regulated workspace in production carries a hand-typed jurisdiction matching no rulebook, so
 *    every submit and approve for it died with nothing an operator could act on.
 *
 * 2. Approve re-runs the prohibited-phrase advisory check when the rulebook in force differs from
 *    the one the piece was SUBMITTED under. Dropdowns make a mid-queue regime change a normal
 *    action; before them it needed a hand-edited row. The comparison is the ruleset's content hash,
 *    not the jurisdiction string, because a rulebook can also be superseded in place — same key,
 *    every rule different.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

/* eslint-disable @typescript-eslint/no-explicit-any */
const appendAuditAndTransition = vi.fn(async (..._a: any[]) => ({
  seq: 1,
  entryHash: 'e',
  approvalId: 'a',
  pieceVersion: 2,
}))
vi.mock('@/lib/compliance/audit-store', () => ({
  appendAuditAndTransition: (...a: unknown[]) => appendAuditAndTransition(...a),
  assertChainHealthyForPublish: vi.fn(async () => {}),
}))

// Hoisted so the `vi.mock` factory below can close over it — `vi.mock` is lifted to the top of the
// file, and a plain top-level class would not be initialised by the time the factory runs.
const { FakeMissingBaselineRulesetError } = vi.hoisted(() => ({
  FakeMissingBaselineRulesetError: class extends Error {
    jurisdiction: string
    constructor(jurisdiction: string) {
      super(`no A47 baseline ruleset configured for jurisdiction ${jurisdiction}`)
      this.name = 'MissingBaselineRulesetError'
      this.jurisdiction = jurisdiction
    }
  },
}))

const RULESET = {
  jurisdiction: 'AE-DFSA',
  baselineRulesetId: 'base',
  overrideRulesetId: null,
  rules: [
    {
      id: 'r1',
      jurisdiction: 'AE-DFSA',
      format: null,
      category: null,
      ruleType: 'prohibited_phrase' as const,
      pattern: 'guaranteed returns',
      disclaimerText: null,
      severity: 'warn' as const,
      overridable: true,
      source: 'baseline' as const,
    },
  ],
}

const loadResolvedRuleset = vi.fn(async (..._a: any[]) => RULESET)
let currentHash = 'HASH_NOW'
vi.mock('@/lib/compliance/ruleset-store', () => ({
  loadResolvedRuleset: (...a: unknown[]) => loadResolvedRuleset(...a),
  hashResolvedRules: () => currentHash,
  createRulesetSnapshot: async () => ({ id: 'snap1', contentHash: currentHash }),
  MissingBaselineRulesetError: FakeMissingBaselineRulesetError,
}))

import { approvePiece } from '@/lib/compliance/gate'

type Row = Record<string, unknown>

/** Chainable stub; `compliance_audit_log` answers the submit-hash lookup. */
function makeClient(rows: Record<string, Row | Row[] | null>) {
  const make = (table: string) => {
    const canned = rows[table] ?? null
    const one = () => (Array.isArray(canned) ? canned[0] ?? null : canned)
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: () => builder,
      neq: () => builder,
      is: () => builder,
      or: () => builder,
      order: () => builder,
      limit: () => builder,
      maybeSingle: async () => ({ data: one(), error: null }),
      single: async () => {
        const data = one()
        return { data, error: data ? null : { message: 'no rows' } }
      },
      update: () => builder,
      insert: () => builder,
      then: (resolve: (v: { data: unknown; error: null }) => void) =>
        resolve({ data: Array.isArray(canned) ? canned : canned ? [canned] : [], error: null }),
    }
    return builder
  }
  return { from: make, rpc: vi.fn(async () => ({ data: null, error: null })) } as any
}

const PIECE = {
  id: 'p1',
  client_workspace_id: 'ws1',
  content_output_id: 'co1',
  status: 'in_approval_queue',
  version: 1,
  created_by: 'creator',
  last_editor_id: 'creator',
}

function baseRows(auditContent: Row | null): Record<string, Row | Row[] | null> {
  return {
    compliance_pieces: { ...PIECE },
    publishers: { display_name: 'Approver', name: null, is_staff: true },
    compliance_workspace_approvers: { id: 'appr-row' },
    compliance_workspace_config: { jurisdiction: 'AE-DFSA' },
    content_outputs: { id: 'co1', content: { body: 'plain copy with nothing prohibited' } },
    compliance_audit_log: auditContent,
  }
}

beforeEach(() => {
  appendAuditAndTransition.mockClear()
  loadResolvedRuleset.mockClear()
  loadResolvedRuleset.mockResolvedValue(RULESET)
  currentHash = 'HASH_NOW'
})

describe('approvePiece — a missing baseline rulebook', () => {
  it('is a typed, readable refusal, not a raw error', async () => {
    loadResolvedRuleset.mockRejectedValueOnce(
      new FakeMissingBaselineRulesetError('United Arab Emirates (UAE) Mainland'),
    )
    const client = makeClient(baseRows(null))

    await expect(approvePiece(client, { pieceId: 'p1', userId: 'approver' })).rejects.toMatchObject({
      code: 'ruleset_missing',
    })
    expect(appendAuditAndTransition).not.toHaveBeenCalled()
  })

  it('names the jurisdiction and points at the client settings', async () => {
    loadResolvedRuleset.mockRejectedValueOnce(
      new FakeMissingBaselineRulesetError('United Arab Emirates (UAE) Mainland'),
    )
    const client = makeClient(baseRows(null))

    await expect(
      approvePiece(client, { pieceId: 'p1', userId: 'approver' }),
    ).rejects.toThrow(/United Arab Emirates \(UAE\) Mainland[\s\S]*compliance settings/)
  })

  it('does NOT swallow an unrelated ruleset failure as a configuration problem', async () => {
    loadResolvedRuleset.mockRejectedValueOnce(new Error('database exploded'))
    const client = makeClient(baseRows(null))

    await expect(approvePiece(client, { pieceId: 'p1', userId: 'approver' })).rejects.toThrow(
      /database exploded/,
    )
  })
})

describe('approvePiece — the rulebook changed while the piece sat in the queue', () => {
  it('re-runs the advisory check and records that the rulebook changed', async () => {
    currentHash = 'HASH_NOW'
    const client = makeClient(
      baseRows({ content: { detail: { rulesetContentHash: 'HASH_AT_SUBMIT' } } }),
    )

    await approvePiece(client, { pieceId: 'p1', userId: 'approver' })

    const detail = appendAuditAndTransition.mock.calls[0][1].detail
    expect(detail.rulesetChangedSinceSubmit).toBe(true)
    expect(detail.advisoryReport).toBeDefined()
  })

  it('records NOTHING extra when the rulebook is the same as at submit', async () => {
    // Presence of the flag is itself the signal, so it must be absent on the ordinary path.
    const client = makeClient(baseRows({ content: { detail: { rulesetContentHash: 'HASH_NOW' } } }))

    await approvePiece(client, { pieceId: 'p1', userId: 'approver' })

    const detail = appendAuditAndTransition.mock.calls[0][1].detail
    expect(detail.rulesetChangedSinceSubmit).toBeUndefined()
    expect(detail.advisoryReport).toBeUndefined()
  })

  it('skips the re-check for a piece submitted before the hash was recorded', async () => {
    // A pre-ENG-404 submit wrote no hash. Skipping is the safe direction: the disclaimer
    // content-equality guards above still run, so nothing hard is lost — only an advisory refresh.
    const client = makeClient(baseRows({ content: { detail: {} } }))

    await approvePiece(client, { pieceId: 'p1', userId: 'approver' })

    const detail = appendAuditAndTransition.mock.calls[0][1].detail
    expect(detail.rulesetChangedSinceSubmit).toBeUndefined()
  })

  it('skips the re-check when there is no submit entry at all', async () => {
    const client = makeClient(baseRows(null))
    await approvePiece(client, { pieceId: 'p1', userId: 'approver' })
    const detail = appendAuditAndTransition.mock.calls[0][1].detail
    expect(detail.rulesetChangedSinceSubmit).toBeUndefined()
  })
})
