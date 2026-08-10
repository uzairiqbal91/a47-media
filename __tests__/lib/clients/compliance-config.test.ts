/**
 * U10 — configuring a client as regulated, without SQL.
 *
 * `compliance_workspace_config` and `compliance_workspace_approvers` had ZERO writers in
 * src/. Everything downstream — the gate, the approval queue, the publish chokepoint — was
 * built around tables that only the SQL editor could fill.
 *
 * The two behaviours that matter here are both things the database will do to you:
 * a trigger that refuses a jurisdiction while exempt pieces exist, and a PARTIAL unique index
 * on the approver set that makes `ON CONFLICT` throw 42P10.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  ComplianceConfigError,
  loadComplianceConfig,
  saveComplianceConfig,
} from '@/lib/clients/compliance-config'

const WORKSPACE = 'ws-1'
const STAFF = 'staff-1'

type ApproverRow = { id: string; approver_id: string; role: string }

/**
 * A Supabase double that records what was written. The approver reconcile is the part worth
 * testing, so it models the active-approver read and captures revokes and inserts.
 */
function makeClient(opts: { activeApprovers?: ApproverRow[]; configError?: { message: string } } = {}) {
  const calls = {
    configUpsert: [] as Record<string, unknown>[],
    revokedIds: [] as string[][],
    inserted: [] as Record<string, unknown>[][],
    usedOnConflictOnApprovers: false,
  }

  const approvers = opts.activeApprovers ?? []

  function table(name: string) {
    const builder: Record<string, unknown> = {}
    const chain = () => builder

    builder.select = chain
    builder.eq = chain
    builder.order = chain

    builder.is = () =>
      name === 'compliance_workspace_approvers'
        ? Promise.resolve({ data: approvers, error: null })
        : builder

    builder.maybeSingle = () =>
      Promise.resolve({
        data:
          name === 'compliance_workspace_config'
            ? { jurisdiction: 'UAE', regulator: 'DFSA', data_residency_region: null, brand_pack_ready: false }
            : null,
        error: null,
      })

    builder.upsert = (row: Record<string, unknown>, options?: { onConflict?: string }) => {
      if (name === 'compliance_workspace_approvers') calls.usedOnConflictOnApprovers = true
      calls.configUpsert.push({ ...row, __onConflict: options?.onConflict })
      return Promise.resolve({ error: opts.configError ?? null })
    }

    builder.insert = (rows: Record<string, unknown>[]) => {
      calls.inserted.push(rows)
      return Promise.resolve({ error: null })
    }

    builder.update = () => ({
      in: (_col: string, ids: string[]) => {
        calls.revokedIds.push(ids)
        return Promise.resolve({ error: null })
      },
    })

    return builder
  }

  return { client: { from: table } as unknown as SupabaseClient, calls }
}

beforeEach(() => vi.clearAllMocks())

describe('saveComplianceConfig', () => {
  it('writes the jurisdiction and grants the approver set', async () => {
    const { client, calls } = makeClient({ activeApprovers: [] })

    await saveComplianceConfig(
      client,
      WORKSPACE,
      {
        jurisdiction: 'UAE',
        regulator: 'DFSA',
        dataResidencyRegion: null,
        brandPackReady: true,
        approvers: [{ approverId: 'user-a', role: 'compliance_officer' }],
      },
      STAFF,
    )

    expect(calls.configUpsert[0]).toMatchObject({
      client_workspace_id: WORKSPACE,
      jurisdiction: 'UAE',
      regulator: 'DFSA',
      brand_pack_ready: true,
    })
    expect(calls.inserted[0]).toEqual([
      {
        client_workspace_id: WORKSPACE,
        approver_id: 'user-a',
        role: 'compliance_officer',
        granted_by: STAFF,
      },
    ])
  })

  it('never upserts the approver set — its unique index is PARTIAL, so ON CONFLICT throws 42P10', async () => {
    // `UNIQUE (client_workspace_id, approver_id) WHERE revoked_at IS NULL` cannot be inferred
    // by a bare ON CONFLICT. The same mistake in social_connections has been breaking every
    // social account connection in production; this asserts we did not make it a third time.
    const { client, calls } = makeClient({ activeApprovers: [] })

    await saveComplianceConfig(
      client,
      WORKSPACE,
      {
        jurisdiction: 'UAE',
        regulator: null,
        dataResidencyRegion: null,
        brandPackReady: false,
        approvers: [{ approverId: 'user-a', role: 'mlro' }],
      },
      STAFF,
    )

    expect(calls.usedOnConflictOnApprovers).toBe(false)
  })

  it('leaves an unchanged approver alone rather than re-granting them', async () => {
    // Re-inserting an already-active approver violates the partial unique index (23505), and
    // re-granting would also reset granted_by/granted_at on a grant nobody changed.
    const { client, calls } = makeClient({
      activeApprovers: [{ id: 'row-1', approver_id: 'user-a', role: 'compliance_officer' }],
    })

    await saveComplianceConfig(
      client,
      WORKSPACE,
      {
        jurisdiction: 'UAE',
        regulator: null,
        dataResidencyRegion: null,
        brandPackReady: false,
        approvers: [{ approverId: 'user-a', role: 'compliance_officer' }],
      },
      STAFF,
    )

    expect(calls.revokedIds).toEqual([])
    expect(calls.inserted).toEqual([])
  })

  it('revokes an approver who was removed', async () => {
    const { client, calls } = makeClient({
      activeApprovers: [{ id: 'row-1', approver_id: 'user-a', role: 'compliance_officer' }],
    })

    await saveComplianceConfig(
      client,
      WORKSPACE,
      {
        jurisdiction: 'UAE',
        regulator: null,
        dataResidencyRegion: null,
        brandPackReady: false,
        approvers: [],
      },
      STAFF,
    )

    expect(calls.revokedIds).toEqual([['row-1']])
    expect(calls.inserted).toEqual([])
  })

  it('revokes BEFORE inserting when an approver’s role changes', async () => {
    // The partial index is on (workspace, approver) regardless of role. Insert-then-revoke
    // would collide with the still-active old grant; revoke-then-insert does not.
    const { client, calls } = makeClient({
      activeApprovers: [{ id: 'row-1', approver_id: 'user-a', role: 'compliance_officer' }],
    })

    await saveComplianceConfig(
      client,
      WORKSPACE,
      {
        jurisdiction: 'UAE',
        regulator: null,
        dataResidencyRegion: null,
        brandPackReady: false,
        approvers: [{ approverId: 'user-a', role: 'mlro' }],
      },
      STAFF,
    )

    expect(calls.revokedIds).toEqual([['row-1']])
    expect(calls.inserted[0]).toEqual([
      {
        client_workspace_id: WORKSPACE,
        approver_id: 'user-a',
        role: 'mlro',
        granted_by: STAFF,
      },
    ])
  })

  it('surfaces the exempt-pieces trigger’s message instead of "failed to save"', async () => {
    // `enforce_jurisdiction_set_no_exempt_pieces` RAISEs when the workspace already holds
    // not_regulated / legacy_exempt pieces. "Resolve them first" is actionable; a generic
    // failure is a support ticket.
    const { client } = makeClient({
      configError: {
        message:
          'Cannot configure jurisdiction for workspace ws-1 while not_regulated/legacy_exempt pieces exist (resolve them first)',
      },
    })

    await expect(
      saveComplianceConfig(
        client,
        WORKSPACE,
        {
          jurisdiction: 'UAE',
          regulator: null,
          dataResidencyRegion: null,
          brandPackReady: false,
          approvers: [{ approverId: 'user-a', role: 'mlro' }],
        },
        STAFF,
      ),
    ).rejects.toThrow(/resolve them first/)

    await expect(
      saveComplianceConfig(
        client,
        WORKSPACE,
        {
          jurisdiction: 'UAE',
          regulator: null,
          dataResidencyRegion: null,
          brandPackReady: false,
          approvers: [],
        },
        STAFF,
      ),
    ).rejects.toBeInstanceOf(ComplianceConfigError)
  })
})

