/**
 * The Studio drain (ENG-828, ENG-835).
 *
 * ENG-828: there is no daily spending ceiling, so a day's jobs may cost any amount; the per-person
 * rendering limit (kept at 4 by Andre, 2026-09-25) still makes extras wait.
 *
 * ENG-835: a paid submit whose outcome is unknown (timeout, 5xx, unreadable success) is never sent
 * again, and it stops the pass. Higgsfield takes no idempotency key and its docs say not to repeat
 * a generation POST after an ambiguous failure. Only a failure before any byte was sent goes back
 * in line. One drain runs at a time, renewing its lease per row and re-passing for late arrivals.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const higgsfield = vi.hoisted(() => ({
  estimateGeneration: vi.fn(),
  submitGeneration: vi.fn(),
}))

vi.mock('../higgsfield-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../higgsfield-client')>()),
  estimateGeneration: higgsfield.estimateGeneration,
  submitGeneration: higgsfield.submitGeneration,
}))
vi.mock('@/lib/net/public-base-url', () => ({ callbackUrl: (path: string) => `https://stg.a47media.com${path}` }))

import { HiggsfieldError } from '../higgsfield-client'
import { drainQueue } from '../queue'

type Row = Record<string, unknown> & { id: string; status: string }

const EARLIER = new Date(Date.now() - 60_000).toISOString()

function job(id: string, createdBy: string, usd: number): Row {
  return {
    id,
    created_by: createdBy,
    status: 'waiting',
    model_id: 'kling-3.0',
    endpoint: 'kling-3.0',
    kind: 'video',
    prompt: 'A slow dolly past a night market after rain',
    options: { aspect_ratio: '16:9', duration: 15, sound: 'on', pro: true },
    inputs: [],
    cost_estimate_usd: usd,
    webhook_secret: 'secret',
    higgsfield_request_id: null,
    created_at: EARLIER,
  }
}

interface FakeOptions {
  /** Answers to studio_try_drain_lease, in order; the last one repeats. */
  lease?: { data: boolean | null; error: { message: string } | null }[]
  /** Fail this many writes that carry a request id. */
  failRequestIdWrites?: number
  /** Fail these reads of the slot counts (1 = the pass's first). */
  failSlotReads?: number[]
}

/** An in-memory Supabase client: filters are honoured, awaiting any chain resolves it. */
function service(rows: Row[], opts: FakeOptions = {}) {
  const rpcCalls: string[] = []
  // The column outlives the cap (prod code reads it until promotion), so the row still says $50.
  const settings: Record<string, unknown> = {
    per_person_max_active: 4,
    max_concurrent: 20,
    daily_cap_usd: 50,
    higgsfield_balance_usd: null,
    higgsfield_balance_confirmed_at: null,
    submit_paused_until: null,
    updated_at: '',
  }
  const leaseAnswers = [...(opts.lease ?? [{ data: true, error: null }])]
  let requestIdWriteFailures = opts.failRequestIdWrites ?? 0
  let slotReads = 0
  function builder(table: string) {
    const filters: ((r: Row) => boolean)[] = []
    let patch: Record<string, unknown> | null = null
    let slotRead = false
    const resolve = () => {
      if (table === 'studio_settings') {
        if (patch) Object.assign(settings, patch)
        return { data: settings, error: null }
      }
      if (slotRead && !patch) {
        slotReads += 1
        if (opts.failSlotReads?.includes(slotReads)) return { data: null, error: { message: 'pooler timeout' } }
      }
      const hit = rows.filter((r) => filters.every((f) => f(r)))
      if (patch) {
        if ('higgsfield_request_id' in patch && requestIdWriteFailures > 0) {
          requestIdWriteFailures -= 1
          return { data: null, error: { message: 'connection reset' } }
        }
        for (const r of hit) Object.assign(r, patch)
        return { data: hit[0] ? { id: hit[0].id } : null, error: null }
      }
      return { data: hit, error: null }
    }
    const chain: Record<string, unknown> = {
      select: () => chain,
      order: () => chain,
      limit: () => chain,
      update: (p: Record<string, unknown>) => {
        patch = p
        return chain
      },
      eq: (column: string, value: unknown) => {
        filters.push((r) => r[column] === value)
        return chain
      },
      in: (column: string, values: unknown[]) => {
        if (column === 'status' && values.includes('waiting') && values.includes('saving')) slotRead = true
        filters.push((r) => values.includes(r[column]))
        return chain
      },
      gte: (column: string, value: string) => {
        filters.push((r) => typeof r[column] === 'string' && (r[column] as string) >= value)
        return chain
      },
      maybeSingle: async () => {
        const out = resolve()
        return { data: Array.isArray(out.data) ? out.data[0] ?? null : out.data, error: out.error }
      },
      then: (onFulfilled: (value: unknown) => unknown) => Promise.resolve(resolve()).then(onFulfilled),
    }
    return chain
  }
  const rpc = async (name: string) => {
    rpcCalls.push(name)
    if (name === 'studio_try_drain_lease') return leaseAnswers.length > 1 ? leaseAnswers.shift()! : leaseAnswers[0]
    return { data: null, error: null }
  }
  return { client: { from: builder, rpc } as never, rpcCalls, settings }
}

