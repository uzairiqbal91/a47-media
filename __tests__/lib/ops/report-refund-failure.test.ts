/**
 * U13 (R16) — the refund-failure alert helper + its wiring into the refund helpers.
 *
 * The contract under test: alerts fire on RPC error and thrown error ONLY (never on the benign -1
 * already-refunded sentinel, never on success); a still-firing failure increments ONE deduped row;
 * and the alert write is best-effort — a missing table (pre-DDL) can never mask or break the money
 * path's existing behavior (console.error + `false`).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { refundAvatarCredits } from '@/lib/credits/refund-avatar-credits'

interface AlertsState {
  existing?: { id: string; occurrence_count: number; status?: string } | null
  /** When set, successive ops_alerts reads pop from this queue (race simulations). */
  readQueue?: Array<{ id: string; occurrence_count: number; status?: string } | null>
  readError?: { message: string } | null
  insertError?: { code?: string; message: string } | null
  /** Simulate the CAS status precondition MISSING on the Nth update (0-indexed): that update
   *  matches zero rows, so the helper re-reads and re-applies. */
  casMissOn?: number[]
}

/** Chainable stub covering the helper's read → update|insert flow plus an rpc() knob. */
function fakeClient(
  alerts: AlertsState = {},
  rpc: { data?: unknown; error?: { message: string } | null; throws?: boolean } = {},
) {
  const inserts: Array<Record<string, unknown>> = []
  const updates: Array<{ vals: Record<string, unknown>; filters: Record<string, unknown> }> = []

  function builder(table: string) {
    const state = { op: 'select', vals: null as Record<string, unknown> | null, filters: {} as Record<string, unknown>, selected: false }
    const b: Record<string, unknown> = {}
    b.select = () => { state.selected = true; return b }
    b.update = (vals: Record<string, unknown>) => { state.op = 'update'; state.vals = vals; return b }
    b.insert = (vals: Record<string, unknown>) => { state.op = 'insert'; state.vals = vals; return b }
    b.eq = (col: string, val: unknown) => { state.filters[col] = val; return b }
    b.maybeSingle = async () => {
      if (table !== 'ops_alerts') return { data: null, error: null }
      if (alerts.readError) return { data: null, error: alerts.readError }
      if (alerts.readQueue) return { data: alerts.readQueue.shift() ?? null, error: null }
      return { data: alerts.existing ?? null, error: null }
    }
    b.then = (res: (v: unknown) => unknown) => {
      if (state.op === 'insert') {
        inserts.push(state.vals!)
        return Promise.resolve({ error: alerts.insertError ?? null }).then(res)
      }
      if (state.op === 'update') {
        const idx = updates.length
        updates.push({ vals: state.vals!, filters: state.filters })
        // An update with a chained .select('id') returns the matched rows. The CAS misses (zero
        // rows) when this update index is in casMissOn — modelling a concurrent status change.
        const matched = alerts.casMissOn?.includes(idx) ? [] : [{ id: state.filters.id }]
        return Promise.resolve({ data: state.selected ? matched : null, error: null }).then(res)
      }
      return Promise.resolve({ error: null }).then(res)
    }
    return b
  }

  const client = {
    from: (t: string) => builder(t),
    rpc: vi.fn(async () => {
      if (rpc.throws) throw new Error('network down')
      return { data: rpc.data ?? null, error: rpc.error ?? null }
    }),
  } as unknown as SupabaseClient

  return { client, inserts, updates }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('reportRefundFailure', () => {
  it('first failure inserts an open alert with kind + dedupe key + context', async () => {
    const { client, inserts } = fakeClient()
    await reportRefundFailure(client, { dedupeKey: 'gen-1', message: 'refund failed', context: { amount: 5 } })
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({ kind: 'refund_failure', dedupe_key: 'gen-1', message: 'refund failed', context: { amount: 5 } })
  })

  it('a second identical failure INCREMENTS the deduped row — no new insert', async () => {
    const { client, inserts, updates } = fakeClient({ existing: { id: 'alert-1', occurrence_count: 3, status: 'open' } })
    await reportRefundFailure(client, { dedupeKey: 'gen-1', message: 'still failing' })
    expect(inserts).toHaveLength(0)
    expect(updates).toHaveLength(1)
    expect(updates[0].vals.occurrence_count).toBe(4)
    expect(updates[0].vals.last_seen_at).toBeTruthy()
    // an OPEN row is not touched status-wise
    expect(updates[0].vals.status).toBeUndefined()
  })

  it('review F1: recurrence on a RESOLVED alert REOPENS it — status open, resolution attribution cleared', async () => {
    const { client, updates } = fakeClient({ existing: { id: 'alert-1', occurrence_count: 7, status: 'resolved' } })
    await reportRefundFailure(client, { dedupeKey: 'gen-1', message: 'it is back' })
    expect(updates).toHaveLength(1)
    expect(updates[0].vals).toMatchObject({ status: 'open', resolved_by: null, resolved_at: null, occurrence_count: 8 })
  })

  it('review F1 (round 2): a CAS miss (status changed under us) re-reads and re-applies once', async () => {
    const { client, updates } = fakeClient({
      // read #1 sees resolved; the reopen update MISSES the CAS (someone re-resolved); re-read #2
      // sees resolved again and the second update lands.
      readQueue: [
        { id: 'alert-1', occurrence_count: 7, status: 'resolved' },
        { id: 'alert-1', occurrence_count: 8, status: 'resolved' },
      ],
      casMissOn: [0],
    })
    await reportRefundFailure(client, { dedupeKey: 'gen-1', message: 'flapping' })
    expect(updates).toHaveLength(2) // first CAS'd out, second applied
    expect(updates[1].vals).toMatchObject({ status: 'open', resolved_by: null, resolved_at: null })
  })

  it('review F1 (round 3): a persistent flip-storm FORCE-reopens after the bounded CAS retries', async () => {
    // Every CAS attempt misses (4 tries: depth 0..3); the final unconditional force-reopen lands.
    const resolved = { id: 'alert-1', occurrence_count: 7, status: 'resolved' }
    const { client, updates } = fakeClient({
      readQueue: [resolved, resolved, resolved, resolved],
      casMissOn: [0, 1, 2, 3],
    })
    await reportRefundFailure(client, { dedupeKey: 'gen-1', message: 'still broken' })
    // 4 CAS'd updates (all missed) + 1 unconditional force-reopen
    expect(updates).toHaveLength(5)
    const force = updates[updates.length - 1]
    expect(force.filters).not.toHaveProperty('status') // unconditional by id — a failing refund MUST be visible
    expect(force.vals).toMatchObject({ status: 'open', resolved_by: null, resolved_at: null })
  })

  it('review F1: recurrence on an ACKED alert stays acked (already in the actionable lane)', async () => {
    const { client, updates } = fakeClient({ existing: { id: 'alert-1', occurrence_count: 2, status: 'acked' } })
    await reportRefundFailure(client, { dedupeKey: 'gen-1', message: 'still failing' })
    expect(updates[0].vals.status).toBeUndefined()
    expect(updates[0].vals.occurrence_count).toBe(3)
  })

  it('a lost insert race (23505) re-reads the winner and folds into its row (incl. reopen semantics)', async () => {
    const { client, updates } = fakeClient({
      insertError: { code: '23505', message: 'duplicate key' },
      // first read: no row (so we insert); re-read after the conflict: the winner's row
      readQueue: [null, { id: 'winner-1', occurrence_count: 1, status: 'open' }],
    })
    await reportRefundFailure(client, { dedupeKey: 'gen-1', message: 'race' })
    expect(updates).toHaveLength(1)
    expect(updates[0].filters.id).toBe('winner-1')
    expect(updates[0].vals.occurrence_count).toBe(2)
  })

  it('missing table (pre-DDL) → swallowed after a log line, never a throw', async () => {
    const { client } = fakeClient({ readError: { message: 'relation "public.ops_alerts" does not exist' } })
    await expect(
      reportRefundFailure(client, { dedupeKey: 'gen-1', message: 'refund failed' }),
    ).resolves.toBeUndefined()
  })
})

describe('refundVideoCredits wiring', () => {
  it('RPC error → alert upserted AND the helper still returns false with its console.error', async () => {
    const { client, inserts } = fakeClient({}, { error: { message: 'FK violation' } })
    const ok = await refundVideoCredits(client, 'job-9', 'pub-1', 5, 'render failed')
    expect(ok).toBe(false)
    expect(console.error).toHaveBeenCalled()
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({ dedupe_key: 'job-9', kind: 'refund_failure' })
    expect((inserts[0].context as Record<string, unknown>).error).toBe('FK violation')
  })

  it('thrown RPC → alert upserted, still returns false', async () => {
    const { client, inserts } = fakeClient({}, { throws: true })
    const ok = await refundVideoCredits(client, 'job-9', 'pub-1', 5, 'render failed')
    expect(ok).toBe(false)
    expect(inserts).toHaveLength(1)
  })

  it('-1 already-refunded sentinel → NO alert (benign idempotent no-op)', async () => {
    const { client, inserts, updates } = fakeClient({}, { data: -1 })
    const ok = await refundVideoCredits(client, 'job-9', 'pub-1', 5, 'race')
    expect(ok).toBe(false)
    expect(inserts).toHaveLength(0)
    expect(updates).toHaveLength(0)
  })

  it('successful refund → NO alert', async () => {
    const { client, inserts } = fakeClient({}, { data: 42 })
    const ok = await refundVideoCredits(client, 'job-9', 'pub-1', 5, 'ok')
    expect(ok).toBe(true)
    expect(inserts).toHaveLength(0)
  })

  it('alert-write failure (missing table) leaves the refund path unaffected — still returns false, no throw', async () => {
    const { client } = fakeClient(
      { readError: { message: 'relation "public.ops_alerts" does not exist' } },
      { error: { message: 'FK violation' } },
    )
    await expect(refundVideoCredits(client, 'job-9', 'pub-1', 5, 'render failed')).resolves.toBe(false)
  })
})

describe('refundAvatarCredits wiring', () => {
  it('RPC error → alert with the avatar table context; -1 → silent', async () => {
    const failing = fakeClient({}, { error: { message: 'boom' } })
    expect(await refundAvatarCredits(failing.client, 'gen-7', 'pub-1', 3, 'cancelled')).toBe(false)
    expect(failing.inserts[0]).toMatchObject({ dedupe_key: 'gen-7' })
    expect((failing.inserts[0].context as Record<string, unknown>).table).toBe('ai_avatar_generations')

    const already = fakeClient({}, { data: -1 })
    expect(await refundAvatarCredits(already.client, 'gen-7', 'pub-1', 3, 'race')).toBe(false)
    expect(already.inserts).toHaveLength(0)
  })
})
