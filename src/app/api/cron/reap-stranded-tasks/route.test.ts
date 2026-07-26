/**
 * ENG-179 KTD4 — the reaper has to learn the graphics queue, and the two directions are not
 * symmetric.
 *
 * `awaiting_image` must NEVER be swept: a queued graphic legitimately sits there for minutes waiting
 * for a cron tick, and reaping it kills work the operator is waiting for. `rendering` MUST be swept
 * on its own longer window, because a worker killed mid-render leaves exactly that state and nothing
 * else will ever move it.
 *
 * The first test is the expensive-direction one. It asserts on the QUERIES the reaper issues rather
 * than only on the resulting rows, because "we never asked about `awaiting_image`" is the property
 * that keeps holding when someone later adds a third sweep.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

interface Sweep {
  table: string
  filters: { op: string; column: string; value: unknown }[]
  update: Record<string, unknown> | null
}

let sweeps: Sweep[] = []
let staleGenerating: { id: string }[] = []
let staleRendering: Record<string, unknown>[] = []
let contentOutputCount = 0

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()
const claimedAt = (iso: string) => ({ graphics_queue: { attempts: 1, rendering_started_at: iso } })

function makeClient() {
  return {
    from(table: string) {
      const sweep: Sweep = { table, filters: [], update: null }
      sweeps.push(sweep)
      const builder: Record<string, unknown> = {}
      const chain = (op: string) => (column: string, value?: unknown) => {
        sweep.filters.push({ op, column, value })
        return builder
      }
      Object.assign(builder, {
        select: (_c?: string, opts?: { count?: string; head?: boolean }) => {
          if (opts?.count) {
            // The produced-content probe resolves straight to a count.
            return {
              eq: () => Promise.resolve({ count: contentOutputCount, error: null }),
            }
          }
          return builder
        },
        update: (payload: Record<string, unknown>) => {
          sweep.update = payload
          return builder
        },
        eq: chain('eq'),
        in: chain('in'),
        lt: chain('lt'),
        then: (onOk: (v: unknown) => unknown) => {
          const isRunSelect = sweep.table === 'runs' && sweep.update === null
          if (isRunSelect) {
            const statusFilter = sweep.filters.find((f) => f.column === 'status')
            const rows = statusFilter?.value === 'rendering' ? staleRendering : staleGenerating
            return Promise.resolve(onOk({ data: rows, error: null }))
          }
          return Promise.resolve(onOk({ data: [], error: null }))
        },
      })
      return builder
    },
  }
}

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: async () => makeClient() }))

import { GET } from './route'

const SECRET = 'cron-sekret'
function req(authHeader: string | null) {
  return { headers: { get: (h: string) => (h === 'authorization' ? authHeader : null) } } as never
}

beforeEach(() => {
  sweeps = []
  staleGenerating = []
  staleRendering = []
  contentOutputCount = 0
  process.env.CRON_SECRET = SECRET
})
afterEach(() => {
  delete process.env.CRON_SECRET
  delete process.env.STRANDED_GRAPHIC_MINUTES
})

describe('the reaper and the graphics queue (KTD4)', () => {
  it('NEVER sweeps awaiting_image — a queued graphic waiting for a tick is live work', async () => {
    await GET(req(`Bearer ${SECRET}`))
    const touchedAwaiting = sweeps.some((s) => s.filters.some((f) => f.value === 'awaiting_image'))
    expect(touchedAwaiting).toBe(false)
  })

  it('leaves a render that is merely SLOW alone', async () => {
    // Claimed two minutes ago — well inside a render's own 270s budget.
    staleRendering = [{ id: 'run-r', created_at: minutesAgo(2), metadata: claimedAt(minutesAgo(2)) }]
    const res = await GET(req(`Bearer ${SECRET}`))
    await expect(res.json()).resolves.toMatchObject({ reaped: { graphicsFailed: 0 } })
  })

  it('measures from the CLAIM, not from run creation — a RETRIED old graphic is not reaped mid-render', async () => {
    // The failure this guards: a graphic created hours ago, failed, then retried by the operator.
    // Its `created_at` is ancient the instant it starts rendering, so a created_at cutoff would kill
    // the fresh render on its very first tick — destroying work someone is waiting for.
    staleRendering = [{ id: 'run-retried', created_at: minutesAgo(600), metadata: claimedAt(minutesAgo(1)) }]

    const res = await GET(req(`Bearer ${SECRET}`))

    await expect(res.json()).resolves.toMatchObject({ reaped: { graphicsFailed: 0 } })
  })

  it('does not reap a render whose clock is unparseable — it leaves it for a human', async () => {
    staleRendering = [{ id: 'run-odd', created_at: 'not-a-date', metadata: { graphics_queue: { rendering_started_at: 'nonsense' } } }]
    const res = await GET(req(`Bearer ${SECRET}`))
    await expect(res.json()).resolves.toMatchObject({ reaped: { graphicsFailed: 0 } })
  })

  it('fails a stranded render rather than marking it completed — its content_output exists but has no picture', async () => {
    staleRendering = [{ id: 'run-r', created_at: minutesAgo(120), metadata: claimedAt(minutesAgo(90)) }]
    // A queued graphic ALWAYS has a content_output (the row lands before the image). The generic
    // `produced → completed` branch would therefore call it finished, which is a lie about a graphic
    // with no picture.
    contentOutputCount = 1

    const res = await GET(req(`Bearer ${SECRET}`))

    const failWrite = sweeps.find((s) => s.update?.status === 'failed' && String(s.update?.skip_reason ?? '').includes('Graphic render'))
    expect(failWrite).toBeTruthy()
    // CAS'd on `rendering`, so a worker that finishes in the same instant is never overwritten.
    expect(failWrite!.filters.some((f) => f.op === 'eq' && f.column === 'status' && f.value === 'rendering')).toBe(true)
    await expect(res.json()).resolves.toMatchObject({ reaped: { graphicsFailed: 1 } })
  })

  it('still sweeps ordinary stranded `generating` runs', async () => {
    staleGenerating = [{ id: 'run-g' }]
    contentOutputCount = 0
    const res = await GET(req(`Bearer ${SECRET}`))
    await expect(res.json()).resolves.toMatchObject({ reaped: { runsFailed: 1 } })
  })

  it('refuses when CRON_SECRET is unset', async () => {
    delete process.env.CRON_SECRET
    expect((await GET(req('Bearer undefined'))).status).toBe(401)
  })
})
