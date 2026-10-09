import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(async () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { execution_profile: 'workspace' }, error: null }) }) }) }) })),
}))

import { assertTaskNotCancelling } from '@/lib/agent/durable/cancellation'
import type { WaitResumeStore } from '@/lib/agent/durable/waits'
import { resumeApprovalAfterDecision } from '@/lib/agent/durable/waits'
import { getAgentToolRegistration } from '@/lib/agent/tool-registry'
import {
  createWorkflowToolAdapters,
  type SendWorkflowEffectCommand,
} from '@/workflows/agent-tool-adapters'

const task = {
  id: '11111111-1111-4111-8111-111111111111',
  workspaceId: '22222222-2222-4222-8222-222222222222',
  actorUserId: '33333333-3333-4333-8333-333333333333',
  conversationId: '44444444-4444-4444-8444-444444444444',
}

describe('WorkflowAgent production runtime fake-provider E2E', () => {
  it('runs a read tool in the control plane without touching the effect executor', async () => {
    const executeLocalTool = vi.fn(async () => ({
      success: true,
      data: { stats: {}, recentContent: [] },
    }))
    const sendEffectCommand = vi.fn()
    const adapters = createWorkflowToolAdapters({ task, executeLocalTool, sendEffectCommand })

    await expect(adapters.get_workspace_status.execute({}, { toolCallId: 'read-1' }))
      .resolves.toMatchObject({ success: true })

    expect(executeLocalTool).toHaveBeenCalledWith(expect.objectContaining({
      taskId: task.id,
      toolName: 'get_workspace_status',
      workspaceId: task.workspaceId,
      actorUserId: task.actorUserId,
    }))
    expect(sendEffectCommand).not.toHaveBeenCalled()
  })

  it('survives a >300 second submitted-effect wait and observes the same paid command', async () => {
    const providerSubmissions = new Set<string>()
    const simulatedSleeps: number[] = []
    const sendEffectCommand: SendWorkflowEffectCommand = vi.fn(async (command) => {
      const key = `${command.taskId}:${command.toolCallId}:${command.toolName}:${command.operationKey}`
      if (command.operationKey === 'queue_decomposition' && !providerSubmissions.has(key)) {
        providerSubmissions.add(key)
        return {
          version: 1 as const,
          ok: true as const,
          state: 'submitted' as const,
          effectId: 'effect-render',
          replayed: false,
        }
      }
      return {
        version: 1 as const,
        ok: true as const,
        state: 'succeeded' as const,
        effectId: 'effect-render',
        replayed: true,
        result: { success: true, data: { contentOutputId: 'content-1', status: 'rendered' } },
      }
    })
    const waitForSubmittedEffect = vi.fn(async () => {
      simulatedSleeps.push(301_000)
    })
    const adapters = createWorkflowToolAdapters({ task, sendEffectCommand, waitForSubmittedEffect })

    // ENG-1217 — was render_video (now hidden with the dropped agent video); any offered async tool
    // exercises the same submitted → wait → re-observe path.
    await expect(adapters.decompose_carousel_image.execute(
      { content_output_id: 'content-1', variant_id: '00000000-0000-4000-8000-000000000001', slide_number: 1 },
      { toolCallId: 'paid-1' },
    )).resolves.toMatchObject({ success: true })

    expect(waitForSubmittedEffect).toHaveBeenCalledWith(expect.objectContaining({
      effectId: 'effect-render',
      taskId: task.id,
      toolName: 'decompose_carousel_image',
      operationKey: 'queue_decomposition',
    }))
    expect(simulatedSleeps).toEqual([301_000])
    expect(providerSubmissions).toHaveLength(1)
  })

  it('resumes an exact approval wake with the private token derived server-side only', async () => {
    const previousSecret = process.env.AGENT_WAIT_TOKEN_SECRET
    process.env.AGENT_WAIT_TOKEN_SECRET = 'test-wait-token-secret'
    const resumeHook = vi.fn(async () => ({ ok: true }))
    const store: WaitResumeStore = {
      decideApproval: vi.fn(async () => ({ wait_sequence: 7 })),
      recordApprovalResumeAttempt: vi.fn(async () => ({})),
      recordTaskInput: vi.fn(async () => ({})),
      recordInputResumeAttempt: vi.fn(async () => ({})),
    }

    try {
      await expect(resumeApprovalAfterDecision({
        store,
        resumeHook,
        waitSequence: 7,
        decision: {
          workspaceId: task.workspaceId,
          taskId: task.id,
          approvalId: 'approval-1',
          toolCallId: 'approve-call-1',
          decidedBy: '55555555-5555-4555-8555-555555555555',
          decision: 'approved',
          actionHash: 'hash-1',
        },
      })).resolves.toEqual({
        outcome: 'approved',
        approvalId: 'approval-1',
        actionHash: 'hash-1',
      })
    } finally {
      if (previousSecret === undefined) {
        delete process.env.AGENT_WAIT_TOKEN_SECRET
      } else {
        process.env.AGENT_WAIT_TOKEN_SECRET = previousSecret
      }
    }

    const [token, payload] = (resumeHook.mock.calls as unknown as Array<[string, unknown]>)[0] ?? []
    expect(token).toEqual(expect.any(String))
    expect(token).not.toContain(task.id)
    expect(token).not.toContain('approval')
    expect(payload).toEqual(expect.not.objectContaining({ hookToken: expect.anything() }))
    expect(store.recordApprovalResumeAttempt).toHaveBeenCalledWith('approval-1', { succeeded: true })
  })

  it('rejects late callbacks after cancellation has been requested', () => {
    expect(() => assertTaskNotCancelling({
      status: 'running',
      cancelRequestedAt: '2026-07-23T00:00:00.000Z',
    })).toThrow('Agent task is cancelling')
  })

  it('keeps controlled multi-platform publish behind exact approval and per-platform operations', () => {
    const publish = getAgentToolRegistration('publish_content')

    expect(publish).toMatchObject({
      executionClass: 'external_effect',
      approval: 'publish_exact_action',
    })
    expect(publish?.operationKeys).toEqual([
      'youtube',
      'tiktok',
      'facebook',
      'instagram',
      'linkedin',
      'x',
    ])
  })
})
