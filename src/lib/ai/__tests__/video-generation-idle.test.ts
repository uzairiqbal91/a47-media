import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  hasGoogleNonterminalJobs,
  hasHiggsfieldCopyInFlight,
  hasPendingUnsubmittedJobs,
  hasProviderProcessingPolls,
  hasReuploadWork,
  hasUsageSettlementWork,
} from '@/lib/ai/video-generation-idle'

type Op = { columns: string; filters: Record<string, unknown> }

function makeClient(opts: {
  rows?: Array<{ id: string }>
  error?: { message: string } | null
}) {
  const ops: Op[] = []
  const client = {
    from: (table: string) => {
      const filters: Record<string, unknown> = { table }
      let columns = ''
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {}
      b.select = (cols: string) => {
        columns = cols
        return b
      }
      b.eq = (col: string, val: unknown) => {
        filters[col] = val
        return b
      }
      b.in = (col: string, val: unknown) => {
        filters[`in:${col}`] = val
        return b
      }
      b.not = (col: string, op: string, val: unknown) => {
        filters[`not:${col}`] = [op, val]
        return b
      }
      b.is = (col: string, val: unknown) => {
        filters[`is:${col}`] = val
        return b
      }
      b.gt = (col: string, val: unknown) => {
        filters[`gt:${col}`] = val
        return b
      }
      b.limit = (n: number) => {
        filters.limit = n
        ops.push({ columns, filters: { ...filters } })
        return Promise.resolve({ data: opts.rows ?? [], error: opts.error ?? null })
      }
      return b
    },
  }
  return { client: client as unknown as SupabaseClient, ops }
}

describe('video-generation idle probes (ENG-623)', () => {
  it('is false when no processing rows exist', async () => {
    const { client, ops } = makeClient({ rows: [] })
    expect(await hasProviderProcessingPolls(client, ['dashscope'])).toBe(false)
    expect(ops[0]).toMatchObject({
      columns: 'id',
      filters: {
        status: 'processing',
        provider: 'dashscope',
        limit: 1,
        'not:external_task_id': ['is', null],
      },
    })
  })

  it('wakes for a Higgsfield copy that has not finished', async () => {
    const { client, ops } = makeClient({ rows: [{ id: 'gen-1' }] })
    expect(await hasHiggsfieldCopyInFlight(client)).toBe(true)
    expect(ops[0]).toMatchObject({
      columns: 'id',
      filters: {
        provider: 'higgsfield',
        status: 'downloading',
        limit: 1,
        'not:external_task_id': ['is', null],
      },
    })
  })

  it('is true when a processing row exists', async () => {
    const { client } = makeClient({ rows: [{ id: 'gen-1' }] })
    expect(await hasProviderProcessingPolls(client, ['kling', 'fal'])).toBe(true)
  })

  it('fails open toward work when the probe errors', async () => {
    const { client } = makeClient({ error: { message: 'timeout' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await hasPendingUnsubmittedJobs(client)).toBe(true)
    spy.mockRestore()
  })

  it('settlement probe filters completed + recon status + model', async () => {
    const { client, ops } = makeClient({ rows: [] })
    expect(await hasUsageSettlementWork(client, 'wan3.0-r2v')).toBe(false)
    expect(ops[0].filters).toMatchObject({
      model: 'wan3.0-r2v',
      status: 'completed',
      'in:usage_reconciliation_status': ['pending', 'missing-usage', 'retryable-error'],
      limit: 1,
    })
  })

  it('pending probe requires an unsubmitted row', async () => {
    const { client, ops } = makeClient({ rows: [{ id: 'p1' }] })
    expect(await hasPendingUnsubmittedJobs(client)).toBe(true)
    expect(ops[0].filters).toMatchObject({
      status: 'pending',
      'is:external_task_id': null,
      limit: 1,
    })
  })

  it('google nonterminal probe over-includes live Omni rows', async () => {
    const { client, ops } = makeClient({ rows: [{ id: 'g1' }] })
    expect(await hasGoogleNonterminalJobs(client)).toBe(true)
    expect(ops[0].filters).toMatchObject({
      provider: 'google',
      'in:status': ['pending', 'processing', 'downloading'],
      limit: 1,
    })
  })

  it('reupload probe is false when no pending/uploading/retry rows exist', async () => {
    const { client, ops } = makeClient({ rows: [] })
    expect(await hasReuploadWork(client, new Date('2026-09-14T00:00:00.000Z'))).toBe(false)
    expect(ops[0]).toMatchObject({
      columns: 'id',
      filters: { 'in:reupload_status': ['pending', 'uploading'], limit: 1 },
    })
    expect(ops[1].filters).toMatchObject({
      provider: 'dashscope',
      reupload_status: 'failed',
      status: 'completed',
      limit: 1,
    })
  })
})
