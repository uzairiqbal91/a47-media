import { beforeEach, describe, expect, it, vi } from 'vitest'

const { listSpy, refundSpy, alertSpy } = vi.hoisted(() => ({
  listSpy: vi.fn(),
  refundSpy: vi.fn(async (..._args: unknown[]) => true),
  alertSpy: vi.fn(async (_client: unknown, _report: { kind: string; dedupeKey: string; message: string; context: Record<string, unknown> }) => ({ outcome: 'inserted', alertId: 'alert-1', context: {} })),
}))

vi.mock('@/lib/ai/ai-video-providers', () => ({ listSeedanceTasks: listSpy }))
vi.mock('@/lib/ai/byteplus-accounts', () => ({ getKeyForAccount: (index: number | null) => `key-${index}` }))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits: refundSpy }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: alertSpy }))
vi.mock('@/lib/agent/media-bridge', () => ({ syncGenerationFeedRow: vi.fn(async () => undefined) }))

import { adoptCallbackTask, adoptProviderCallback, settleIndeterminateSubmits, ALERT_AFTER_MS, NO_JOB_AFTER_MS } from '@/lib/ai/settle-indeterminate-submits'
import { AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'

const PUBLISHER = '11111111-2222-3333-4444-555555555555'
const IDENTIFIER = PUBLISHER.replace(/-/g, '')
const NOW = Date.parse('2026-10-16T12:00:00.000Z')
const MODEL_ID = AI_VIDEO_MODELS['seedance-2-5'].modelId

function flagged(id: string, minutesAgo: number, provider = 'byteplus', extra: Record<string, unknown> = {}) {
  const at = new Date(NOW - minutesAgo * 60_000).toISOString()
  return {
    id,
    publisher_id: PUBLISHER,
    model: provider === 'google' ? 'gemini-omni-flash' : 'seedance-2-5',
    provider,
    credit_cost: 120,
    client_workspace_id: null,
    account_index: 1,
    processing_started_at: at,
    created_at: at,
    options: { ratio: '16:9', submitIndeterminate: { provider, at, accountIndex: provider === 'byteplus' ? 1 : null, reason: 'timeout' }, ...extra },
  }
}

function task(id: string, createdMinutesAgo: number, identifier: string | null = IDENTIFIER) {
  return { id, model: MODEL_ID, status: 'running', createdAtMs: NOW - createdMinutesAgo * 60_000, safetyIdentifier: identifier }
}

/** Rows the flagged-row read returns; ids some other row already holds; every update the step makes. */
function mockClient(state: { rows: Array<Record<string, unknown>>; held?: string[] }) {
  const updates: Array<{ id?: string; patch: Record<string, unknown> }> = []
  const client = {
    from: () => ({
      select: (columns: string) => {
        if (columns === 'external_task_id') {
          return { in: () => Promise.resolve({ data: (state.held ?? []).map(id => ({ external_task_id: id })), error: null }) }
        }
        const chain: Record<string, unknown> = {}
        chain.eq = () => chain
        chain.is = () => chain
        chain.or = () => chain
        chain.gte = () => chain
        chain.order = () => chain
        chain.limit = () => Promise.resolve({ data: state.rows, error: null })
        return chain
      },
      update: (patch: Record<string, unknown>) => {
        const record: { id?: string; patch: Record<string, unknown> } = { patch }
        updates.push(record)
        const chain: Record<string, unknown> = {}
        chain.eq = (column: string, value: string) => { if (column === 'id') record.id = value; return chain }
        chain.is = () => chain
        chain.select = () => chain
        chain.maybeSingle = () => {
          state.rows = state.rows.filter(row => row.id !== record.id)
          return Promise.resolve({ data: { id: record.id }, error: null })
        }
        chain.then = (resolve: (v: { error: null }) => unknown) => resolve({ error: null })
        return chain
      },
    }),
  }
  return { client: client as never, updates }
}

beforeEach(() => {
  listSpy.mockReset()
  refundSpy.mockClear()
  alertSpy.mockClear()
})

describe('settleIndeterminateSubmits', () => {
  it('adopts the BytePlus task the user made in the submit window and refunds nothing', async () => {
    listSpy.mockResolvedValue({ complete: true, tasks: [task('cgt-held', 3), task('cgt-ours', 2), task('cgt-other-user', 2, 'someoneelse')] })
    const { client, updates } = mockClient({ rows: [flagged('row-1', 1)], held: ['cgt-held'] })

    const result = await settleIndeterminateSubmits(client, NOW)

    expect(listSpy).toHaveBeenCalledWith('key-1', MODEL_ID, expect.any(Number))
    expect(result).toMatchObject({ adopted: 1, refunded: 0, alerted: 0 })
    expect(updates[0]).toMatchObject({ id: 'row-1', patch: { external_task_id: 'cgt-ours', account_index: 1, options: { ratio: '16:9' } } })
    const started = Date.parse(String(updates[0].patch.processing_started_at))
    expect(Date.now() - started).toBeLessThan(60_000)
    expect(refundSpy).not.toHaveBeenCalled()
  })

  it('fails and refunds once when BytePlus has no task for it after 10 minutes', async () => {
    listSpy.mockResolvedValue({ complete: true, tasks: [task('cgt-held', 12)] })
    const { client, updates } = mockClient({ rows: [flagged('row-1', NO_JOB_AFTER_MS / 60_000 + 1)], held: ['cgt-held'] })

    const result = await settleIndeterminateSubmits(client, NOW)

    expect(result).toMatchObject({ adopted: 0, refunded: 1 })
    expect(updates[0]).toMatchObject({ id: 'row-1', patch: { status: 'failed', error_message: 'There was a problem making your video. Please try again.' } })
    expect(refundSpy).toHaveBeenCalledTimes(1)
    expect(refundSpy).toHaveBeenCalledWith(client, 'row-1', PUBLISHER, 120, expect.any(String))
  })

  it('does not refund when a task in the window has no user id', async () => {
    listSpy.mockResolvedValue({ complete: true, tasks: [task('cgt-unlabeled', 12, null)] })
    const { client } = mockClient({ rows: [flagged('row-1', NO_JOB_AFTER_MS / 60_000 + 1)] })

    const result = await settleIndeterminateSubmits(client, NOW)

    expect(result).toMatchObject({ adopted: 0, refunded: 0 })
    expect(refundSpy).not.toHaveBeenCalled()
  })

  it('refunds a new submit even when alerted rows would fill an oldest-first batch', async () => {
    listSpy.mockResolvedValue({ complete: true, tasks: [] })
    const alerted = Array.from({ length: 50 }, (_, index) => {
      const row = flagged(`old-${index}`, 40)
      ;(row.options.submitIndeterminate as Record<string, unknown>).alertedAt = '2026-10-16T11:00:00.000Z'
      return row
    })
    const fresh = flagged('new', NO_JOB_AFTER_MS / 60_000 + 1)
    const all = [...alerted, fresh]
    let sawFreshRead = false
    const updates: Array<{ id?: string; patch: Record<string, unknown> }> = []
    const client = {
      from: () => ({
        select: (columns: string) => {
          if (columns === 'external_task_id') {
            return { in: () => Promise.resolve({ data: [], error: null }) }
          }
          let mode: 'fresh' | 'retry' | 'all' = 'all'
          const chain: Record<string, unknown> = {}
          chain.eq = () => chain
          chain.is = (column: string, value: unknown) => {
            if (String(column).includes('alertedAt') && value === null) mode = 'fresh'
            return chain
          }
          chain.or = (filter: string) => {
            if (filter.includes('provider.eq.byteplus')) mode = 'retry'
            return chain
          }
          chain.gte = () => chain
          chain.order = () => chain
          chain.limit = (count: number) => {
            sawFreshRead = sawFreshRead || mode === 'fresh'
            const pool = mode === 'fresh'
              ? all.filter(row => !(row.options.submitIndeterminate as { alertedAt?: string }).alertedAt)
              : mode === 'retry'
                ? []
                : [...all].sort((a, b) => Date.parse(a.processing_started_at) - Date.parse(b.processing_started_at))
            return Promise.resolve({ data: pool.slice(0, count), error: null })
          }
          return chain
        },
        update: (patch: Record<string, unknown>) => {
          const record: { id?: string; patch: Record<string, unknown> } = { patch }
          updates.push(record)
          const chain: Record<string, unknown> = {}
          chain.eq = (column: string, value: string) => { if (column === 'id') record.id = value; return chain }
          chain.is = () => chain
          chain.select = () => chain
          chain.maybeSingle = () => Promise.resolve({ data: { id: record.id }, error: null })
          return chain
        },
      }),
    }

    const result = await settleIndeterminateSubmits(client as never, NOW)

    expect(sawFreshRead).toBe(true)
    expect(result).toMatchObject({ refunded: 1, adopted: 0 })
    expect(updates.map(update => update.id)).toEqual(['new'])
    expect(refundSpy).toHaveBeenCalledTimes(1)
  })

  it('waits instead of refunding before 10 minutes, or when the task list is incomplete or unreachable', async () => {
    listSpy.mockResolvedValueOnce({ complete: true, tasks: [] })
    await settleIndeterminateSubmits(mockClient({ rows: [flagged('young', 4)] }).client, NOW)

    listSpy.mockResolvedValueOnce({ complete: false, tasks: [] })
    await settleIndeterminateSubmits(mockClient({ rows: [flagged('truncated', 15)] }).client, NOW)

    listSpy.mockRejectedValueOnce(new Error('Seedance task list failed: 503'))
    await settleIndeterminateSubmits(mockClient({ rows: [flagged('unreachable', 15)] }).client, NOW)

    expect(refundSpy).not.toHaveBeenCalled()
    expect(alertSpy).not.toHaveBeenCalled()
  })

  it('never guesses when more tasks than rows match: waits, then alerts at 30 minutes', async () => {
    listSpy.mockResolvedValue({ complete: true, tasks: [task('cgt-a', 31), task('cgt-b', 31)] })
    const { client, updates } = mockClient({ rows: [flagged('row-1', ALERT_AFTER_MS / 60_000 + 1)] })

    const result = await settleIndeterminateSubmits(client, NOW)

    expect(result).toMatchObject({ adopted: 0, refunded: 0, alerted: 1 })
    expect(refundSpy).not.toHaveBeenCalled()
    expect(alertSpy).toHaveBeenCalledTimes(1)
    expect(alertSpy.mock.calls[0][1]).toMatchObject({
      kind: 'video_submit_indeterminate',
      dedupeKey: 'byteplus:2026-10-16T12',
      context: { provider: 'byteplus', 'row:row-1': { publisherId: PUBLISHER, creditCost: 120 } },
    })
    // alertedAt stamped so the row is reported once
    expect(updates.at(-1)?.patch.options).toMatchObject({ submitIndeterminate: { alertedAt: new Date(NOW).toISOString() } })
  })

  it('pairs several unanswered submits from one user with their tasks in time order', async () => {
    listSpy.mockResolvedValue({ complete: true, tasks: [task('cgt-second', 2), task('cgt-first', 6)] })
    const { client, updates } = mockClient({ rows: [flagged('row-first', 5), flagged('row-second', 1)] })

    const result = await settleIndeterminateSubmits(client, NOW)

    expect(result.adopted).toBe(2)
    expect(updates.map(u => [u.id, u.patch.external_task_id])).toEqual([['row-first', 'cgt-first'], ['row-second', 'cgt-second']])
  })

  it('alerts a Gemini row at once, groups alerts per provider, and never refunds it', async () => {
    const { client } = mockClient({ rows: [flagged('gem-1', 1, 'google'), flagged('gem-2', 2, 'google')] })

    const result = await settleIndeterminateSubmits(client, NOW)

    expect(listSpy).not.toHaveBeenCalled()
    expect(result.alerted).toBe(2)
    expect(alertSpy).toHaveBeenCalledTimes(1)
    expect(Object.keys(alertSpy.mock.calls[0][1].context)).toEqual(['provider', 'row:gem-1', 'row:gem-2'])
    expect(refundSpy).not.toHaveBeenCalled()
  })

  it('does not alert the same row twice', async () => {
    const row = flagged('gem-1', 40, 'google')
    ;(row.options.submitIndeterminate as Record<string, unknown>).alertedAt = '2026-10-16T11:30:00.000Z'
    const { client } = mockClient({ rows: [row] })

    expect((await settleIndeterminateSubmits(client, NOW)).alerted).toBe(0)
    expect(alertSpy).not.toHaveBeenCalled()
  })

  it('treats an older FAL flag as undecided and alerts at 30 minutes without refunding', async () => {
    const at = new Date(NOW - 45 * 60_000).toISOString()
    const { client } = mockClient({
      rows: [{
        id: 'fal-1', publisher_id: PUBLISHER, model: 'kling-v3', provider: 'fal', credit_cost: 80, client_workspace_id: null,
        account_index: null, processing_started_at: at, created_at: at, options: { falSubmissionIndeterminate: true },
      }],
    })

    const result = await settleIndeterminateSubmits(client, NOW)

    expect(result.alerted).toBe(1)
    expect(alertSpy.mock.calls[0][1].dedupeKey).toBe('fal:2026-10-16T12')
    expect(refundSpy).not.toHaveBeenCalled()
  })
})

describe('adoptCallbackTask', () => {
  function rowClient(row: Record<string, unknown> | null) {
    const updates: Array<Record<string, unknown>> = []
    const client = {
      from: () => ({
        select: () => {
          const read = { eq: () => read, maybeSingle: async () => ({ data: row, error: null }) }
          return read
        },
        update: (patch: Record<string, unknown>) => {
          updates.push(patch)
          const chain: Record<string, unknown> = {}
          chain.eq = () => chain
          chain.is = () => chain
          chain.select = () => chain
          chain.maybeSingle = async () => ({ data: { id: 'row-1' }, error: null })
          return chain
        },
      }),
    }
    return { client: client as never, updates }
  }
  const flaggedRow = () => ({ ...flagged('row-1', 2), status: 'processing', external_task_id: null })

  it('claims the task a callback names for a flagged row of the same model and user', async () => {
    const { client, updates } = rowClient(flaggedRow())
    expect(await adoptCallbackTask(client, 'row-1', { id: 'cgt-1', model: MODEL_ID, safetyIdentifier: IDENTIFIER })).toBe(true)
    expect(updates[0]).toMatchObject({ external_task_id: 'cgt-1', account_index: 1, options: { ratio: '16:9' } })
    expect(updates[0].options).not.toHaveProperty('submitIndeterminate')
  })

  it('ignores a callback for another user or model, an unflagged row, or a row that already has a task', async () => {
    expect(await adoptCallbackTask(rowClient(flaggedRow()).client, 'row-1', { id: 'cgt-1', safetyIdentifier: 'someoneelse' })).toBe(false)
    expect(await adoptCallbackTask(rowClient(flaggedRow()).client, 'row-1', { id: 'cgt-1', model: 'other-model' })).toBe(false)
    expect(await adoptCallbackTask(rowClient({ ...flaggedRow(), options: {} }).client, 'row-1', { id: 'cgt-1' })).toBe(false)
    expect(await adoptCallbackTask(rowClient({ ...flaggedRow(), external_task_id: 'cgt-0' }).client, 'row-1', { id: 'cgt-1' })).toBe(false)
    expect(await adoptCallbackTask(rowClient({ ...flaggedRow(), status: 'cancelled' }).client, 'row-1', { id: 'cgt-1' })).toBe(false)
    expect(await adoptCallbackTask(rowClient(null).client, 'row-1', { id: 'cgt-1' })).toBe(false)
  })

  it('never claims a FAL or Higgsfield row from a BytePlus callback', async () => {
    expect(await adoptCallbackTask(rowClient({ ...flagged('row-1', 2, 'fal'), status: 'processing', external_task_id: null }).client, 'row-1', { id: 'cgt-1' })).toBe(false)
  })
})

describe('adoptProviderCallback (ENG-1386)', () => {
  function rowClient(row: Record<string, unknown> | null) {
    const updates: Array<Record<string, unknown>> = []
    const client = {
      from: () => ({
        select: () => {
          const read = { eq: () => read, maybeSingle: async () => ({ data: row, error: null }) }
          return read
        },
        update: (patch: Record<string, unknown>) => {
          updates.push(patch)
          const chain: Record<string, unknown> = {}
          chain.eq = () => chain
          chain.is = () => chain
          chain.select = () => chain
          chain.maybeSingle = async () => ({ data: { id: 'row-1' }, error: null })
          return chain
        },
      }),
    }
    return { client: client as never, updates }
  }
  const flaggedRow = (provider: string) => ({ ...flagged('row-1', 2, provider), status: 'processing', external_task_id: null })

  it.each(['fal', 'higgsfield'] as const)('claims the request for a %s row flagged for that provider', async (provider) => {
    const { client, updates } = rowClient(flaggedRow(provider))
    expect(await adoptProviderCallback(client, 'row-1', provider, 'req-1')).toBe(true)
    expect(updates[0]).toMatchObject({ external_task_id: 'req-1', options: { ratio: '16:9' } })
    expect(updates[0].options).not.toHaveProperty('submitIndeterminate')
    expect(updates[0]).not.toHaveProperty('account_index')
  })

  it('claims a row whose 30-minute alert already went out', async () => {
    const row = flaggedRow('fal')
    ;(row.options.submitIndeterminate as Record<string, unknown>).alertedAt = new Date(NOW).toISOString()
    expect(await adoptProviderCallback(rowClient(row).client, 'row-1', 'fal', 'req-1')).toBe(true)
  })

  it('ignores another provider, an unflagged row, a row with a task, a settled row, or no row', async () => {
    expect(await adoptProviderCallback(rowClient(flaggedRow('byteplus')).client, 'row-1', 'fal', 'req-1')).toBe(false)
    expect(await adoptProviderCallback(rowClient({ ...flaggedRow('fal'), provider: 'higgsfield' }).client, 'row-1', 'fal', 'req-1')).toBe(false)
    expect(await adoptProviderCallback(rowClient({ ...flaggedRow('fal'), options: {} }).client, 'row-1', 'fal', 'req-1')).toBe(false)
    expect(await adoptProviderCallback(rowClient({ ...flaggedRow('fal'), external_task_id: 'req-0' }).client, 'row-1', 'fal', 'req-1')).toBe(false)
    expect(await adoptProviderCallback(rowClient({ ...flaggedRow('fal'), status: 'failed' }).client, 'row-1', 'fal', 'req-1')).toBe(false)
    expect(await adoptProviderCallback(rowClient(null).client, 'row-1', 'fal', 'req-1')).toBe(false)
  })
})
