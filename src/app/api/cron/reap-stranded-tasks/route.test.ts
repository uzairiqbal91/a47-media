/**
 * ENG-179 KTD4 / ENG-184 — the reaper has to learn the graphics queue, and the two directions are not
 * symmetric.
 *
 * `awaiting_image` is swept on its OWN longer window: a disabled graphics cron strands rows here
 * forever and blocks automation. `rendering` MUST be swept on its own window too, because a worker
 * killed mid-render leaves exactly that state and nothing else will ever move it.
 *
 * The expensive-direction tests assert on the QUERIES the reaper issues and on which clock each
 * sweep measures, because "we measured `created_at`" is the property that keeps holding when
 * someone later adds a third sweep.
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
let staleAwaiting: Record<string, unknown>[] = []
let contentOutputCount = 0
/**
 * The `content_outputs` row the graphics path reads back, keyed by run id.
 *
 * The reaper no longer writes the terminal state itself — it calls the graphics-queue module's
 * `resolveStrandedGraphicRun`, which asks whether the PICTURE landed before deciding between
 * `completed` and `failed`, and then patches the card. Both of those are `content_outputs` reads,
 * so the double has to model the table rather than only counting it.
 */
let graphicOutputs: Record<string, Record<string, unknown>> = {}
/** Rows written to `content_outputs`, so a test can assert the card was moved off `rendering`. */
let outputWrites: Record<string, unknown>[] = []
let conversationRows: Record<string, unknown>[] = []

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()
const claimedAt = (iso: string) => ({ graphics_queue: { attempts: 1, rendering_started_at: iso } })
const queuedAt = (iso: string, attempts = 0) => ({ graphics_queue: { attempts, queued_at: iso } })
/** A run whose budget this kill exhausts — the reaper requeues while attempts remain, so a test
 *  about the TERMINAL path has to start from a spent budget. */
