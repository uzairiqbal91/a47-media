/**
 * Behavioural tests for the R35 confirmation helpers (U9b).
 *
 * ─── Why these exist ───
 *
 * `recordClientConfirmation` is the ONLY control on the confirmation write path. The DB guard does
 * not constrain it: `createStaffWorkspaceSession` already returns a service-role client, so the
 * trigger's `auth.role() IS DISTINCT FROM 'service_role'` predicate never fires for this caller.
 * The guard's job is to stop a token-bearing owner writing the columns directly (proved against a
 * real Postgres in `__tests__/integration/lens-definitive-guard.test.ts`). Everything protecting
 * THIS path is the scoping below, and until now none of it had a test.
 *
 * The mock records the filters each query applies, because the filters ARE the control — asserting
 * only the returned status would pass for a helper that scoped nothing.
 */
import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  recordClientConfirmation,
  loadClientConfirmation,
} from '@/lib/clients/lens-client-confirmation'

const WS = '11111111-1111-1111-1111-111111111111'
const OTHER_WS = '22222222-2222-2222-2222-222222222222'
const LENS = '33333333-3333-3333-3333-333333333333'
const VERSION = '44444444-4444-4444-4444-444444444444'
const STAFF = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

type Result = { data: unknown; error: { message: string } | null }
interface Recorded {
  table: string
  op: 'select' | 'update'
  eqs: Array<[string, unknown]>
  is: Array<[string, unknown]>
  not: Array<[string, string, unknown]>
  order: Array<[string, unknown]>
  limit: number | null
  payload: Record<string, unknown> | null
}

/**
 * A chainable Supabase double that RECORDS every filter and returns a queued result per table hit.
 * Each `from()` call consumes the next queued result, so a two-query helper is scripted in order.
 */
function makeClient(queue: Result[]): { client: SupabaseClient; calls: Recorded[] } {
  const calls: Recorded[] = []
  let i = 0

  const client = {
    from(table: string) {
      const rec: Recorded = {
        table,
        op: 'select',
        eqs: [],
        is: [],
        not: [],
        order: [],
        limit: null,
        payload: null,
      }
      calls.push(rec)
      const result = queue[i++] ?? { data: null, error: null }

      const builder: Record<string, unknown> = {
        select: () => builder,
        update: (payload: Record<string, unknown>) => {
          rec.op = 'update'
          rec.payload = payload
          return builder
        },
        eq: (col: string, val: unknown) => {
          rec.eqs.push([col, val])
          return builder
        },
        is: (col: string, val: unknown) => {
          rec.is.push([col, val])
          return builder
        },
        not: (col: string, op: string, val: unknown) => {
          rec.not.push([col, op, val])
          return builder
        },
        order: (col: string, opts: unknown) => {
          rec.order.push([col, opts])
          return builder
        },
        limit: (n: number) => {
          rec.limit = n
          return Promise.resolve(result)
        },
        maybeSingle: () => Promise.resolve(result),
        then: (resolve: (r: Result) => unknown) => Promise.resolve(result).then(resolve),
      }
      return builder
    },
  } as unknown as SupabaseClient

  return { client, calls }
}

const PARAMS = {
  workspaceId: WS,
  lensId: LENS,
  versionId: VERSION,
  confirmedByName: 'Dana at the client',
  note: 'sounds like us',
  recordedByUserId: STAFF,
  recordedByName: 'Andre',
}

const WRITTEN_ROW = {
  id: VERSION,
  version_number: 2,
  is_current: true,
  client_confirmed_at: '2026-08-06T00:00:00Z',
  client_confirmed_by_name: 'Dana at the client',
  client_confirmation_recorded_by_name: 'Andre',
  client_confirmation_note: 'sounds like us',
}

