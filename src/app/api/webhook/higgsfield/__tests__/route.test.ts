import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  finishJob: vi.fn(),
  drainQueue: vi.fn(),
  getGenerationStatus: vi.fn(),
  handleHiggsfieldCustomerCallback: vi.fn(),
  // The completion after the response, collected so a test can wait for it (and see it throw).
  afterWork: [] as Promise<void>[],
  after: vi.fn(),
}))
mocks.after.mockImplementation((fn: () => Promise<void>) => {
  mocks.afterWork.push(fn())
})
const settled = () => Promise.all(mocks.afterWork.splice(0))

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: mocks.createServiceClient }))
vi.mock('@/lib/studio/higgsfield-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/studio/higgsfield-client')>()),
  getGenerationStatus: mocks.getGenerationStatus,
}))
vi.mock('@/lib/studio/queue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/studio/queue')>()),
  finishJob: mocks.finishJob,
  drainQueue: mocks.drainQueue,
}))
vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>()
  return { ...actual, after: mocks.after }
})
vi.mock('@/lib/ai/higgsfield-customer-settle', () => ({
  handleHiggsfieldCustomerCallback: mocks.handleHiggsfieldCustomerCallback,
}))

const ROW = { id: '11111111-1111-1111-1111-111111111111', created_by: 'u1', kind: 'video', status: 'rendering', webhook_secret: 'sekrit', higgsfield_request_id: 'r1' as string | null }

/** Reads return the row; an adoption (conditional update) applies to it when its status matches. */
function service(row: typeof ROW | null, updates: Record<string, unknown>[] = [], readError: { message: string } | null = null) {
  return {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: readError ? null : row, error: readError }) }) }),
      update: (patch: Record<string, unknown>) => {
        const where: Record<string, unknown> = {}
        const chain = {
          eq: (column: string, value: unknown) => {
            where[column] = value
            return chain
          },
          in: (column: string, values: unknown[]) => {
            where[column] = values
            return chain
          },
          is: (column: string, value: null) => {
            where[`${column} is`] = value
            return chain
          },
          select: () => ({
            maybeSingle: async () => {
              const from = where.status
              const hit = row && row.id === where.id && (Array.isArray(from) ? from.includes(row.status) : row.status === from)
                && (!('higgsfield_request_id is' in where) || row.higgsfield_request_id === null)
              if (hit) updates.push(patch)
              return { data: hit ? { id: row.id } : null }
            },
          }),
        }
        return chain
      },
    }),
  }
}

