/**
 * ENG-835 — what happens to a paid job Studio cannot confirm.
 *
 * A job sent without an answer waits in `rendering` for the webhook, then is escalated to
 * `unconfirmed` with its price kept on the running balance. A stranded job is only called free
 * when Higgsfield agreed to cancel it. A callback is the proof a job ran, so it adopts the row back.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const higgsfield = vi.hoisted(() => ({
  getGenerationStatus: vi.fn(),
  cancelGeneration: vi.fn(),
}))

vi.mock('../higgsfield-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../higgsfield-client')>()),
  getGenerationStatus: higgsfield.getGenerationStatus,
  cancelGeneration: higgsfield.cancelGeneration,
}))

const storage = vi.hoisted(() => ({ saveRemoteOutput: vi.fn() }))
vi.mock('../storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../storage')>()),
  saveRemoteOutput: storage.saveRemoteOutput,
}))

import { adoptCallback, hasActiveWork, reconcileRendering } from '../queue'

type Row = Record<string, unknown> & { id: string; status: string }

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()

/** An in-memory table that honours the filters `reconcileRendering` and `transition` use. */
function service(rows: Row[], opts: { assetInsertError?: string; assetKinds?: Record<string, string> } = {}) {
  const assets: Record<string, unknown>[] = []
  function builder(table: string) {
    if (table === 'studio_assets') {
      return {
        // The kinds of a job's inputs (ENG-838).
        select: () => ({
          in: async (_column: string, ids: string[]) => ({
            data: ids.filter((id) => opts.assetKinds?.[id]).map((id) => ({ id, kind: opts.assetKinds?.[id] })),
            error: null,
          }),
        }),
        delete: () => ({ eq: async () => ({ error: null }) }),
        insert: async (row: Record<string, unknown>) => {
          if (opts.assetInsertError) return { error: { message: opts.assetInsertError } }
          assets.push(row)
          return { error: null }
        },
      }
    }
    const filters: ((r: Row) => boolean)[] = []
    let patch: Record<string, unknown> | null = null
    const matching = () => rows.filter((r) => filters.every((f) => f(r)))
    const resolve = () => {
      if (patch) {
        const hit = matching()
        for (const r of hit) Object.assign(r, patch)
        return { data: hit[0] ? { id: hit[0].id } : null, error: null }
      }
      return { data: matching(), error: null }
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
        filters.push((r) => values.includes(r[column]))
        return chain
      },
      is: (column: string) => {
        filters.push((r) => r[column] == null)
        return chain
      },
      not: (column: string) => {
        filters.push((r) => r[column] != null)
        return chain
      },
      lt: (column: string, value: string) => {
        filters.push((r) => typeof r[column] === 'string' && (r[column] as string) < value)
        return chain
      },
      gt: (column: string, value: string) => {
        filters.push((r) => typeof r[column] === 'string' && (r[column] as string) > value)
        return chain
      },
      delete: () => chain,
      maybeSingle: async () => {
        const out = resolve()
        return { data: Array.isArray(out.data) ? out.data[0] ?? null : out.data, error: null }
      },
      then: (onFulfilled: (value: unknown) => unknown) => Promise.resolve(resolve()).then(onFulfilled),
    }
    return chain
  }
  return { from: builder, assets } as never
}

function rendering(id: string, extra: Partial<Row> = {}): Row {
  return {
    id,
    created_by: 'andre',
    kind: 'video',
    status: 'rendering',
    higgsfield_request_id: null,
    submitted_at: minutesAgo(1),
    updated_at: minutesAgo(1),
    cost_estimate_usd: 2.31,
    error_message: null,
    ...extra,
  }
}

