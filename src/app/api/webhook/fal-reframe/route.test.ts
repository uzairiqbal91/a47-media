import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { state, reconcileReframe } = vi.hoisted(() => ({
  state: { row: null as Record<string, unknown> | null },
  reconcileReframe: vi.fn(async () => 'in_flight'),
}))

vi.mock('@/lib/ai/fal-kling-video-provider', () => ({ verifyFalWebhook: vi.fn(async () => true) }))
vi.mock('@/lib/supabase/server', () => ({
  // One row; an update that is filtered on `fal_request_id is null` applies only while it still is.
  createServiceClient: async () => {
    let patch: Record<string, unknown> | null = null
    let onlyIfNoId = false
    const chain: Record<string, unknown> = {}
    chain.from = () => chain
    chain.select = () => chain
    chain.eq = () => chain
    chain.update = (p: Record<string, unknown>) => { patch = p; return chain }
    chain.is = () => { onlyIfNoId = true; return chain }
    chain.maybeSingle = async () => {
      if (patch && state.row && (!onlyIfNoId || state.row.fal_request_id === null)) Object.assign(state.row, patch)
      return { data: state.row ? { ...state.row } : null, error: null }
    }
    return chain
  },
}))
vi.mock('@/lib/video-reframe/reframe-service', () => ({
  PROMPT_RETRY_STATUS: 'prompt_retry',
  REFRAME_ROW_COLUMNS: '*',
  reconcileReframe,
}))

import { POST } from './route'

const ROW = '22222222-2222-4222-8222-222222222222'

function call(query: string, requestId: string) {
  return new NextRequest(`http://localhost/api/webhook/fal-reframe?id=${ROW}${query}`, {
    method: 'POST',
    headers: { 'x-fal-webhook-request-id': requestId },
    body: JSON.stringify({ request_id: requestId, status: 'OK' }),
  })
}

describe('fal reframe webhook: which call may name a row\'s job', () => {
  beforeEach(() => {
    reconcileReframe.mockClear()
  })

  it('takes the id from the first call for a row whose send was interrupted', async () => {
    state.row = { id: ROW, fal_request_id: null, provider_status: null, status: 'checking' }
    await POST(call('', 'req-1'))
    expect(state.row.fal_request_id).toBe('req-1')
  })

  it('never lets the refused first job name a row on its template-prompt retry', async () => {
    state.row = { id: ROW, fal_request_id: null, provider_status: 'prompt_retry', status: 'checking' }
    await POST(call('', 'req-refused'))
    expect(state.row.fal_request_id).toBeNull()
  })

  it('takes the id from the retry\'s own call', async () => {
    state.row = { id: ROW, fal_request_id: null, provider_status: 'prompt_retry', status: 'checking' }
    await POST(call('&retry=1', 'req-2'))
    expect(state.row.fal_request_id).toBe('req-2')
  })
})