const lastAttemptAt = (iso: string) => ({ graphics_queue: { attempts: 2, rendering_started_at: iso } })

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
      /** The row this chain resolves to, for the single-row reads the graphics path makes. */
      const singleRow = (): Record<string, unknown> | null => {
        const runIdFilter = sweep.filters.find((f) => f.column === 'run_id')
        if (sweep.table === 'content_outputs') {
          if (sweep.update) {
            outputWrites.push({
              run_id: runIdFilter?.value,
              id: sweep.filters.find((f) => f.column === 'id')?.value,
              ...sweep.update,
            })
            return { id: 'output-1' }
          }
          return graphicOutputs[String(runIdFilter?.value)] ?? null
        }
        if (sweep.table === 'agent_conversations') return conversationRows[0] ?? null
        if (sweep.table === 'runs' && sweep.update) {
          // A terminal CAS. It "matches" when the row is one the sweep actually found, which is the
          // only case these tests set up — returning a row is what tells the caller the write landed.
          const idFilter = sweep.filters.find((f) => f.column === 'id')
          return { id: idFilter?.value }
        }
        return null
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
        insert: (payload: Record<string, unknown>) => {
          sweep.update = payload
          return builder
        },
        eq: chain('eq'),
        in: chain('in'),
        lt: chain('lt'),
        maybeSingle: () => Promise.resolve({ data: singleRow(), error: null }),
        single: () => Promise.resolve({ data: singleRow(), error: null }),
        then: (onOk: (v: unknown) => unknown) => {
          const isRunSelect = sweep.table === 'runs' && sweep.update === null
          if (isRunSelect) {
            const statusFilter = sweep.filters.find((f) => f.column === 'status')
            const rows =
              statusFilter?.value === 'rendering'
                ? staleRendering
                : statusFilter?.value === 'awaiting_image'
                  ? staleAwaiting
                  : staleGenerating
            return Promise.resolve(onOk({ data: rows, error: null }))
          }
          if (sweep.table === 'content_outputs' && sweep.update) {
            const runIdFilter = sweep.filters.find((f) => f.column === 'run_id')
            outputWrites.push({
              run_id: runIdFilter?.value,
              id: sweep.filters.find((f) => f.column === 'id')?.value,
              ...sweep.update,
            })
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
  staleAwaiting = []
  contentOutputCount = 0
  graphicOutputs = {}
  outputWrites = []
  conversationRows = []
  process.env.CRON_SECRET = SECRET
})
afterEach(() => {
  delete process.env.CRON_SECRET
  delete process.env.STRANDED_GRAPHIC_MINUTES
  delete process.env.STRANDED_GRAPHIC_QUEUE_MINUTES
})

describe('the reaper and the graphics queue (KTD4 / ENG-184)', () => {
  it('queries awaiting_image separately from rendering — each status gets its own sweep', async () => {
    await GET(req(`Bearer ${SECRET}`))
    const awaitingQuery = sweeps.find(
      (s) => s.table === 'runs' && s.filters.some((f) => f.column === 'status' && f.value === 'awaiting_image'),
    )
    const renderingQuery = sweeps.find(
      (s) => s.table === 'runs' && s.filters.some((f) => f.column === 'status' && f.value === 'rendering'),
    )
    expect(awaitingQuery).toBeTruthy()
    expect(renderingQuery).toBeTruthy()
  })

  it('leaves a queued graphic that is merely WAITING alone', async () => {
    staleAwaiting = [{ id: 'run-q', created_at: minutesAgo(600), metadata: queuedAt(minutesAgo(5)) }]
    const res = await GET(req(`Bearer ${SECRET}`))
    await expect(res.json()).resolves.toMatchObject({ reaped: { queuedGraphicsFailed: 0 } })
  })

  it('measures awaiting_image from QUEUED_AT, not from run creation — a retried old graphic is not reaped while waiting', async () => {
    staleAwaiting = [{ id: 'run-retried', created_at: minutesAgo(600), metadata: queuedAt(minutesAgo(2)) }]
    const res = await GET(req(`Bearer ${SECRET}`))
    await expect(res.json()).resolves.toMatchObject({ reaped: { queuedGraphicsFailed: 0 } })
  })

  it('fails a stranded queued graphic with a retryable terminal state', async () => {
    process.env.STRANDED_GRAPHIC_QUEUE_MINUTES = '1'
    staleAwaiting = [{ id: 'run-q', created_at: minutesAgo(5), metadata: queuedAt(minutesAgo(90)) }]
    contentOutputCount = 1
    graphicOutputs['run-q'] = { id: 'output-1', infographic_image: { status: 'pending' } }

    const res = await GET(req(`Bearer ${SECRET}`))

    const failWrite = sweeps.find(
      (s) => s.update?.status === 'failed' && String(s.update?.skip_reason ?? '').includes('queue never picked'),
    )
    expect(failWrite).toBeTruthy()
    expect(failWrite!.filters.some((f) => f.op === 'eq' && f.column === 'status' && f.value === 'awaiting_image')).toBe(
      true,
    )
    await expect(res.json()).resolves.toMatchObject({ reaped: { queuedGraphicsFailed: 1 } })
  })

  it('moves a stranded queued graphic CARD to failed too, so Retry is available', async () => {
    process.env.STRANDED_GRAPHIC_QUEUE_MINUTES = '1'
    staleAwaiting = [{ id: 'run-q', created_at: minutesAgo(5), metadata: queuedAt(minutesAgo(90)) }]
    contentOutputCount = 1
    graphicOutputs['run-q'] = { id: 'output-1', infographic_image: { status: 'pending' } }

    await GET(req(`Bearer ${SECRET}`))

    const cardWrite = outputWrites.find(
      (w) => (w.infographic_image as { status?: string } | undefined)?.status === 'failed',
    )
    expect(cardWrite).toBeTruthy()
  })

  it('completes — never fails — a stranded queued graphic whose image already landed', async () => {
    process.env.STRANDED_GRAPHIC_QUEUE_MINUTES = '1'
    staleAwaiting = [{ id: 'run-q', created_at: minutesAgo(5), metadata: queuedAt(minutesAgo(90)) }]
    contentOutputCount = 1
    graphicOutputs['run-q'] = {
      id: 'output-1',
      infographic_image: { status: 'pending', image_url: 'https://cdn.example/run-q/v1.png' },
    }

    const res = await GET(req(`Bearer ${SECRET}`))

    await expect(res.json()).resolves.toMatchObject({ reaped: { queuedGraphicsFailed: 0, queuedGraphicsCompleted: 1 } })
    const failWrite = sweeps.find(
      (s) => s.update?.status === 'failed' && String(s.update?.skip_reason ?? '').includes('queue never picked'),
    )
    expect(failWrite).toBeFalsy()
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
    staleRendering = [{ id: 'run-r', created_at: minutesAgo(120), metadata: lastAttemptAt(minutesAgo(90)) }]
    // A queued graphic ALWAYS has a content_output (the row lands before the image). The generic
    // `produced → completed` branch would therefore call it finished, which is a lie about a graphic
    // with no picture.
    contentOutputCount = 1
    graphicOutputs['run-r'] = { id: 'output-1', infographic_image: { status: 'rendering' } }

    const res = await GET(req(`Bearer ${SECRET}`))

    const failWrite = sweeps.find((s) => s.update?.status === 'failed' && String(s.update?.skip_reason ?? '').includes('Graphic render'))
    expect(failWrite).toBeTruthy()
    // CAS'd on `rendering`, so a worker that finishes in the same instant is never overwritten.
    expect(failWrite!.filters.some((f) => f.op === 'eq' && f.column === 'status' && f.value === 'rendering')).toBe(true)
    await expect(res.json()).resolves.toMatchObject({ reaped: { graphicsFailed: 1 } })
  })

  /**
   * The reaped graphic has to become RETRYABLE, not merely non-`rendering`.
   *
   * Flipping `runs.status` alone left every operator-facing surface — the feed card, the detail
   * panel, and the Retry button this cron's own message tells them to press — reading
   * `infographic_image.status`, which stayed `rendering` forever. The result was a permanent spinner
   * on a run nothing would ever pick up again: the exact stranded-work class the graphics queue
   * exists to remove, reintroduced inside its own safety net.
   */
  it('moves the CARD to failed too, or the operator gets a permanent spinner with no Retry', async () => {
    staleRendering = [{ id: 'run-r', created_at: minutesAgo(120), metadata: lastAttemptAt(minutesAgo(90)) }]
    contentOutputCount = 1
    graphicOutputs['run-r'] = { id: 'output-1', infographic_image: { status: 'rendering' } }

    await GET(req(`Bearer ${SECRET}`))

    const cardWrite = outputWrites.find(
      (w) => (w.infographic_image as { status?: string } | undefined)?.status === 'failed',
    )
    expect(cardWrite).toBeTruthy()
  })

  /**
   * A killed function is the ONLY failure this sweep ever sees, and it is exactly what the attempt
   * budget's own doc says the budget is for. Spending all three on one unlucky tick made the
   * operator re-enqueue by hand for a fault the drain loop would simply have retried.
   */
  it('requeues a killed render that still has attempt budget, rather than declaring it dead', async () => {
    staleRendering = [
      { id: 'run-r', created_at: minutesAgo(120), metadata: claimedAt(minutesAgo(90)), conversation_id: null },
    ]
    contentOutputCount = 1
    graphicOutputs['run-r'] = { id: 'output-1', infographic_image: { status: 'rendering' } }

    const res = await GET(req(`Bearer ${SECRET}`))

    await expect(res.json()).resolves.toMatchObject({ reaped: { graphicsRequeued: 1, graphicsFailed: 0 } })
    // Back on the queue, not terminal — and the card follows, so it reads as queued rather than dead.
    const requeue = sweeps.find((s) => s.update?.status === 'awaiting_image')
    expect(requeue).toBeTruthy()
    expect(requeue!.filters.some((f) => f.op === 'eq' && f.column === 'status' && f.value === 'rendering')).toBe(true)
    expect(
      outputWrites.some((w) => (w.infographic_image as { status?: string } | undefined)?.status === 'pending'),
    ).toBe(true)
  })

  it('fails a killed render only once its budget is spent', async () => {
    staleRendering = [
      {
        id: 'run-r',
        created_at: minutesAgo(120),
        // Two attempts already spent; this kill is the third and last.
        metadata: { graphics_queue: { attempts: 2, rendering_started_at: minutesAgo(90) } },
        conversation_id: null,
      },
    ]
    contentOutputCount = 1
    graphicOutputs['run-r'] = { id: 'output-1', infographic_image: { status: 'rendering' } }

    const res = await GET(req(`Bearer ${SECRET}`))

    await expect(res.json()).resolves.toMatchObject({ reaped: { graphicsFailed: 1, graphicsRequeued: 0 } })
  })

  /**
   * The other direction, and the expensive one: the picture LANDED and only the completion write was
   * lost. Failing that run tells the operator to pay for a re-render of work already in their feed.
   */
  it('completes — never fails — a stranded render whose image already landed', async () => {
    staleRendering = [{ id: 'run-r', created_at: minutesAgo(120), metadata: claimedAt(minutesAgo(90)) }]
    contentOutputCount = 1
    graphicOutputs['run-r'] = {
      id: 'output-1',
      infographic_image: { status: 'rendering', image_url: 'https://cdn.example/run-r/v1.png' },
    }

    const res = await GET(req(`Bearer ${SECRET}`))

    await expect(res.json()).resolves.toMatchObject({ reaped: { graphicsFailed: 0, graphicsCompleted: 1 } })
    const failWrite = sweeps.find((s) => s.update?.status === 'failed' && String(s.update?.skip_reason ?? '').includes('Graphic render'))
    expect(failWrite).toBeFalsy()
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