describe('reconcileRendering', () => {
  beforeEach(() => {
    storage.saveRemoteOutput.mockReset().mockResolvedValue({
      storagePath: 'generated/andre/x/0.mp4',
      thumbnailPath: null,
      mimeType: 'video/mp4',
      width: 1280,
      height: 720,
      durationSeconds: 5,
      bytes: 1000,
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    higgsfield.getGenerationStatus.mockReset().mockResolvedValue({ status: 'in_progress', outputUrls: [], error: null, raw: {} })
    higgsfield.cancelGeneration.mockReset()
  })

  it('escalates a job sent without an answer after 45 minutes, keeping its price on the balance', async () => {
    const rows = [rendering('old', { submitted_at: minutesAgo(46) }), rendering('recent', { submitted_at: minutesAgo(10) })]

    const result = await reconcileRendering(service(rows))

    expect(result.unconfirmed).toBe(1)
    expect(rows[0]).toMatchObject({ status: 'unconfirmed', cost_estimate_usd: 2.31, completed_via: 'poll' })
    expect(rows[0].error_message).toMatch(/never confirmed/)
    expect(rows[1]).toMatchObject({ status: 'rendering', cost_estimate_usd: 2.31 })
    expect(higgsfield.getGenerationStatus).not.toHaveBeenCalled()
  })

  it('does not call a stranded job free when Higgsfield will not cancel it', async () => {
    higgsfield.cancelGeneration.mockResolvedValue(false)
    const rows = [rendering('s', { higgsfield_request_id: 'r1', submitted_at: minutesAgo(50), updated_at: minutesAgo(2) })]

    const result = await reconcileRendering(service(rows))

    expect(result.stranded).toBe(1)
    expect(rows[0]).toMatchObject({ status: 'unconfirmed', cost_estimate_usd: 2.31 })
    expect(rows[0].error_message).toMatch(/would not cancel/)
  })

  it('keeps asking about an unconfirmed job with a request id, and brings the render home', async () => {
    higgsfield.getGenerationStatus.mockResolvedValue({ status: 'failed', outputUrls: [], error: 'Generation failed', raw: {} })
    const rows = [
      rendering('u', { status: 'unconfirmed', higgsfield_request_id: 'r1', updated_at: minutesAgo(11), completed_at: minutesAgo(11) }),
      rendering('fresh', { status: 'unconfirmed', higgsfield_request_id: 'r2', updated_at: minutesAgo(2), completed_at: minutesAgo(2) }),
      rendering('expired', { status: 'unconfirmed', higgsfield_request_id: 'r3', updated_at: minutesAgo(8 * 24 * 60), completed_at: minutesAgo(8 * 24 * 60) }),
    ]

    const result = await reconcileRendering(service(rows))

    expect(higgsfield.getGenerationStatus).toHaveBeenCalledTimes(1)
    expect(higgsfield.getGenerationStatus).toHaveBeenCalledWith('r1')
    expect(result.failed).toBe(1)
    // Higgsfield says it failed, and failed jobs are not charged.
    expect(rows[0]).toMatchObject({ status: 'failed', cost_estimate_usd: 0 })
    expect(rows.slice(1).map((r) => r.status)).toEqual(['unconfirmed', 'unconfirmed'])
  })

  it('keeps the cron running while an unconfirmed job can still be asked about', async () => {
    expect(await hasActiveWork(service([rendering('u', { status: 'unconfirmed', higgsfield_request_id: 'r1', completed_at: minutesAgo(60) })]))).toBe(true)
    expect(await hasActiveWork(service([rendering('u', { status: 'unconfirmed', higgsfield_request_id: null, completed_at: minutesAgo(60) })]))).toBe(false)
    expect(await hasActiveWork(service([rendering('d', { status: 'ready' })]))).toBe(false)
  })

  it('treats a status it does not know as still running, never as failed and free', async () => {
    higgsfield.getGenerationStatus.mockResolvedValue({ status: 'processing', outputUrls: [], error: null, raw: {} })
    const rows = [rendering('p', { higgsfield_request_id: 'r1', updated_at: minutesAgo(2) })]

    await reconcileRendering(service(rows))

    expect(rows[0]).toMatchObject({ status: 'rendering', cost_estimate_usd: 2.31 })
  })

  it('keeps asking about a success that has no file yet, never failing a paid render (ENG-836)', async () => {
    higgsfield.getGenerationStatus.mockResolvedValue({ status: 'completed', outputUrls: [], error: null, raw: {} })
    const rows = [rendering('n', { higgsfield_request_id: 'r1', updated_at: minutesAgo(2) })]

    const result = await reconcileRendering(service(rows))

    expect(result.failed).toBe(0)
    expect(rows[0]).toMatchObject({ status: 'rendering', cost_estimate_usd: 2.31 })
    expect(storage.saveRemoteOutput).not.toHaveBeenCalled()
  })

  it('flags a finished job whose file never came after 45 minutes, without trying to cancel it (ENG-836)', async () => {
    higgsfield.getGenerationStatus.mockResolvedValue({ status: 'completed', outputUrls: [], error: null, raw: {} })
    const rows = [rendering('n', { higgsfield_request_id: 'r1', submitted_at: minutesAgo(50), updated_at: minutesAgo(2) })]

    const result = await reconcileRendering(service(rows))

    expect(higgsfield.cancelGeneration).not.toHaveBeenCalled()
    expect(result.stranded).toBe(1)
    expect(rows[0]).toMatchObject({ status: 'unconfirmed', cost_estimate_usd: 2.31 })
    expect(rows[0].error_message).toMatch(/finished.*has not sent the file/)
  })

  it('retries the copy when the file record cannot be written, instead of calling the job ready', async () => {
    higgsfield.getGenerationStatus.mockResolvedValue({ status: 'completed', outputUrls: ['https://cdn/v.mp4'], error: null, raw: {} })
    const rows = [rendering('c', { higgsfield_request_id: 'r1', updated_at: minutesAgo(2) })]

    await reconcileRendering(service(rows, { assetInsertError: 'connection reset' }))
    expect(rows[0].status).toBe('rendering')

    const ok = service(rows)
    rows[0].updated_at = minutesAgo(2)
    await reconcileRendering(ok)
    expect(rows[0].status).toBe('ready')
    expect((ok as unknown as { assets: unknown[] }).assets).toHaveLength(1)
  })

  it('hands a copy that died mid-way back to the poll', async () => {
    const rows = [rendering('s', { status: 'saving', higgsfield_request_id: 'r1', updated_at: minutesAgo(16) })]

    await reconcileRendering(service(rows))

    expect(rows[0].status).toBe('rendering')
  })

  it('times the give-up from the adoption, not from when an unconfirmed job was first sent', async () => {
    higgsfield.cancelGeneration.mockResolvedValue(true)
    const rows = [
      rendering('adopted', { higgsfield_request_id: 'r1', submitted_at: minutesAgo(60), adopted_at: minutesAgo(5), updated_at: minutesAgo(2) }),
      rendering('noid', { submitted_at: minutesAgo(60), adopted_at: minutesAgo(5) }),
    ]

    await reconcileRendering(service(rows))

    expect(higgsfield.cancelGeneration).not.toHaveBeenCalled()
    expect(rows.map((r) => r.status)).toEqual(['rendering', 'rendering'])
  })

  it('charges nothing for a stranded job Higgsfield agreed to cancel', async () => {
    higgsfield.cancelGeneration.mockResolvedValue(true)
    const rows = [rendering('s', { higgsfield_request_id: 'r1', submitted_at: minutesAgo(50), updated_at: minutesAgo(2) })]

    await reconcileRendering(service(rows))

    expect(rows[0]).toMatchObject({ status: 'failed', cost_estimate_usd: 0 })
    expect(rows[0].error_message).toMatch(/canceled before it ran/)
  })
})

describe('adoptCallback', () => {
  it('takes back an unconfirmed job and records the request id the callback names', async () => {
    const row = rendering('u', { status: 'unconfirmed', error_message: 'never confirmed', completed_at: minutesAgo(1), completed_via: 'poll' })

    const sentAt = row.submitted_at
    const before = Date.now()
    expect(await adoptCallback(service([row]), row as never, 'r9')).toBe(true)
    expect(row).toMatchObject({ status: 'rendering', higgsfield_request_id: 'r9', error_message: null, completed_at: null, completed_via: null })
    // Its 45-minute clock restarts from the adoption; the charge time the balance counts from stays.
    expect(Date.parse(row.adopted_at as string)).toBeGreaterThanOrEqual(before)
    expect(row.submitted_at).toBe(sentAt)
  })

  it('records the request id on a rendering job whose id was never saved', async () => {
    const row = rendering('n')

    expect(await adoptCallback(service([row]), row as never, 'r7')).toBe(true)
    expect(row).toMatchObject({ status: 'rendering', higgsfield_request_id: 'r7' })
  })

  it('takes back an uncancellable job only for its own request id', async () => {
    const row = rendering('x', { status: 'unconfirmed', higgsfield_request_id: 'r1' })

    expect(await adoptCallback(service([row]), row as never, 'other')).toBe(false)
    expect(row.status).toBe('unconfirmed')
    expect(await adoptCallback(service([row]), row as never, 'r1')).toBe(true)
    expect(row).toMatchObject({ status: 'rendering', higgsfield_request_id: 'r1' })
  })

  it('still adopts a row that reconcile escalated after the webhook read it as rendering', async () => {
    const stored = rendering('race', { status: 'unconfirmed' })
    const asReadByWebhook = { ...stored, status: 'rendering' }

    expect(await adoptCallback(service([stored]), asReadByWebhook as never, 'r5')).toBe(true)
    expect(stored).toMatchObject({ status: 'rendering', higgsfield_request_id: 'r5' })
  })

  it('never overwrites a request id the drain saved after the webhook read the row (ENG-836)', async () => {
    const stored = rendering('d', { higgsfield_request_id: 'r-drain' })
    const asReadByWebhook = { ...stored, higgsfield_request_id: null }
    expect(await adoptCallback(service([stored]), asReadByWebhook as never, 'r-callback')).toBe(false)
    expect(stored.higgsfield_request_id).toBe('r-drain')
  })

  it('ignores a callback for a finished, failed or canceled job', async () => {
    for (const status of ['ready', 'failed', 'canceled', 'waiting']) {
      const row = rendering('f', { status })
      expect(await adoptCallback(service([row]), row as never, 'r1')).toBe(false)
      expect(row.status).toBe(status)
    }
  })
})

describe('saving a Kling video reference (ENG-838)', () => {
  beforeEach(() => {
    storage.saveRemoteOutput.mockReset().mockResolvedValue({
      storagePath: 'generated/andre/x/0.mp4',
      thumbnailPath: null,
      mimeType: 'video/mp4',
      width: 1280,
      height: 720,
      durationSeconds: 5,
      bytes: 1000,
    })
    higgsfield.getGenerationStatus.mockReset().mockResolvedValue({ status: 'completed', outputUrls: ['https://cdn/v.mp4'], error: null, raw: {} })
  })

  const CLIP = '11111111-0000-0000-0000-00000000c11b'
  const PICTURE = '11111111-0000-0000-0000-0000000000f0'
  const kling = (id: string, sound: string, inputs: unknown[]) =>
    rendering(id, { higgsfield_request_id: `r-${id}`, updated_at: minutesAgo(5), model_id: 'kling-3.0', options: { sound, duration: 5 }, inputs })

  it('saves it silent when Sound was off, and with the clip’s own sound when it was on', async () => {
    const rows = [
      kling('off', 'off', [{ assetId: CLIP, role: 'reference' }]),
      kling('on', 'on', [{ assetId: CLIP, role: 'reference' }]),
      // Kling without a clip honours Sound off itself: nothing to strip.
      kling('pictures', 'off', [{ assetId: PICTURE, role: 'reference' }]),
    ]

    const result = await reconcileRendering(service(rows, { assetKinds: { [CLIP]: 'video', [PICTURE]: 'image' } }))

    expect(result.saved).toBe(3)
    const silentFor = (jobId: string) => storage.saveRemoteOutput.mock.calls.find((c) => (c[1] as { jobId: string }).jobId === jobId)?.[1] as { silent?: boolean }
    expect(silentFor('off').silent).toBe(true)
    expect(silentFor('on').silent).toBe(false)
    expect(silentFor('pictures').silent).toBe(false)
  })

  it('never saves it with the sound turned off when stripping fails: it stays rendering for the next pass', async () => {
    storage.saveRemoteOutput.mockRejectedValueOnce(new Error('ffmpeg failed'))
    const row = kling('fails', 'off', [{ assetId: CLIP, role: 'reference' }])
    const table = service([row], { assetKinds: { [CLIP]: 'video' } }) as unknown as { assets: unknown[] }

    const result = await reconcileRendering(table as never)

    expect(result.saved).toBe(0)
    expect(row.status).toBe('rendering')
    expect(table.assets).toEqual([])
  })
})
