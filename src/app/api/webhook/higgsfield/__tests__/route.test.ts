import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  finishJob: vi.fn(),
  drainQueue: vi.fn(),
  after: vi.fn((fn: () => Promise<void>) => void fn()),
}))

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: mocks.createServiceClient }))
vi.mock('@/lib/studio/queue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/studio/queue')>()),
  finishJob: mocks.finishJob,
  drainQueue: mocks.drainQueue,
}))
vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>()
  return { ...actual, after: mocks.after }
})

const ROW = { id: '11111111-1111-1111-1111-111111111111', created_by: 'u1', kind: 'video', status: 'rendering', webhook_secret: 'sekrit', higgsfield_request_id: 'r1' as string | null }

/** Reads return the row; an adoption (conditional update) applies to it when its status matches. */
function service(row: typeof ROW | null, updates: Record<string, unknown>[] = []) {
  return {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }),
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
          select: () => ({
            maybeSingle: async () => {
              const from = where.status
              const hit = row && row.id === where.id && (Array.isArray(from) ? from.includes(row.status) : row.status === from)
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
    mocks.after.mockClear()
  })

  it('rejects a wrong per-job token with 401 and does no work', async () => {
    mocks.createServiceClient.mockResolvedValue(service(ROW))
    const { POST } = await import('../route')
    const res = await POST(post(`?job=${ROW.id}&token=wrong`, { status: 'completed', request_id: 'r1', payload: { video: { url: 'v' } } }))
    expect(res.status).toBe(401)
    expect(mocks.finishJob).not.toHaveBeenCalled()
  })

  it('answers 400 to a body it does not recognise, never a silent ack', async () => {
    mocks.createServiceClient.mockResolvedValue(service(ROW))
    const { POST } = await import('../route')
    const res = await POST(post(`?job=${ROW.id}&token=sekrit`, { hello: 'world' }))
    expect(res.status).toBe(400)
  })

  it('acks a terminal callback at once and finishes the job after the response', async () => {
    mocks.createServiceClient.mockResolvedValue(service(ROW))
    const { POST } = await import('../route')
    const res = await POST(post(`?job=${ROW.id}&token=sekrit`, { status: 'completed', request_id: 'r1', error: null, payload: { video: { url: 'https://cdn/v.mp4' } } }))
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

  it('ignores a callback for a request id the row does not carry', async () => {
    mocks.createServiceClient.mockResolvedValue(service(ROW))
    const { POST } = await import('../route')
    const res = await POST(post(`?job=${ROW.id}&token=sekrit`, { status: 'completed', request_id: 'other', payload: {} }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ignored: true })
    expect(mocks.finishJob).not.toHaveBeenCalled()
  })
})