/**
 * ENG-288 — the self-grant rule, moved into the function so every caller gets it.
 *
 * `trg_prevent_self_grant_approver` EXEMPTS `service_role`, which is what every caller of
 * `saveComplianceConfig` writes as, so the database cannot enforce this. It used to be enforced in
 * `/api/clients/[workspaceId]/compliance-config` alone — and a one-off script wrote through the
 * service client and granted its own operator, bypassing both the trigger and the route.
 */
describe('saveComplianceConfig — no self-granting', () => {
  it('refuses to insert an approver whose grant would come from themselves', async () => {
    const client = makeClient()
    await expect(
      saveComplianceConfig(
        client.client as unknown as SupabaseClient,
        WORKSPACE,
        { jurisdiction: 'UAE', regulator: 'CMA', dataResidencyRegion: null, brandPackReady: false,
          approvers: [{ approverId: STAFF, role: 'compliance_officer' }] },
        STAFF, // granter === approver
      ),
    ).rejects.toThrow(ComplianceConfigError)
    expect(client.calls.inserted).toEqual([]) // and nothing was written
  })

  it('allows granting SOMEONE ELSE, so the rule is not a blanket refusal', async () => {
    const client = makeClient()
    await saveComplianceConfig(
      client.client as unknown as SupabaseClient,
      WORKSPACE,
      { jurisdiction: 'UAE', regulator: 'CMA', dataResidencyRegion: null, brandPackReady: false,
        approvers: [{ approverId: 'someone-else', role: 'compliance_officer' }] },
      STAFF,
    )
    expect(client.calls.inserted.length).toBe(1)
  })

  it('does NOT refuse an operator who is ALREADY an approver from saving the config', async () => {
    // The check is scoped to rows being INSERTED. Checking the whole desired set would break
    // `onboarding-basics`, which passes `approvers: existing.approvers` straight through — an
    // operator\'s own pre-existing row would read as a fresh self-grant and lock them out of the step.
    const client = makeClient({ activeApprovers: [{ id: 'row-1', approver_id: STAFF, role: 'compliance_officer' }] })
    await saveComplianceConfig(
      client.client as unknown as SupabaseClient,
      WORKSPACE,
      { jurisdiction: 'UAE', regulator: 'CMA', dataResidencyRegion: null, brandPackReady: false,
        approvers: [{ approverId: STAFF, role: 'compliance_officer' }] },
      STAFF,
    )
    expect(client.calls.inserted).toEqual([]) // unchanged, so nothing to insert and nothing to refuse
  })
})

describe('loadComplianceConfig', () => {
  it('reads only the ACTIVE approvers — a revoked grant is not an approver', async () => {
    const { client } = makeClient({
      activeApprovers: [{ id: 'row-1', approver_id: 'user-a', role: 'mlro' }],
    })

    const config = await loadComplianceConfig(client, WORKSPACE)

    expect(config.jurisdiction).toBe('UAE')
    expect(config.approvers).toEqual([{ approverId: 'user-a', role: 'mlro' }])
  })
})
