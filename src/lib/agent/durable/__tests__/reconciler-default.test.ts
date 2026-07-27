import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  getRun: vi.fn(),
  update: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('workflow/api', () => ({
  getRun: mocks.getRun,
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: vi.fn(async () => undefined),
}))

import { reconcileAgentTasks } from '../reconciler'

const candidate = {
  id: '11111111-1111-4111-8111-111111111111',
  workspace_id: '22222222-2222-4222-8222-222222222222',
  conversation_id: null,
  status: 'running',
  status_reason: null,
  external_run_id: 'vendor-run-1',
  reconciliation_reason: null,
  current_stage: 'agent_loop',
  wait_sequence: 0,
  cancel_requested_at: null,
  updated_at: '2026-07-24T00:00:00.000Z',
  created_at: '2026-07-24T00:00:00.000Z',
}

describe('default agent reconciler persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    const loadQuery = {
      select: vi.fn((columns: string) => {
        expect(columns).not.toContain('compute_claim_owner')
        expect(columns).not.toContain('compute_lease_expires_at')
        return loadQuery
      }),
      in: vi.fn(() => loadQuery),
      order: vi.fn(() => loadQuery),
      limit: vi.fn(async () => ({ data: [candidate], error: null })),
    }
    const slotQuery = {
      select: vi.fn(() => slotQuery),
      in: vi.fn(async () => ({ data: [], error: null })),
    }
    const updateQuery = {
      eq: vi.fn(async () => ({ error: null })),
    }
    mocks.update.mockReturnValue(updateQuery)
    mocks.createServiceClient.mockResolvedValue({
      from: vi.fn()
        .mockReturnValueOnce(loadQuery)
        .mockReturnValueOnce(slotQuery)
        .mockReturnValueOnce({ update: mocks.update }),
    })
    mocks.getRun.mockReturnValue({ status: Promise.resolve('failed') })
  })

  it('writes the real agent_tasks terminal timestamp column', async () => {
    await reconcileAgentTasks()

    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      status: 'failed',
      finished_at: expect.any(String),
    }))
    expect(mocks.update).not.toHaveBeenCalledWith(expect.objectContaining({
      completed_at: expect.anything(),
    }))
  })
})
