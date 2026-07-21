import { describe, expect, it, vi } from 'vitest'

import { authorizeWorkflowApproval } from '../approval'

const request = {
  workspaceId: '11111111-1111-4111-8111-111111111111',
  taskId: '22222222-2222-4222-8222-222222222222',
  approverUserId: '33333333-3333-4333-8333-333333333333',
}

describe('authorizeWorkflowApproval', () => {
  it('rejects a task from another workspace', async () => {
    const loadTask = vi.fn().mockResolvedValue({
      workspaceId: '44444444-4444-4444-8444-444444444444',
      triggeredBy: '55555555-5555-4555-8555-555555555555',
    })

    await expect(
      authorizeWorkflowApproval(request, {
        loadTask,
        hasWorkspaceAccess: vi.fn().mockResolvedValue(true),
        isActiveApprover: vi.fn().mockResolvedValue(true),
      }),
    ).rejects.toThrow('Task does not belong to this workspace')
  })

  it('rejects self-approval even when the actor is configured as an approver', async () => {
    await expect(
      authorizeWorkflowApproval(request, {
        loadTask: vi.fn().mockResolvedValue({
          workspaceId: request.workspaceId,
          triggeredBy: request.approverUserId,
        }),
        hasWorkspaceAccess: vi.fn().mockResolvedValue(true),
        isActiveApprover: vi.fn().mockResolvedValue(true),
      }),
    ).rejects.toThrow('The task author cannot approve their own action')
  })

  it('requires active workspace access and configured approver membership', async () => {
    const task = {
      workspaceId: request.workspaceId,
      triggeredBy: '55555555-5555-4555-8555-555555555555',
    }

    await expect(
      authorizeWorkflowApproval(request, {
        loadTask: vi.fn().mockResolvedValue(task),
        hasWorkspaceAccess: vi.fn().mockResolvedValue(false),
        isActiveApprover: vi.fn().mockResolvedValue(true),
      }),
    ).rejects.toThrow('Workspace access denied')

    await expect(
      authorizeWorkflowApproval(request, {
        loadTask: vi.fn().mockResolvedValue(task),
        hasWorkspaceAccess: vi.fn().mockResolvedValue(true),
        isActiveApprover: vi.fn().mockResolvedValue(false),
      }),
    ).rejects.toThrow('User is not an active approver')
  })

  it('returns the server-derived approval identity when every guard passes', async () => {
    await expect(
      authorizeWorkflowApproval(request, {
        loadTask: vi.fn().mockResolvedValue({
          workspaceId: request.workspaceId,
          triggeredBy: '55555555-5555-4555-8555-555555555555',
        }),
        hasWorkspaceAccess: vi.fn().mockResolvedValue(true),
        isActiveApprover: vi.fn().mockResolvedValue(true),
      }),
    ).resolves.toEqual({ approvedBy: request.approverUserId })
  })
})
