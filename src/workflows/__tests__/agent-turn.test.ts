import { describe, expect, it, vi } from 'vitest'

vi.mock('workflow', () => ({
  getWorkflowMetadata: vi.fn(() => ({ workflowRunId: 'run-1' })),
  getWritable: vi.fn(),
  sleep: vi.fn(async () => undefined),
}))

import {
  bindAndLoadTask,
  runProductionAgent,
  type WorkflowAgentStep,
  type ProductionAgentRuntime,
} from '../agent-turn'
import { createWorkflowToolAdapters } from '../agent-tool-adapters'

const taskId = '11111111-1111-4111-8111-111111111111'
const workspaceId = '22222222-2222-4222-8222-222222222222'
const actorUserId = '33333333-3333-4333-8333-333333333333'
const conversationId = '44444444-4444-4444-8444-444444444444'

function runtime(overrides: Partial<ProductionAgentRuntime> = {}): ProductionAgentRuntime {
  return {
    bindWorkflowRun: vi.fn(async () => ({ won: true, runId: 'run-1' })),
    loadTask: vi.fn(async () => ({
      id: taskId,
      workspaceId,
      actorUserId,
      conversationId,
      input: { message: 'Write the story' },
      status: 'dispatching',
    })),
    resolveActor: vi.fn(async () => ({ ok: true as const })),
    buildSystemPrompt: vi.fn(async () => 'System prompt'),
    loadHistory: vi.fn(async () => []),
    upsertMessage: vi.fn(async () => ({})),
    appendEvent: vi.fn(async () => ({})),
    markTaskTerminal: vi.fn(async () => true),
    beginWait: vi.fn(async () => 1),
    acquireComputeSlot: vi.fn(async () => true),
    releaseComputeSlot: vi.fn(async () => true),
    runAgentStream: vi.fn(async (input) => {
      await input.onStepEnd?.(
        step({
          stepNumber: 0,
          text: 'Done',
          finishReason: 'stop',
          usage: {
            inputTokens: 10,
            inputTokenDetails: { noCacheTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
            outputTokens: 4,
            outputTokenDetails: { textTokens: 4, reasoningTokens: 0 },
            totalTokens: 14,
          },
        }),
      )
      return {
        messages: [
          { role: 'user' as const, content: 'Write the story' },
          { role: 'assistant' as const, content: 'Done' },
        ],
        inputMessageCount: 1,
      }
    }),
    now: vi.fn(() => new Date('2026-07-23T00:00:00.000Z')),
    ...overrides,
  }
}

function step(overrides: Partial<WorkflowAgentStep> = {}): WorkflowAgentStep {
  return {
    stepNumber: 0,
    text: '',
    finishReason: 'stop',
    model: { provider: 'openrouter', modelId: 'anthropic/claude-sonnet-4.5' },
    usage: {
      inputTokens: undefined,
      inputTokenDetails: {
        noCacheTokens: undefined,
        cacheReadTokens: undefined,
        cacheWriteTokens: undefined,
      },
      outputTokens: undefined,
      outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
      totalTokens: undefined,
    },
    toolResults: [],
    ...overrides,
  }
}

describe('production agent turn', () => {
  it('binds by task id only and returns duplicate_start before loading context', async () => {
    const deps = runtime({
      bindWorkflowRun: vi.fn(async () => ({ won: false, runId: 'winner' })),
    })

    await expect(bindAndLoadTask(taskId, 'loser', deps)).resolves.toEqual({
      won: false,
      runId: 'winner',
    })

    expect(deps.loadTask).not.toHaveBeenCalled()
  })

  it('fails before model execution when actor reauthorization is revoked', async () => {
    const deps = runtime({
      resolveActor: vi.fn(async () => ({ ok: false as const, reason: 'workspace_not_found' as const })),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).rejects.toThrow('Workspace access denied')
    expect(deps.runAgentStream).not.toHaveBeenCalled()
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }))
  })

  it('persists assistant output with stable event keys after the stream result', async () => {
    const deps = runtime()

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
      taskId,
    })

    expect(deps.upsertMessage).toHaveBeenCalledWith(expect.objectContaining({
      eventKey: `${taskId}:assistant:0`,
      content: 'Done',
      metadata: expect.objectContaining({
        stepNumber: 0,
        inputTokens: 10,
        outputTokens: 4,
        totalTokens: 14,
      }),
    }))
    expect(deps.appendEvent).toHaveBeenCalledWith(expect.objectContaining({
      eventKey: `${taskId}:step:0:end`,
      eventType: 'agent_step_completed',
      metadata: expect.objectContaining({
        stepNumber: 0,
        finishReason: 'stop',
        modelProvider: 'openrouter',
      }),
    }))
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({
      status: 'completed',
    }))
  })

  it('persists tool step results with stable keys that include the original toolCallId', async () => {
    const deps = runtime({
      runAgentStream: vi.fn(async (input) => {
        await input.onStepEnd?.(
          step({
            stepNumber: 1,
            finishReason: 'tool-calls',
            toolResults: [{
              type: 'tool-result',
              toolCallId: 'model-call-123',
              toolName: 'research_topic',
              output: { success: true, data: { title: 'T' } },
            }] as never,
          }),
        )
        return {
          messages: [{ role: 'user' as const, content: 'Write the story' }],
          inputMessageCount: 1,
        }
      }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })

    expect(deps.appendEvent).toHaveBeenCalledWith(expect.objectContaining({
      eventKey: `${taskId}:step:1:end:tool:model-call-123`,
      eventType: 'tool_step_result',
      toolCallId: 'model-call-123',
      metadata: expect.objectContaining({
        toolName: 'research_topic',
        toolCallId: 'model-call-123',
        success: true,
      }),
    }))
  })

  it('releases active capacity for submitted external effects and reacquires before observing again', async () => {
    const deps = runtime({
      runAgentStream: vi.fn(async (input) => {
        await input.waitForSubmittedEffect?.({
          effectId: 'effect-1',
          taskId,
          toolCallId: 'model-call-123',
          toolName: 'render_video',
          operationKey: 'submit_render',
          attempt: 1,
        })
        return {
          messages: [{ role: 'user' as const, content: 'Write the story' }],
          inputMessageCount: 1,
        }
      }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })

    expect(deps.beginWait).toHaveBeenCalledWith({
      taskId,
      expectedStatus: 'running',
      reason: 'external_job',
      currentStage: 'render_video:submit_render',
    })
    expect(deps.acquireComputeSlot).toHaveBeenCalledTimes(2)
    expect(deps.releaseComputeSlot).toHaveBeenCalledTimes(1)
  })
})

