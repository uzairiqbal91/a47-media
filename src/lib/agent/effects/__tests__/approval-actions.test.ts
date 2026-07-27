import { describe, expect, it, vi } from 'vitest'

import { hashEffectArgs } from '@/lib/agent/durable/canonical-effect-args'
import type { AgentEffectTask } from '../executor'
import {
  resolveAgentEffectApprovalAction,
  approvalActionHash,
} from '../approval-actions'

const workspaceId = '22222222-2222-4222-8222-222222222222'
const actorUserId = '33333333-3333-4333-8333-333333333333'
const task: AgentEffectTask = {
  id: '11111111-1111-4111-8111-111111111111',
  workspaceId,
  actorUserId,
  conversationId: null,
  runtime: 'workflow-agent-v1',
  status: 'running',
  cancelRequestedAt: null,
}

function contentOutputClient(row: Record<string, unknown>) {
  const single = vi.fn(async () => ({ data: row, error: null }))
  const eqWorkspace = vi.fn(() => ({ single }))
  const eqId = vi.fn(() => ({ eq: eqWorkspace }))
  const select = vi.fn(() => ({ eq: eqId }))
  const from = vi.fn(() => ({ select }))
  return { from }
}

describe('resolveAgentEffectApprovalAction', () => {
  it('resolves publish approval as a whole action shared by every platform operation', async () => {
    const client = contentOutputClient({
      id: 'out-1',
      client_workspace_id: workspaceId,
      version_number: 3,
      review_status: 'approved',
      status: 'completed',
      video_status: null,
      updated_at: '2026-07-23T00:00:00.000Z',
    })

    const action = await resolveAgentEffectApprovalAction({
      toolName: 'publish_content',
      operationKey: 'youtube',
      args: { content_output_id: 'out-1', platforms: ['youtube', 'x'] },
      task,
      client: client as never,
    })

    expect(action).toMatchObject({
      actionType: 'publish_content',
      resourceVersions: {
        contentOutputId: 'out-1',
        contentOutputVersion: 3,
        reviewStatus: 'approved',
      },
      platform: null,
      accountId: null,
      maxCredits: 0,
    })
    expect(action.action).toEqual({
      toolName: 'publish_content',
      contentOutputId: 'out-1',
      platforms: ['x', 'youtube'],
    })
    expect(approvalActionHash(action, 1)).toBe(hashEffectArgs(action.action, 1))
  })

  it('only requires accept-partial approval for the irreversible partial-video action', async () => {
    const client = contentOutputClient({
      id: 'out-1',
      client_workspace_id: workspaceId,
      version_number: 5,
      review_status: 'approved',
      status: 'completed',
      video_status: 'partial',
      updated_at: '2026-07-23T00:00:00.000Z',
    })

    const action = await resolveAgentEffectApprovalAction({
      toolName: 'resolve_partial_video',
      operationKey: 'accept_partial_stitch',
      args: { content_output_id: 'out-1', action: 'accept_partial', confirm: true },
      task,
      client: client as never,
    })

    expect(action.actionType).toBe('resolve_partial_video.accept_partial')
    expect(action.resourceVersions).toMatchObject({
      contentOutputId: 'out-1',
      contentOutputVersion: 5,
      videoStatus: 'partial',
    })
  })
})
