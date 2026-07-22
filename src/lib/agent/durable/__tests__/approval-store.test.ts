import { describe, expect, it, vi } from 'vitest'

import {
  assertCurrentUserInputWait,
  assertPendingApprovalHash,
  createApprovalStore,
} from '../approval-store'

describe('durable approval and input guards', () => {
  it('requires the exact pending approval action hash', () => {
    expect(() => assertPendingApprovalHash({
      status: 'pending',
      actionHash: 'approved-action',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }, 'different-action')).toThrow('action hash')
  })

  it('rejects an expired approval before any hook resume can be attempted', () => {
    expect(() => assertPendingApprovalHash({
      status: 'pending',
      actionHash: 'action',
      expiresAt: new Date(Date.now() - 1).toISOString(),
    }, 'action')).toThrow('expired')
  })

  it('rejects input for a stale or non-user-input wait sequence', () => {
    expect(() => assertCurrentUserInputWait({
      status: 'waiting', statusReason: 'user_input', waitSequence: 4,
    }, 3)).toThrow('wait sequence')
    expect(() => assertCurrentUserInputWait({
      status: 'waiting', statusReason: 'approval', waitSequence: 4,
    }, 4)).toThrow('user input')
  })

  it('commits an approval decision before any caller can resume its hook', async () => {
    const update = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { id: 'approval-1', status: 'approved' }, error: null }),
        }) }),
      }),
    })
    const from = vi.fn()
      .mockReturnValueOnce({ select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({
          data: {
            id: 'approval-1', workspace_id: 'workspace-1', status: 'pending',
            action_hash: 'action', expires_at: new Date(Date.now() + 60_000).toISOString(),
          }, error: null,
        }) }),
      }) })
      .mockReturnValueOnce({ update })
    const store = createApprovalStore({ from } as never)

    await expect(store.decideApproval({
      approvalId: 'approval-1', workspaceId: 'workspace-1', decidedBy: 'approver-1',
      decision: 'approved', actionHash: 'action',
    })).resolves.toEqual({ id: 'approval-1', status: 'approved' })
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: 'approved', decided_by: 'approver-1' }))
  })
})