describe('workflow tool adapters', () => {
  it('routes read/local tools to the in-process executor with durable identity', async () => {
    const executeLocalTool = vi.fn(async () => ({ success: true, data: { stats: {}, recentContent: [] } }))
    const adapters = createWorkflowToolAdapters({
      task: { id: taskId, workspaceId, actorUserId, conversationId },
      executeLocalTool,
      sendEffectCommand: vi.fn(),
    })

    await adapters.get_workspace_status.execute({}, { toolCallId: 'call-read' })

    expect(executeLocalTool).toHaveBeenCalledWith(expect.objectContaining({
      toolName: 'get_workspace_status',
      workspaceId,
      actorUserId,
    }))
  })

  it('routes external tools through the effect executor with the unchanged toolCallId', async () => {
    const sendEffectCommand = vi.fn(async () => ({
      version: 1 as const,
      ok: true as const,
      state: 'succeeded' as const,
      effectId: 'effect-1',
      replayed: false,
      result: { success: true, data: { article_id: 'a1', title: 'T', summary: 'S', source_count: 0, sources: [] } },
    }))
    const adapters = createWorkflowToolAdapters({
      task: { id: taskId, workspaceId, actorUserId, conversationId },
      executeLocalTool: vi.fn(),
      sendEffectCommand,
    })

    await adapters.research_topic.execute({ topic: 'energy policy' }, { toolCallId: 'model-call-123' })

    expect(sendEffectCommand).toHaveBeenCalledWith(expect.objectContaining({
      taskId,
      toolCallId: 'model-call-123',
      toolName: 'research_topic',
      operationKey: 'research',
    }))
  })

  it('waits and re-observes submitted external operations without changing the toolCallId', async () => {
    const waitForSubmittedEffect = vi.fn(async () => undefined)
    const sendEffectCommand = vi.fn()
      .mockResolvedValueOnce({
        version: 1 as const,
        ok: true as const,
        state: 'submitted' as const,
        effectId: 'effect-1',
        replayed: false,
      })
      .mockResolvedValueOnce({
        version: 1 as const,
        ok: true as const,
        state: 'succeeded' as const,
        effectId: 'effect-1',
        replayed: true,
        result: { success: true, data: { contentOutputId: 'out-1', status: 'submitted' } },
      })
      .mockResolvedValueOnce({
        version: 1 as const,
        ok: true as const,
        state: 'succeeded' as const,
        effectId: 'effect-1',
        replayed: true,
        result: { success: true, data: { contentOutputId: 'out-1', status: 'completed' } },
      })
    const adapters = createWorkflowToolAdapters({
      task: { id: taskId, workspaceId, actorUserId, conversationId },
      executeLocalTool: vi.fn(),
      sendEffectCommand,
      waitForSubmittedEffect,
    })

    await expect(adapters.render_video.execute(
      { content_output_id: 'out-1' },
      { toolCallId: 'model-call-123' },
    )).resolves.toEqual({ success: true, data: { contentOutputId: 'out-1', status: 'completed' } })

    expect(waitForSubmittedEffect).toHaveBeenCalledWith(expect.objectContaining({
      taskId,
      toolCallId: 'model-call-123',
      toolName: 'render_video',
      operationKey: 'submit_render',
    }))
    expect(sendEffectCommand).toHaveBeenNthCalledWith(2, expect.objectContaining({
      toolCallId: 'model-call-123',
      operationKey: 'submit_render',
    }))
    expect(sendEffectCommand).toHaveBeenNthCalledWith(3, expect.objectContaining({
      toolCallId: 'model-call-123',
      operationKey: 'observe_render',
    }))
  })
})