const EMPTY = { submitted: 0, failed: 0, heldForSlots: 0, unconfirmed: 0, skipped: false }

describe('drainQueue', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    higgsfield.estimateGeneration.mockReset().mockResolvedValue({ usd: 30, credits: null, description: null })
    let n = 0
    higgsfield.submitGeneration.mockReset().mockImplementation(async () => {
      n += 1
      return { requestId: `req-${n}`, statusUrl: `https://api.higgsfield.ai/requests/req-${n}/status`, cancelUrl: `https://api.higgsfield.ai/requests/req-${n}/cancel` }
    })
  })

  it('sends every waiting job even when the day adds up to far more than the old $50 cap', async () => {
    const rows = [job('a', 'andre', 30), job('b', 'ken', 30), job('c', 'haris', 30)]
    const { client } = service(rows)

    const result = await drainQueue(client)

    expect(result).toEqual({ ...EMPTY, submitted: 3 })
    expect(higgsfield.submitGeneration).toHaveBeenCalledTimes(3)
    expect(rows.map((r) => [r.status, r.higgsfield_request_id])).toEqual([
      ['rendering', 'req-1'],
      ['rendering', 'req-2'],
      ['rendering', 'req-3'],
    ])
  })

  it('still holds a fifth job from the same person until one of their four finishes', async () => {
    const rows = ['a', 'b', 'c', 'd', 'e'].map((id) => job(id, 'andre', 30))
    const { client } = service(rows)

    const result = await drainQueue(client)

    expect(result).toEqual({ ...EMPTY, submitted: 4, heldForSlots: 1 })
    expect(rows.map((r) => r.status)).toEqual(['rendering', 'rendering', 'rendering', 'rendering', 'waiting'])
  })

  it.each([
    ['a timeout', new HiggsfieldError('Higgsfield did not answer in time.', 0, 'network')],
    ['a 502', new HiggsfieldError('Bad gateway', 502, 'server')],
    ['an unreadable success', new HiggsfieldError('Higgsfield accepted the request but its reply had no request id.', 200, 'unreadable')],
    ['a 408 from a gateway', new HiggsfieldError('Request Timeout', 408, 'server')],
  ])('never re-sends a paid submit that ended in %s, and holds the line for a while', async (_label, failure) => {
    higgsfield.submitGeneration.mockRejectedValueOnce(failure)
    const rows = [job('a', 'andre', 2.31), job('b', 'ken', 2.31)]
    const { client, settings } = service(rows)

    expect(await drainQueue(client)).toEqual({ ...EMPTY, unconfirmed: 1 })
    // It holds its slot, keeps its price on the running balance, and waits for the webhook.
    expect(rows[0]).toMatchObject({ status: 'rendering', higgsfield_request_id: null, cost_estimate_usd: 30 })
    // A Higgsfield that is not answering must not swallow the rest of the line, in this drain...
    expect(rows[1].status).toBe('waiting')
    // ...or in the next one: every drain holds the line for a few minutes.
    expect(Date.parse(settings.submit_paused_until as string)).toBeGreaterThan(Date.now())
    expect(await drainQueue(client)).toEqual({ ...EMPTY, heldForSlots: 1 })
    expect(higgsfield.submitGeneration).toHaveBeenCalledTimes(1)

    settings.submit_paused_until = new Date(Date.now() - 1000).toISOString()
    expect(await drainQueue(client)).toEqual({ ...EMPTY, submitted: 1 })
    expect(higgsfield.submitGeneration).toHaveBeenCalledTimes(2)
    expect(rows[0].higgsfield_request_id).toBeNull()
  })

  it('fails a submit Higgsfield refused with an unlisted 4xx instead of calling it unconfirmed', async () => {
    higgsfield.submitGeneration.mockRejectedValueOnce(new HiggsfieldError('Conflict', 409, 'server'))
    const rows = [job('a', 'andre', 2.31)]
    const { client } = service(rows)

    expect(await drainQueue(client)).toEqual({ ...EMPTY, failed: 1 })
    expect(rows[0].status).toBe('failed')
  })

  it('fails a job at $0 when Higgsfield says the model is switched off (503), without holding the line (ENG-836)', async () => {
    higgsfield.submitGeneration.mockRejectedValueOnce(new HiggsfieldError('Model is disabled', 503, 'unavailable'))
    const rows = [job('a', 'andre', 2.31), job('b', 'ken', 2.31)]
    const { client, settings } = service(rows)

    expect(await drainQueue(client)).toEqual({ ...EMPTY, submitted: 1, failed: 1 })
    expect(rows[0]).toMatchObject({ status: 'failed', cost_estimate_usd: 0 })
    expect(rows[0].error_message).toMatch(/switched off or not ready.*nothing was charged/i)
    expect(rows[1].status).toBe('rendering')
    expect(settings.submit_paused_until).toBeNull()
  })

  it('counts slots again after each renewal, so another drain’s admissions are respected (ENG-836)', async () => {
    const rows = [job('a', 'andre', 30), job('b', 'andre', 30)]
    higgsfield.submitGeneration.mockImplementationOnce(async () => {
      // While this row was being sent, another drain admitted three more of Andre's jobs.
      rows.push(...['x', 'y', 'z'].map((id) => ({ ...job(id, 'andre', 30), status: 'rendering' })))
      return { requestId: 'req-a', statusUrl: '', cancelUrl: '' }
    })
    const { client } = service(rows)

    expect(await drainQueue(client)).toEqual({ ...EMPTY, submitted: 1, heldForSlots: 1 })
    expect(rows[1].status).toBe('waiting')
  })

  it('holds the line when the slot counts cannot be read, rather than admit on a guess (ENG-836)', async () => {
    // Read 1 opens the pass; read 2 is the re-count before the first job.
    const rows = [job('a', 'andre', 30), job('b', 'ken', 30)]
    const { client } = service(rows, { failSlotReads: [2] })

    expect(await drainQueue(client)).toEqual({ ...EMPTY, heldForSlots: 1 })
    expect(rows.map((r) => r.status)).toEqual(['waiting', 'waiting'])
    expect(higgsfield.submitGeneration).not.toHaveBeenCalled()
  })

  it('gives a job a fast callback already finished its real price, even when the submit timed out', async () => {
    const rows = [job('a', 'andre', 2.31)]
    higgsfield.submitGeneration.mockImplementationOnce(async () => {
      rows[0].status = 'ready'
      throw new HiggsfieldError('Higgsfield did not answer in time.', 0, 'network')
    })
    const { client } = service(rows)

    await drainQueue(client)

    expect(rows[0]).toMatchObject({ status: 'ready', cost_estimate_usd: 30 })
  })

  it.each([
    ['answered', async () => ({ requestId: 'req-a', statusUrl: '', cancelUrl: '' })],
    ['timed out', async () => { throw new HiggsfieldError('Higgsfield did not answer in time.', 0, 'network') }],
  ])('never puts a price back on a job a fast callback already refused, when the submit %s (ENG-836)', async (_label, answer) => {
    const rows = [job('a', 'andre', 2.31)]
    higgsfield.submitGeneration.mockImplementationOnce(async () => {
      Object.assign(rows[0], { status: 'failed', cost_estimate_usd: 0 })
      return answer()
    })
    const { client } = service(rows)

    await drainQueue(client)

    expect(rows[0]).toMatchObject({ status: 'failed', cost_estimate_usd: 0 })
  })

  it('puts a job back in line when Higgsfield could not be reached at all, and sends it next pass', async () => {
    higgsfield.submitGeneration.mockRejectedValueOnce(new HiggsfieldError('Could not reach Higgsfield (ENOTFOUND).', 0, 'unreachable'))
    const rows = [job('a', 'andre', 2.31)]
    const { client } = service(rows)

    expect(await drainQueue(client)).toEqual({ ...EMPTY, heldForSlots: 1 })
    expect(rows[0].status).toBe('waiting')

    expect(await drainQueue(client)).toEqual({ ...EMPTY, submitted: 1 })
    expect(higgsfield.submitGeneration).toHaveBeenCalledTimes(2)
  })

  /** The request-id write waits between attempts; run those waits on a fake clock. */
  async function drainWithFakeClock(client: never) {
    vi.useFakeTimers()
    try {
      const pending = drainQueue(client)
      await vi.runAllTimersAsync()
      return await pending
    } finally {
      vi.useRealTimers()
    }
  }

  it('retries saving the request id with short waits, so the poll can find the running job', async () => {
    const rows = [job('a', 'andre', 2.31)]
    const { client } = service(rows, { failRequestIdWrites: 2 })

    expect(await drainWithFakeClock(client)).toEqual({ ...EMPTY, submitted: 1 })
    expect(rows[0]).toMatchObject({ status: 'rendering', higgsfield_request_id: 'req-1' })
  })

  it('leaves the job rendering for the webhook when the request id cannot be saved at all', async () => {
    const rows = [job('a', 'andre', 2.31)]
    const { client } = service(rows, { failRequestIdWrites: 3 })

    expect(await drainWithFakeClock(client)).toEqual({ ...EMPTY, submitted: 1 })
    expect(rows[0]).toMatchObject({ status: 'rendering', higgsfield_request_id: null })
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('request id not saved'), expect.objectContaining({ requestId: 'req-1' }))
  })

  it('says the account is out of credit, charges nothing, and stops the pass', async () => {
    higgsfield.submitGeneration.mockRejectedValueOnce(new HiggsfieldError('Insufficient credits', 403, 'credits'))
    const rows = [job('a', 'andre', 2.31), job('b', 'ken', 2.31)]
    const { client } = service(rows)

    expect(await drainQueue(client)).toEqual({ ...EMPTY, failed: 1 })
    expect(rows[0]).toMatchObject({ status: 'failed', cost_estimate_usd: 0 })
    expect(rows[0].error_message).toMatch(/out of credit/)
    expect(rows[1].status).toBe('waiting')
  })

  it('does nothing while another drain holds the lease, and renews then releases its own', async () => {
    const rows = [job('a', 'andre', 2.31)]
    const busy = service(rows, { lease: [{ data: false, error: null }] })
    expect(await drainQueue(busy.client)).toEqual({ ...EMPTY, skipped: true })
    expect(higgsfield.submitGeneration).not.toHaveBeenCalled()
    expect(busy.rpcCalls).toEqual(['studio_try_drain_lease'])

    const free = service(rows)
    expect(await drainQueue(free.client)).toEqual({ ...EMPTY, submitted: 1 })
    expect(free.rpcCalls).toEqual(['studio_try_drain_lease', 'studio_try_drain_lease', 'studio_release_drain_lease'])
  })

  it('stops admitting once another drain has taken over a lapsed lease', async () => {
    const rows = [job('a', 'andre', 2.31), job('b', 'ken', 2.31)]
    const { client } = service(rows, {
      lease: [
        { data: true, error: null },
        { data: true, error: null },
        { data: false, error: null },
      ],
    })

    expect(await drainQueue(client)).toEqual({ ...EMPTY, submitted: 1 })
    expect(rows.map((r) => r.status)).toEqual(['rendering', 'waiting'])
  })

  it('runs another pass for a job queued while its own drain was skipped', async () => {
    const rows = [job('a', 'andre', 2.31)]
    higgsfield.submitGeneration.mockImplementationOnce(async () => {
      rows.push({ ...job('late', 'ken', 2.31), created_at: new Date(Date.now() + 1000).toISOString() })
      return { requestId: 'req-a', statusUrl: 's', cancelUrl: 'c' }
    })
    const { client } = service(rows)

    expect(await drainQueue(client)).toEqual({ ...EMPTY, submitted: 2 })
    expect(rows.map((r) => r.status)).toEqual(['rendering', 'rendering'])
  })

  it('claims nothing once its claim budget is spent, so its route can finish what it started', async () => {
    const rows = [job('a', 'andre', 2.31)]
    const { client } = service(rows)

    expect(await drainQueue(client, { claimBudgetMs: -1 })).toEqual(EMPTY)
    expect(rows[0].status).toBe('waiting')
    expect(higgsfield.submitGeneration).not.toHaveBeenCalled()
  })

  it('drains anyway when the lease itself cannot be taken, rather than stall Studio', async () => {
    const rows = [job('a', 'andre', 2.31)]
    const { client, rpcCalls } = service(rows, { lease: [{ data: null, error: { message: 'function does not exist' } }] })

    expect(await drainQueue(client)).toEqual({ ...EMPTY, submitted: 1 })
    expect(rpcCalls).toEqual(['studio_try_drain_lease'])
  })
})