function post(query: string, body: unknown) {
  return new NextRequest(`https://a47media.com/api/webhook/higgsfield${query}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
}

describe('POST /api/webhook/higgsfield', () => {
  beforeEach(() => {
    mocks.createServiceClient.mockReset()
    mocks.finishJob.mockReset().mockResolvedValue('saved')
    mocks.drainQueue.mockReset().mockResolvedValue({})
    mocks.getGenerationStatus.mockReset().mockResolvedValue({ status: 'completed', outputUrls: ['https://cdn/v.mp4'], error: null })
    mocks.after.mockClear()
    mocks.afterWork.length = 0
    mocks.handleHiggsfieldCustomerCallback.mockReset()
  })

  it('sends a customer overflow callback to the video settler, not Studio', async () => {
    const { NextResponse } = await import('next/server')
    mocks.handleHiggsfieldCustomerCallback.mockResolvedValue(NextResponse.json({ received: true }))
    const { POST } = await import('../route')
    const res = await POST(post(`?job=${ROW.id}&token=abc&kind=video`, { status: 'completed', payload: { video: { url: 'https://evil.example/v.mp4' } } }))
    expect(res.status).toBe(200)
    expect(mocks.handleHiggsfieldCustomerCallback).toHaveBeenCalledOnce()
    expect(mocks.finishJob).not.toHaveBeenCalled()
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('rejects a wrong per-job token with 401 and does no work', async () => {
    mocks.createServiceClient.mockResolvedValue(service(ROW))
    const { POST } = await import('../route')
    const res = await POST(post(`?job=${ROW.id}&token=wrong`, { status: 'completed', request_id: 'r1', payload: { video: { url: 'v' } } }))
    expect(res.status).toBe(401)
    expect(mocks.finishJob).not.toHaveBeenCalled()
  })

  it('asks Higgsfield to call again when an unread callback has no request id to ask about, never a final refusal', async () => {
    mocks.createServiceClient.mockResolvedValue(service({ ...ROW, higgsfield_request_id: null }))
    const { POST } = await import('../route')
    const res = await POST(post(`?job=${ROW.id}&token=sekrit`, { hello: 'world' }))
    expect(res.status).toBe(503)
    expect(mocks.getGenerationStatus).not.toHaveBeenCalled()
    expect(mocks.finishJob).not.toHaveBeenCalled()
  })

  it('asks Higgsfield to call again when the job cannot be read, rather than calling it a stranger', async () => {
    mocks.createServiceClient.mockResolvedValue(service(ROW, [], { message: 'pooler timeout' }))
    const { POST } = await import('../route')
    const res = await POST(post(`?job=${ROW.id}&token=sekrit`, { status: 'completed', request_id: 'r1', payload: { video: { url: 'v' } } }))
    expect(res.status).toBe(503)
    expect(mocks.finishJob).not.toHaveBeenCalled()
  })

  it('never fails a paid render on a success that brought no file: it asks the status endpoint', async () => {
    mocks.createServiceClient.mockResolvedValue(service(ROW))
    const { POST } = await import('../route')
    const res = await POST(post(`?job=${ROW.id}&token=sekrit`, { status: 'completed', request_id: 'r1', payload: null }))
    await settled()
    expect(res.status).toBe(200)
    expect(mocks.getGenerationStatus).toHaveBeenCalledWith('r1', expect.any(Number))
    expect(mocks.finishJob).toHaveBeenCalledWith(expect.anything(), ROW, expect.objectContaining({ status: 'completed', outputUrls: ['https://cdn/v.mp4'] }), 'webhook')
    // …and if the status endpoint has no file either, Higgsfield is asked to call again.
    mocks.finishJob.mockClear()
    mocks.getGenerationStatus.mockResolvedValueOnce({ status: 'completed', outputUrls: [], error: null })
    expect((await POST(post(`?job=${ROW.id}&token=sekrit`, { status: 'completed', request_id: 'r1', payload: null }))).status).toBe(503)
    expect(mocks.finishJob).not.toHaveBeenCalled()
  })

  it('reads a body that is not JSON as news the job moved, and asks the status endpoint', async () => {
    mocks.createServiceClient.mockResolvedValue(service(ROW))
    const { POST } = await import('../route')
    const garbled = new NextRequest(`https://a47media.com/api/webhook/higgsfield?job=${ROW.id}&token=sekrit`, { method: 'POST', body: 'not json' })
    const res = await POST(garbled)
    await settled()
    expect(res.status).toBe(200)
    expect(mocks.getGenerationStatus).toHaveBeenCalledWith('r1', expect.any(Number))
  })

  it('asks Higgsfield to call again on a status it does not know', async () => {
    mocks.createServiceClient.mockResolvedValue(service(ROW))
    mocks.getGenerationStatus.mockResolvedValueOnce({ status: 'processing', outputUrls: [], error: null })
    const { POST } = await import('../route')
    expect((await POST(post(`?job=${ROW.id}&token=sekrit`, { id: 'set-1', jobs: [] }))).status).toBe(503)
    expect(mocks.finishJob).not.toHaveBeenCalled()
  })

  // The shape Kling Motion Control sent on staging (ENG-834).
  const JOB_SET = { id: 'set-1', type: 'kling3_0_motion_control', created_at: '2026-09-26T00:15:05Z', jobs: [{ id: 'j1', status: 'completed' }] }

  it('asks the status endpoint when a known job calls back in another shape, and finishes it (Motion Control)', async () => {
    mocks.createServiceClient.mockResolvedValue(service(ROW))
    const { POST } = await import('../route')
    const res = await POST(post(`?job=${ROW.id}&token=sekrit`, JOB_SET))
    await settled()
    expect(res.status).toBe(200)
    expect(mocks.getGenerationStatus).toHaveBeenCalledWith('r1', expect.any(Number))
    expect(mocks.finishJob).toHaveBeenCalledWith(expect.anything(), ROW, expect.objectContaining({ status: 'completed', outputUrls: ['https://cdn/v.mp4'] }), 'webhook')
    expect(mocks.drainQueue).toHaveBeenCalledTimes(1)
  })

  describe('ENG-836 — a job-set callback for a row that never learnt its request id', () => {
    const SET_ID = '06a843da-563c-4081-bdb8-e9d7ecb89add'
    const LOST = { ...ROW, higgsfield_request_id: null }
    const body = { ...JOB_SET, id: SET_ID }

    const answer = (status: string, outputUrls: string[] = [], error: string | null = null) => ({ status, outputUrls, error, raw: { status } })

    it('asks about the job-set id, saves it once the answer is final, then finishes the job', async () => {
      const updates: Record<string, unknown>[] = []
      mocks.createServiceClient.mockResolvedValue(service(LOST, updates))
      mocks.getGenerationStatus.mockResolvedValueOnce(answer('completed', ['https://cdn/v.mp4']))
      const { POST } = await import('../route')
      const res = await POST(post(`?job=${ROW.id}&token=sekrit`, body))
      await settled()
      expect(res.status).toBe(200)
      expect(mocks.getGenerationStatus).toHaveBeenCalledWith(SET_ID, expect.any(Number))
      expect(updates).toEqual([
        expect.not.objectContaining({ higgsfield_request_id: expect.anything() }),
        expect.objectContaining({ higgsfield_request_id: SET_ID }),
      ])
      expect(mocks.finishJob).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ status: 'completed' }), 'webhook')
    })

    it('saves an id Higgsfield answered for even while unfinished, so the poll can follow it, and asks to be called again', async () => {
      const updates: Record<string, unknown>[] = []
      mocks.createServiceClient.mockResolvedValue(service(LOST, updates))
      mocks.getGenerationStatus.mockResolvedValueOnce(answer('completed'))
      const { POST } = await import('../route')
      const res = await POST(post(`?job=${ROW.id}&token=sekrit`, body))
      expect(res.status).toBe(503)
      expect(updates).toContainEqual(expect.objectContaining({ higgsfield_request_id: SET_ID }))
      expect(mocks.finishJob).not.toHaveBeenCalled()
    })

    it('saves nothing when the answer carries no status Higgsfield documents (it would read as queued forever)', async () => {
      const updates: Record<string, unknown>[] = []
      mocks.createServiceClient.mockResolvedValue(service(LOST, updates))
      mocks.getGenerationStatus.mockResolvedValueOnce({ status: 'queued', outputUrls: [], error: null, raw: { id: SET_ID, jobs: [] } })
      const { POST } = await import('../route')
      const res = await POST(post(`?job=${ROW.id}&token=sekrit`, body))
      expect(res.status).toBe(503)
      expect(updates.some((u) => 'higgsfield_request_id' in u)).toBe(false)
      expect(mocks.finishJob).not.toHaveBeenCalled()
    })

    it('finishes a learnt job Higgsfield says failed, at no charge', async () => {
      mocks.createServiceClient.mockResolvedValue(service({ ...LOST }))
      mocks.getGenerationStatus.mockResolvedValueOnce(answer('failed', [], 'could not detect a complete upper body'))
      const { POST } = await import('../route')
      const res = await POST(post(`?job=${ROW.id}&token=sekrit`, body))
      await settled()
      expect(res.status).toBe(200)
      expect(mocks.finishJob).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ status: 'failed' }), 'webhook')
    })

    it('asks to be called again when the drain saved its own id first, and never overwrites it', async () => {
      const racing: typeof ROW = { ...LOST }
      const updates: Record<string, unknown>[] = []
      mocks.createServiceClient.mockResolvedValue(service(racing, updates))
      mocks.getGenerationStatus.mockImplementationOnce(async () => {
        racing.higgsfield_request_id = 'r-drain'
        return answer('completed', ['https://cdn/v.mp4'])
      })
      const { POST } = await import('../route')
      const res = await POST(post(`?job=${ROW.id}&token=sekrit`, body))
      expect(res.status).toBe(503)
      expect(updates.some((u) => 'higgsfield_request_id' in u)).toBe(false)
      expect(mocks.finishJob).not.toHaveBeenCalled()
    })

    it('saves nothing when Higgsfield does not know the id: 503, as before', async () => {
      const updates: Record<string, unknown>[] = []
      mocks.createServiceClient.mockResolvedValue(service(LOST, updates))
      mocks.getGenerationStatus.mockRejectedValueOnce(new Error('Not found'))
      const { POST } = await import('../route')
      const res = await POST(post(`?job=${ROW.id}&token=sekrit`, body))
      expect(res.status).toBe(503)
      expect(updates.some((u) => 'higgsfield_request_id' in u)).toBe(false)
      expect(mocks.finishJob).not.toHaveBeenCalled()
    })
  })

  it('adopts an unconfirmed job that calls back in another shape, when its request id is known', async () => {
    const updates: Record<string, unknown>[] = []
    mocks.createServiceClient.mockResolvedValue(service({ ...ROW, status: 'unconfirmed' }, updates))
    const { POST } = await import('../route')
    const res = await POST(post(`?job=${ROW.id}&token=sekrit`, JOB_SET))
    await settled()
    expect(res.status).toBe(200)
    expect(updates).toEqual([expect.objectContaining({ status: 'rendering' })])
    expect(mocks.finishJob).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: 'rendering' }), expect.objectContaining({ status: 'completed' }), 'webhook')
  })

  it('ignores another-shape callbacks for a job already finished, without a false error', async () => {
    mocks.createServiceClient.mockResolvedValue(service({ ...ROW, status: 'ready' }))
    const { POST } = await import('../route')
    const res = await POST(post(`?job=${ROW.id}&token=sekrit`, JOB_SET))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ignored: true })
    expect(mocks.getGenerationStatus).not.toHaveBeenCalled()
    // Also when the finished row never learnt its request id: never an "adopt by hand" error.
    mocks.createServiceClient.mockResolvedValue(service({ ...ROW, status: 'failed', higgsfield_request_id: null }))
    expect((await POST(post(`?job=${ROW.id}&token=sekrit`, JOB_SET))).status).toBe(200)
  })

  it('asks Higgsfield to call again (503) when the status lookup fails or is not finished yet', async () => {
    mocks.createServiceClient.mockResolvedValue(service(ROW))
    const { POST } = await import('../route')
    mocks.getGenerationStatus.mockRejectedValueOnce(new Error('timeout'))
    expect((await POST(post(`?job=${ROW.id}&token=sekrit`, JOB_SET))).status).toBe(503)
    mocks.getGenerationStatus.mockResolvedValueOnce({ status: 'in_progress', outputUrls: [], error: null })
    expect((await POST(post(`?job=${ROW.id}&token=sekrit`, JOB_SET))).status).toBe(503)
    await settled()
    expect(mocks.finishJob).not.toHaveBeenCalled()
  })

  it('drains the queue only when a job finished', async () => {
    mocks.createServiceClient.mockResolvedValue(service(ROW))
    mocks.finishJob.mockResolvedValue('skipped')
    const { POST } = await import('../route')
    await POST(post(`?job=${ROW.id}&token=sekrit`, JOB_SET))
    await settled()
    expect(mocks.finishJob).toHaveBeenCalled()
    expect(mocks.drainQueue).not.toHaveBeenCalled()
  })

  it('checks the token before reading the body at all', async () => {
    mocks.createServiceClient.mockResolvedValue(service(ROW))
    const { POST } = await import('../route')
    expect((await POST(post(`?job=${ROW.id}&token=wrong`, JOB_SET))).status).toBe(401)
    const garbled = new NextRequest(`https://a47media.com/api/webhook/higgsfield?job=${ROW.id}&token=wrong`, { method: 'POST', body: 'not json' })
    expect((await POST(garbled)).status).toBe(401)
    // A token of the right length in characters but not in bytes is refused, not a crash.
    expect((await POST(post(`?job=${ROW.id}&token=sekri${encodeURIComponent('é')}`, JOB_SET))).status).toBe(401)
    expect(mocks.getGenerationStatus).not.toHaveBeenCalled()
  })

  it('acks a terminal callback at once and finishes the job after the response', async () => {
    mocks.createServiceClient.mockResolvedValue(service(ROW))
    const { POST } = await import('../route')
    const res = await POST(post(`?job=${ROW.id}&token=sekrit`, { status: 'completed', request_id: 'r1', error: null, payload: { video: { url: 'https://cdn/v.mp4' } } }))
    await settled()
    expect(res.status).toBe(200)
    expect(mocks.after).toHaveBeenCalledTimes(1)
    expect(mocks.finishJob).toHaveBeenCalledWith(expect.anything(), ROW, expect.objectContaining({ status: 'completed', outputUrls: ['https://cdn/v.mp4'] }), 'webhook')
  })

  it('adopts a job Studio could not confirm: the callback names the job, so it did run', async () => {
    const updates: Record<string, unknown>[] = []
    const unconfirmed = { ...ROW, status: 'unconfirmed', higgsfield_request_id: null }
    mocks.createServiceClient.mockResolvedValue(service(unconfirmed, updates))
    const { POST } = await import('../route')
    const res = await POST(post(`?job=${ROW.id}&token=sekrit`, { status: 'completed', request_id: 'r9', payload: { video: { url: 'https://cdn/v.mp4' } } }))
    await settled()
    expect(res.status).toBe(200)
    expect(updates).toEqual([expect.objectContaining({ status: 'rendering', higgsfield_request_id: 'r9', error_message: null })])
    expect(mocks.finishJob).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: ROW.id, status: 'rendering' }), expect.objectContaining({ status: 'completed' }), 'webhook')
  })

  it('ignores a callback for a job that already failed or finished', async () => {
    mocks.createServiceClient.mockResolvedValue(service({ ...ROW, status: 'ready' }))
    const { POST } = await import('../route')
    const res = await POST(post(`?job=${ROW.id}&token=sekrit`, { status: 'completed', request_id: 'r1', payload: {} }))
    expect(await res.json()).toMatchObject({ ignored: true })
    expect(mocks.finishJob).not.toHaveBeenCalled()
  })

  it('never finishes a job from another request’s result: it asks about the row’s own request', async () => {
    mocks.createServiceClient.mockResolvedValue(service(ROW))
    const { POST } = await import('../route')
    const res = await POST(post(`?job=${ROW.id}&token=sekrit`, { status: 'completed', request_id: 'other', payload: { video: { url: 'https://cdn/other.mp4' } } }))
    await settled()
    expect(res.status).toBe(200)
    expect(mocks.getGenerationStatus).toHaveBeenCalledWith('r1', expect.any(Number))
    expect(mocks.finishJob).toHaveBeenCalledWith(expect.anything(), ROW, expect.objectContaining({ outputUrls: ['https://cdn/v.mp4'] }), 'webhook')
  })
})
