import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { adoptCallbackTask } = vi.hoisted(() => ({ adoptCallbackTask: vi.fn(async () => true) }))

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: async () => {
    const chain: Record<string, unknown> = {}
    chain.from = () => chain
    chain.select = () => chain
    chain.eq = () => chain
    chain.maybeSingle = async () => ({ data: null, error: null })
    return chain
  },
}))
vi.mock('@/lib/ai/settle-indeterminate-submits', () => ({ adoptCallbackTask }))
vi.mock('@/lib/ai/drain-pending-jobs', () => ({ drainPendingJobs: vi.fn(async () => undefined) }))

import { POST } from './route'

const ROW = '123e4567-e89b-12d3-a456-426614174000'

function callback(query: string, body: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/webhook/byteplus-video?token=secret${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('BytePlus webhook claims a task for a submit that got no answer (ENG-1335)', () => {
  beforeEach(() => {
    process.env.BYTEPLUS_WEBHOOK_SECRET = 'secret'
    adoptCallbackTask.mockClear()
  })

  it('claims the task on the first callback that names our row, even a non-final one', async () => {
    const res = await POST(callback(`&row=${ROW}`, { id: 'cgt-1', status: 'running', model: 'dreamina-seedance-2-5-260628', safety_identifier: 'abc' }))
    expect(res.status).toBe(200)
    expect(adoptCallbackTask).toHaveBeenCalledWith(expect.anything(), ROW, { id: 'cgt-1', model: 'dreamina-seedance-2-5-260628', safetyIdentifier: 'abc' })
  })

  it('does nothing extra for a callback without a row, or with a malformed one', async () => {
    await POST(callback('', { id: 'cgt-1', status: 'running' }))
    await POST(callback('&row=not-a-uuid', { id: 'cgt-1', status: 'running' }))
    expect(adoptCallbackTask).not.toHaveBeenCalled()
  })

  it('still refuses a callback without the token', async () => {
    const res = await POST(new NextRequest(`http://localhost/api/webhook/byteplus-video?row=${ROW}`, {
      method: 'POST', body: JSON.stringify({ id: 'cgt-1', status: 'running' }),
    }))
    expect(res.status).toBe(401)
    expect(adoptCallbackTask).not.toHaveBeenCalled()
  })
})