describe('recordClientConfirmation — the scoping IS the control', () => {
  it('refuses a lens belonging to another workspace', async () => {
    const { client, calls } = makeClient([
      { data: { client_workspace_id: OTHER_WS, lens_type: 'master' }, error: null },
    ])
    const result = await recordClientConfirmation(client, PARAMS)

    expect(result).toEqual({ status: 'lens_workspace_mismatch' })
    // And it stopped there — no write was attempted.
    expect(calls).toHaveLength(1)
    expect(calls[0].table).toBe('lenses')
  })

  it('refuses a non-master lens even when the workspace matches', async () => {
    const { client, calls } = makeClient([
      { data: { client_workspace_id: WS, lens_type: 'sample' }, error: null },
    ])
    const result = await recordClientConfirmation(client, PARAMS)

    expect(result).toEqual({ status: 'lens_workspace_mismatch' })
    expect(calls).toHaveLength(1)
  })

  it('refuses an archived lens (the lookup filters archived_at)', async () => {
    const { client, calls } = makeClient([{ data: null, error: null }])
    const result = await recordClientConfirmation(client, PARAMS)

    expect(result).toEqual({ status: 'lens_workspace_mismatch' })
    // The project-wide lens convention, and load-bearing here: without it a retired lens still
    // passes the ownership check.
    expect(calls[0].is).toContainEqual(['archived_at', null])
  })

  it('returns not_found when the version is not on that lens', async () => {
    const { client } = makeClient([
      { data: { client_workspace_id: WS, lens_type: 'master' }, error: null },
      { data: null, error: null },
    ])
    const result = await recordClientConfirmation(client, PARAMS)
    expect(result).toEqual({ status: 'not_found' })
  })

  it('re-pins lens_id and lens_type on the UPDATE itself, not just on the lookup', async () => {
    // Belt and braces that matters: the version id is caller-supplied, so the write must not be
    // reachable for a version row that belongs to a different lens.
    const { client, calls } = makeClient([
      { data: { client_workspace_id: WS, lens_type: 'master' }, error: null },
      { data: WRITTEN_ROW, error: null },
    ])
    const result = await recordClientConfirmation(client, PARAMS)

    expect(result.status).toBe('ok')
    const write = calls[1]
    expect(write.table).toBe('lens_versions')
    expect(write.op).toBe('update')
    expect(write.eqs).toContainEqual(['id', VERSION])
    expect(write.eqs).toContainEqual(['lens_id', LENS])
    expect(write.eqs).toContainEqual(['lens_type', 'master'])
  })

  it('derives every attribution field server-side and accepts none from the caller', async () => {
    const { client, calls } = makeClient([
      { data: { client_workspace_id: WS, lens_type: 'master' }, error: null },
      { data: WRITTEN_ROW, error: null },
    ])
    await recordClientConfirmation(client, PARAMS)

    const payload = calls[1].payload!
    expect(payload.client_confirmed_by_name).toBe('Dana at the client')
    expect(payload.client_confirmation_recorded_by).toBe(STAFF)
    expect(payload.client_confirmation_recorded_by_name).toBe('Andre')
    // Stamped here, not passed in — the params carry no timestamp at all.
    expect(typeof payload.client_confirmed_at).toBe('string')
    expect(Number.isNaN(Date.parse(payload.client_confirmed_at as string))).toBe(false)
  })

  it('reports supersession from the written row rather than assuming false', async () => {
    // The operator can open v2 while a re-generate lands v3, which clears is_current on v2. A
    // hardcoded false would tell the caller the record is current when the row says otherwise.
    const { client } = makeClient([
      { data: { client_workspace_id: WS, lens_type: 'master' }, error: null },
      { data: { ...WRITTEN_ROW, is_current: false }, error: null },
    ])
    const result = await recordClientConfirmation(client, PARAMS)

    expect(result.status).toBe('ok')
    expect(result.status === 'ok' && result.confirmation.supersededByNewerVersion).toBe(true)
  })

  it('reports NOT superseded when the written row is still current', async () => {
    const { client } = makeClient([
      { data: { client_workspace_id: WS, lens_type: 'master' }, error: null },
      { data: WRITTEN_ROW, error: null },
    ])
    const result = await recordClientConfirmation(client, PARAMS)
    expect(result.status === 'ok' && result.confirmation.supersededByNewerVersion).toBe(false)
  })

  it('throws on a write error rather than reporting success', async () => {
    const { client } = makeClient([
      { data: { client_workspace_id: WS, lens_type: 'master' }, error: null },
      { data: null, error: { message: 'column does not exist' } },
    ])
    await expect(recordClientConfirmation(client, PARAMS)).rejects.toThrow(/column does not exist/)
  })

  it('throws on a lens-lookup error rather than reporting a mismatch', async () => {
    // A lookup FAILURE is not "this lens is not yours". Collapsing them would turn an outage into
    // a 403 the operator would read as a permissions problem.
    const { client } = makeClient([{ data: null, error: { message: 'connection reset' } }])
    await expect(recordClientConfirmation(client, PARAMS)).rejects.toThrow(/connection reset/)
  })
})

describe('loadClientConfirmation — no currency filter, supersession computed', () => {
  it('returns null when the workspace has no master lens', async () => {
    const { client } = makeClient([{ data: null, error: null }])
    expect(await loadClientConfirmation(client, WS)).toBeNull()
  })

  it('returns null when no version carries a confirmation', async () => {
    const { client } = makeClient([
      { data: { id: LENS }, error: null },
      { data: [], error: null },
    ])
    expect(await loadClientConfirmation(client, WS)).toBeNull()
  })

  it('does NOT filter on is_current — a superseded confirmation must stay visible', async () => {
    // The approved-lens.ts rule. Filtering on currency would hide a real confirmation at exactly
    // the moment it matters most: when the operator is deciding whether an edit needs re-asking.
    const { client, calls } = makeClient([
      { data: { id: LENS }, error: null },
      { data: [{ ...WRITTEN_ROW, is_current: false }], error: null },
    ])
    const result = await loadClientConfirmation(client, WS)

    const read = calls[1]
    expect(read.eqs.map(([c]) => c)).not.toContain('is_current')
    expect(read.eqs).toContainEqual(['lens_id', LENS])
    expect(read.eqs).toContainEqual(['lens_type', 'master'])
    expect(read.not).toContainEqual(['client_confirmed_at', 'is', null])
    expect(result?.supersededByNewerVersion).toBe(true)
  })

  it('reports not-superseded for a confirmation on the current version', async () => {
    const { client } = makeClient([
      { data: { id: LENS }, error: null },
      { data: [WRITTEN_ROW], error: null },
    ])
    const result = await loadClientConfirmation(client, WS)
    expect(result?.supersededByNewerVersion).toBe(false)
    expect(result?.confirmedByName).toBe('Dana at the client')
    expect(result?.versionNumber).toBe(2)
  })

  it('throws on a read error rather than reporting "none recorded"', async () => {
    // The page turns this into a fail-closed tri-state; it must be able to tell the two apart.
    const { client } = makeClient([
      { data: { id: LENS }, error: null },
      { data: null, error: { message: 'column client_confirmed_at does not exist' } },
    ])
    await expect(loadClientConfirmation(client, WS)).rejects.toThrow(/does not exist/)
  })
})
