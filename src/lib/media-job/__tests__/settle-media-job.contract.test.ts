/**
 * ENG-2487 — the settle contract every media type must pass. Image and voice run it today; video
 * joins when its settle moves here. The REAL refund wrappers run against a fake database whose
 * refund RPCs behave like the SQL ones: they flip the row's `credits_refunded` once, atomically,
 * and answer -1 when it is already flipped.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const alerts = vi.hoisted(() => [] as { kind: string; dedupeKey: string; message: string }[])
vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: vi.fn(async (_client: unknown, report: { kind: string; dedupeKey: string; message: string }) => {
    alerts.push(report)
    return { outcome: 'inserted', alertId: 'a', context: {}, status: 'open', occurrenceCount: 1 }
  }),
}))

import { MEDIA_OUTCOME_UNKNOWN_KIND, settleFailed, settleMediaJob, type MediaJobKind } from '@/lib/media-job/settle-media-job'

type Row = { status: string; credits_refunded: boolean }

const KINDS: { kind: MediaJobKind; table: string; rpc: string; idParam: string }[] = [
  { kind: 'image', table: 'ai_image_generations', rpc: 'refund_image_credits', idParam: 'p_image_gen_id' },
  { kind: 'voice', table: 'ai_voice_generations', rpc: 'refund_voice_credits', idParam: 'p_voice_gen_id' },
]

function fakeDb(spec: (typeof KINDS)[number]) {
  const rows = new Map<string, Row>()
  const refunds: { id: string; amount: number }[] = []
  let rpcError: { message: string } | null = null
  let readError: { message: string } | null = null
  const client = {
    rpc: vi.fn(async (name: string, params: Record<string, unknown>) => {
      // Yield first, so two settles really interleave before either flips the flag.
      await Promise.resolve()
      if (name !== spec.rpc) return { data: null, error: { message: `wrong rpc ${name}` } }
      if (rpcError) return { data: null, error: rpcError }
      const id = String(params[spec.idParam])
      const row = rows.get(id)
      if (!row || row.credits_refunded) return { data: -1, error: null }
      row.credits_refunded = true
      refunds.push({ id, amount: Number(params.p_amount) })
      return { data: 1000, error: null }
    }),
    from: vi.fn((table: string) => {
      const query = {
        id: '',
        select: () => query,
        eq: (_column: string, value: string) => { query.id = value; return query },
        maybeSingle: async () => {
          if (table !== spec.table) return { data: null, error: { message: `wrong table ${table}` } }
          if (readError) return { data: null, error: readError }
          const row = rows.get(query.id)
          return { data: row ? { status: row.status } : null, error: null }
        },
      }
      return query
    }),
  }
  return {
    client: client as unknown as SupabaseClient,
    rpc: client.rpc,
    rows,
    refunds,
    failRpc: (message: string) => { rpcError = { message } },
    failRead: (message: string) => { readError = { message } },
  }
}

describe.each(KINDS)('settleMediaJob contract — $kind', (spec) => {
  let db: ReturnType<typeof fakeDb>
  const row = { id: 'gen-1', publisherId: 'pub-1', amount: 27 }
  beforeEach(() => {
    alerts.length = 0
    vi.spyOn(console, 'error').mockImplementation(() => {})
    db = fakeDb(spec)
    db.rows.set('gen-1', { status: 'failed', credits_refunded: false })
  })

  it('a definite failure is refunded exactly once, even when settled twice at the same time and again later', async () => {
    const failed = { kind: 'failed', reason: 'provider down' } as const
    const results = await Promise.all([
      settleMediaJob(db.client, spec.kind, row, failed),
      settleMediaJob(db.client, spec.kind, row, failed),
    ])
    results.push(await settleMediaJob(db.client, spec.kind, row, failed))

    expect(db.refunds).toEqual([{ id: 'gen-1', amount: 27 }])
    expect(results.filter((r) => r === 'refunded')).toHaveLength(1)
    expect(results.filter((r) => r === 'not_refunded')).toHaveLength(2)
  })

  it('the race that loses (-1, already refunded) is silent: no alert', async () => {
    db.rows.set('gen-1', { status: 'failed', credits_refunded: true })

    expect(await settleMediaJob(db.client, spec.kind, row, { kind: 'failed', reason: 'sweep' })).toBe('not_refunded')
    expect(alerts).toEqual([])
  })

  it('an unknown outcome is never refunded and never written: it raises one staff alert', async () => {
    expect(await settleMediaJob(db.client, spec.kind, row, { kind: 'unknown', reason: 'lost reply' })).toBe('escalated')

    expect(db.rpc).not.toHaveBeenCalled()
    expect(db.client.from).not.toHaveBeenCalled()
    expect(alerts.map((a) => [a.kind, a.dedupeKey])).toEqual([[MEDIA_OUTCOME_UNKNOWN_KIND, 'gen-1']])
  })

  it('a completed result is never refunded', async () => {
    expect(await settleMediaJob(db.client, spec.kind, row, { kind: 'completed' })).toBe('kept')

    expect(db.rpc).not.toHaveBeenCalled()
    expect(alerts).toEqual([])
  })

  it('a failure reported after the row completed is ignored for the refund and escalated', async () => {
    db.rows.set('gen-1', { status: 'completed', credits_refunded: false })

    expect(await settleMediaJob(db.client, spec.kind, row, { kind: 'failed', reason: 'finalize reply lost' })).toBe('kept')

    expect(db.refunds).toEqual([])
    expect(alerts.map((a) => a.kind)).toEqual([MEDIA_OUTCOME_UNKNOWN_KIND])
  })

  it('a status the caller already holds is used without a read; completed still blocks', async () => {
    db.rows.set('gen-1', { status: 'failed', credits_refunded: false })

    expect(await settleMediaJob(db.client, spec.kind, { ...row, status: 'completed' }, { kind: 'failed', reason: 'x' })).toBe('kept')
    expect(db.client.from).not.toHaveBeenCalled()
    expect(await settleMediaJob(db.client, spec.kind, { ...row, status: 'processing' }, { kind: 'failed', reason: 'timeout' })).toBe('refunded')
    expect(db.client.from).not.toHaveBeenCalled()
  })

  it('a status read that fails is not evidence of delivery: the caller\'s failure still refunds', async () => {
    db.failRead('connection reset')

    expect(await settleMediaJob(db.client, spec.kind, row, { kind: 'failed', reason: 'provider down' })).toBe('refunded')
    expect(db.refunds).toHaveLength(1)
  })

  it('a refund the database refuses answers not_refunded and raises the refund_failure alert', async () => {
    db.failRpc('no recorded charge')

    expect(await settleMediaJob(db.client, spec.kind, row, { kind: 'failed', reason: 'provider down' })).toBe('not_refunded')
    expect(alerts.map((a) => a.kind)).toEqual(['refund_failure'])
  })

  it('nothing charged refunds nothing', async () => {
    expect(await settleMediaJob(db.client, spec.kind, { ...row, amount: 0 }, { kind: 'failed', reason: 'x' })).toBe('not_refunded')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('settleFailed answers the wrappers\' boolean: true only when this call refunded', async () => {
    const refund = settleFailed(spec.kind)

    expect(await refund(db.client, 'gen-1', 'pub-1', 27, 'cancelled before start')).toBe(true)
    expect(await refund(db.client, 'gen-1', 'pub-1', 27, 'cancelled before start')).toBe(false)
    expect(db.refunds).toHaveLength(1)
  })
})
