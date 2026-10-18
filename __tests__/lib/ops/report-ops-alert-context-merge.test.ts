/**
 * ENG-298 KTD4 — `reportOpsAlert` names its outcome and MERGES context on recurrence.
 *
 * The bug this prevents is invisible in the alert panel and expensive on the board: the bump path
 * used to REPLACE `context` wholesale, so a caller-stored Linear issue id vanished on the next
 * recurrence, the reconciler saw no id, and filed a fresh ticket — every day, forever.
 */
import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

type Existing = { id: string; occurrence_count: number | null; status: string; context: unknown } | null

function makeClient(existing: Existing, opts: { insertError?: { code?: string; message: string } } = {}) {
  const updates: Record<string, unknown>[] = []
  const inserts: Record<string, unknown>[] = []
  const client = {
    from() {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      chain.select = self
      chain.eq = self
      chain.maybeSingle = () => Promise.resolve({ data: existing, error: null })
      chain.update = (patch: Record<string, unknown>) => {
        updates.push(patch)
        const updateChain: Record<string, unknown> = {}
        updateChain.eq = () => updateChain
        updateChain.select = () => Promise.resolve({ data: [{ id: existing?.id ?? 'x' }], error: null })
        updateChain.then = (resolve: (v: unknown) => unknown) => resolve({ error: null })
        return updateChain
      }
      chain.insert = (row: Record<string, unknown>) => {
        inserts.push(row)
        return {
          select: () =>
            Promise.resolve({
              data: opts.insertError ? null : [{ id: 'new-alert' }],
              error: opts.insertError ?? null,
            }),
        }
      }
      return chain
    },
  } as unknown as SupabaseClient
  return { client, updates, inserts }
}

const REPORT = {
  kind: 'editorial_source_watchdog',
  dedupeKey: 'editorial_zero_ingest',
  message: 'No editorial articles arrived',
}

describe('reportOpsAlert — outcome', () => {
  it('reports `inserted` and the new row id on a first firing', async () => {
    const { client } = makeClient(null)
    const result = await reportOpsAlert(client, { ...REPORT, context: { a: 1 } })
    // ENG-1321 — an urgent kind also stamps its `urgent` notice state onto the context.
    expect(result).toMatchObject({ outcome: 'inserted', alertId: 'new-alert', status: 'open', occurrenceCount: 1, context: { a: 1 } })
  })

  it('reports `bumped` on a recurrence of an open alert', async () => {
    const { client } = makeClient({ id: 'alert-1', occurrence_count: 3, status: 'open', context: {} })
    const result = await reportOpsAlert(client, REPORT)
    expect(result.outcome).toBe('bumped')
    expect(result.alertId).toBe('alert-1')
  })

  it('reports `reopened` when the recurrence revives a resolved alert', async () => {
    const { client, updates } = makeClient({ id: 'alert-1', occurrence_count: 1, status: 'resolved', context: {} })
    const result = await reportOpsAlert(client, REPORT)
    expect(result.outcome).toBe('reopened')
    expect(updates[0]).toMatchObject({ status: 'open', resolved_by: null, resolved_at: null })
  })

  it('reports `dropped` when the write fails — never readable as "the alert is live"', async () => {
    const { client } = makeClient(null, { insertError: { message: 'relation does not exist' } })
    const result = await reportOpsAlert(client, REPORT)
    expect(result).toEqual({ outcome: 'dropped', alertId: null, context: {}, status: null, occurrenceCount: 0 })
  })
})

describe('reportOpsAlert — context merge (the daily-duplicate fix)', () => {
  it('a bump PRESERVES a caller-stored issue id it knows nothing about', async () => {
    const { client, updates } = makeClient({
      id: 'alert-1',
      occurrence_count: 2,
      status: 'open',
      context: { linearIssueId: 'lin-1', linearIssueIdentifier: 'ENG-999' },
    })

    const result = await reportOpsAlert(client, { ...REPORT, context: { window24h: { arrivals: 0 } } })

    expect(updates[0].context).toMatchObject({
      linearIssueId: 'lin-1',
      linearIssueIdentifier: 'ENG-999',
      window24h: { arrivals: 0 },
    })
    // And the caller can read the merge result back without a second query.
    expect(result.context.linearIssueId).toBe('lin-1')
  })

  it('the incoming keys win on collision — the alert still reflects today', async () => {
    const { client, updates } = makeClient({
      id: 'alert-1',
      occurrence_count: 1,
      status: 'open',
      context: { window24h: { arrivals: 99 }, linearIssueId: 'lin-1' },
    })

    await reportOpsAlert(client, { ...REPORT, context: { window24h: { arrivals: 0 } } })

    expect(updates[0].context).toEqual({ window24h: { arrivals: 0 }, linearIssueId: 'lin-1' })
  })

  it('a reopen merges too — a ticket closed and reopened keeps its id', async () => {
    const { client, updates } = makeClient({
      id: 'alert-1',
      occurrence_count: 1,
      status: 'resolved',
      context: { linearIssueId: 'lin-1' },
    })

    const result = await reportOpsAlert(client, { ...REPORT, context: { checkedAt: 'now' } })

    expect(result.outcome).toBe('reopened')
    expect(updates[0].context).toEqual({ linearIssueId: 'lin-1', checkedAt: 'now' })
  })

  it('a non-object stored context is treated as absent rather than spread', async () => {
    const { client, updates } = makeClient({ id: 'alert-1', occurrence_count: 1, status: 'open', context: 'junk' })
    await reportOpsAlert(client, { ...REPORT, context: { a: 1 } })
    expect(updates[0].context).toEqual({ a: 1 })
  })
})
