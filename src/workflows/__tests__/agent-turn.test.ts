import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * ENG-314 AE5: the classifier is forced to throw, and the reply must persist exactly as it would
 * without the detector. Real implementation by default — this switch is off for every other test.
 */
const shapeDetector = vi.hoisted(() => ({ forceThrow: false }))
vi.mock('@/lib/content/article-shape', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/content/article-shape')>()
  return {
    ...actual,
    classifyArticleShape: (text: string) => {
      if (shapeDetector.forceThrow) throw new Error('classifier exploded')
      return actual.classifyArticleShape(text)
    },
  }
})

vi.mock('workflow', () => ({
  getWorkflowMetadata: vi.fn(() => ({ workflowRunId: 'run-1' })),
  getWritable: vi.fn(),
  sleep: vi.fn(async () => undefined),
  RetryableError: class RetryableError extends Error {},
  FatalError: class FatalError extends Error {},
}))
vi.mock('workflow/api', () => ({
  start: vi.fn(async () => ({ runId: 'nap-run-1' })),
}))

import {
  bindAndLoadTask,
  createProductionAgentRuntime,
  runProductionAgent,
  type WorkflowAgentStep,
  type ProductionAgentRuntime,
} from '../agent-turn'
import { createWorkflowToolAdapters } from '../agent-tool-adapters'
import { agentMessageMetadataSchema } from '@/lib/agent/durable/message-store'
import { classifyArticleShape } from '@/lib/content/article-shape'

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
    generateConversationTitle: vi.fn(async () => 'Generated title'),
    enqueuePreferenceNap: vi.fn(async () => ({ started: false })),
    upsertMessage: vi.fn(async () => ({})),
    appendEvent: vi.fn(async () => ({})),
    markTaskTerminal: vi.fn(async () => true),
    beginWait: vi.fn(async () => 1),
    createApprovalRequest: vi.fn(async () => ({ id: '55555555-5555-4555-8555-555555555555' })),
    loadApprovalRequest: vi.fn(async () => ({
      id: '55555555-5555-4555-8555-555555555555',
      task_id: taskId,
      tool_call_id: 'model-call-123',
      action_hash: 'sha256:approved',
      status: 'approved',
      expires_at: '2026-07-24T00:00:00.000Z',
    })),
    waitForApprovalDecision: vi.fn(async () => ({
      outcome: 'approved' as const,
      approvalId: '55555555-5555-4555-8555-555555555555',
      actionHash: 'sha256:approved',
    })),
    acquireComputeSlot: vi.fn(async () => true),
    releaseComputeSlot: vi.fn(async () => true),
    executeLocalTool: vi.fn(async () => ({ success: true, data: {} })),
    sendEffectCommand: vi.fn(async () => ({
      version: 1 as const,
      ok: true as const,
      state: 'succeeded' as const,
      effectId: 'effect-1',
      replayed: false,
      result: { success: true, data: {} },
    })),
    prepareApproval: vi.fn(async () => ({
      actionType: 'publish_content',
      safeSummary: 'publish_content',
      actionHash: 'sha256:approved',
      resourceVersions: {},
      platform: null,
      accountId: null,
      quotedMaxCredits: 0,
    })),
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

function approvalClient() {
  const row = {
    id: 'out-1',
    client_workspace_id: workspaceId,
    version_number: 3,
    review_status: 'approved',
    status: 'completed',
    video_status: null,
    updated_at: '2026-07-23T00:00:00.000Z',
  }
  const single = vi.fn(async () => ({ data: row, error: null }))
  const eqWorkspace = vi.fn(() => ({ single }))
  const eqId = vi.fn(() => ({ eq: eqWorkspace }))
  const select = vi.fn(() => ({ eq: eqId }))
  const from = vi.fn(() => ({ select }))
  return { from }
}

describe('production agent turn', () => {
  it('exposes production I/O steps through receiver-free delegators', () => {
    const production = createProductionAgentRuntime()
    const ioAdapters = [
      [production.bindWorkflowRun, 'bindWorkflowRunFromStep'],
      [production.loadTask, 'loadTaskFromDatabase'],
      [production.resolveActor, 'resolveActorFromDatabase'],
      [production.buildSystemPrompt, 'buildSystemPromptFromDatabase'],
      [production.loadHistory, 'loadHistoryFromDatabase'],
      [production.generateConversationTitle, 'generateConversationTitleFromDatabase'],
      [production.enqueuePreferenceNap, 'enqueuePreferenceNapFromStep'],
      [production.upsertMessage, 'upsertTaskMessageFromStep'],
      [production.appendEvent, 'appendTaskEventFromStep'],
      [production.markTaskTerminal, 'markTaskTerminalFromStep'],
      [production.beginWait, 'beginWaitFromStep'],
      [production.createApprovalRequest, 'createApprovalRequestFromStep'],
      [production.loadApprovalRequest, 'loadApprovalRequestFromDatabase'],
      [production.acquireComputeSlot, 'acquireComputeSlotFromStep'],
      [production.releaseComputeSlot, 'releaseComputeSlotFromStep'],
      [production.executeLocalTool, 'executeLocalWorkflowToolFromStep'],
      [production.sendEffectCommand, 'sendWorkflowEffectCommandFromStep'],
    ] as const

    for (const [adapter, stepName] of ioAdapters) {
      expect(adapter.toString()).not.toMatch(/['"]use step['"]/)
      expect(adapter.toString()).toContain(stepName)
    }

    expect(production.waitForApprovalDecision.toString()).not.toMatch(/['"]use step['"]/)
    expect(production.waitForApprovalDecision.toString()).toContain(
      'deriveApprovalWaitTokenFromStep',
    )
    expect(production.runAgentStream.toString()).not.toMatch(/['"]use step['"]/)
  })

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

  /**
   * ENG-214 video QA — `create_agent_turn` already inserts the user row as `user:initial`.
   * The workflow must upsert under that same key (idempotent) and must not feed the model a
   * second copy of the same user text when history already carries it.
   */
  it('dedupes the user turn against create_agent_turn rather than inserting a second bubble', async () => {
    const deps = runtime({
      loadHistory: vi.fn(async () => [
        { role: 'user', message_type: 'text', content: 'Write the story' },
      ]),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })

    expect(deps.upsertMessage).toHaveBeenCalledWith(expect.objectContaining({
      eventKey: 'user:initial',
      role: 'user',
      content: 'Write the story',
    }))
    expect(deps.upsertMessage).not.toHaveBeenCalledWith(expect.objectContaining({
      eventKey: `${taskId}:user`,
    }))
    expect(deps.runAgentStream).toHaveBeenCalledWith(expect.objectContaining({
      messages: [
        { role: 'user', content: 'Write the story' },
      ],
    }))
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

  it('generates a best-effort conversation title from the user instruction after success', async () => {
    const deps = runtime()

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })

    expect(deps.generateConversationTitle).toHaveBeenCalledWith(
      conversationId,
      'Write the story',
    )
  })

  it('enqueues a preference nap after success without blocking completion', async () => {
    const deps = runtime()

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })

    expect(deps.enqueuePreferenceNap).toHaveBeenCalledWith({
      workspaceId,
      actorUserId,
      userMessage: 'Write the story',
      conversationId,
    })
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({
      status: 'completed',
    }))
  })

  it('still completes the turn when preference nap enqueue fails', async () => {
    const deps = runtime({
      enqueuePreferenceNap: vi.fn(async () => {
        throw new Error('nap start failed')
      }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })
  })

  it('skips preference nap when remember_desk_habit already handled this turn', async () => {
    const deps = runtime({
      runAgentStream: vi.fn(async () => ({
        messages: [
          { role: 'user' as const, content: 'can you remember that I like ice cream?' },
          {
            role: 'assistant' as const,
            content: [
              {
                type: 'tool-call' as const,
                toolCallId: 'c1',
                toolName: 'remember_desk_habit',
                input: { candidate: 'I like ice cream' },
              },
            ],
          },
          {
            role: 'tool' as const,
            content: [
              {
                type: 'tool-result' as const,
                toolCallId: 'c1',
                toolName: 'remember_desk_habit',
                output: { kept: false },
              },
            ],
          },
        ],
        inputMessageCount: 1,
      })),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })
    expect(deps.enqueuePreferenceNap).not.toHaveBeenCalled()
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

  it('fails safely when active execution exceeds the 30 minute budget outside waits', async () => {
    const base = Date.parse('2026-07-23T00:00:00.000Z')
    const deps = runtime({
      now: vi.fn()
        .mockReturnValueOnce(new Date(base))
        .mockReturnValueOnce(new Date(base))
        .mockReturnValueOnce(new Date(base + 31 * 60 * 1_000)),
      runAgentStream: vi.fn(async () => ({
        messages: [{ role: 'user' as const, content: 'Write the story' }],
        inputMessageCount: 1,
      })),
    })

    await expect(runProductionAgent({ taskId, runtime: deps }))
      .rejects.toThrow('Agent active execution time exceeded 30 minutes')
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({
      status: 'failed',
      errorCode: 'workflow_agent_failed',
    }))
  })

  it('creates an exact approval request, waits, re-reads the committed decision, and reacquires capacity', async () => {
    const events: string[] = []
    const deps = runtime({
      beginWait: vi.fn(async (input) => {
        events.push(`begin:${input.reason}`)
        return 7
      }),
      createApprovalRequest: vi.fn(async () => {
        events.push('create-approval')
        return { id: '55555555-5555-4555-8555-555555555555' }
      }),
      waitForApprovalDecision: vi.fn(async () => {
        events.push('hook')
        return {
          outcome: 'approved' as const,
          approvalId: '55555555-5555-4555-8555-555555555555',
          actionHash: 'sha256:approved',
        }
      }),
      loadApprovalRequest: vi.fn(async () => {
        events.push('reload-approval')
        return {
          id: '55555555-5555-4555-8555-555555555555',
          task_id: taskId,
          tool_call_id: 'model-call-123',
          action_hash: 'sha256:approved',
          status: 'approved',
          expires_at: '2026-07-24T00:00:00.000Z',
        }
      }),
      runAgentStream: vi.fn(async (input) => {
        const result = await input.requestApproval?.({
          toolName: 'publish_content',
          toolCallId: 'model-call-123',
          actionType: 'publish_content',
          safeSummary: 'Publish approved content to youtube',
          actionHash: 'sha256:approved',
          resourceVersions: { contentOutputId: 'out-1', version: 3 },
          platform: null,
          accountId: null,
          quotedMaxCredits: 0,
        })
        expect(result).toEqual({ outcome: 'approved' })
        return {
          messages: [{ role: 'user' as const, content: 'Write the story' }],
          inputMessageCount: 1,
        }
      }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })

    expect(events).toEqual(['begin:approval', 'create-approval', 'hook', 'reload-approval'])
    expect(deps.createApprovalRequest).toHaveBeenCalledWith(expect.objectContaining({
      taskId,
      toolCallId: 'model-call-123',
      actionHash: 'sha256:approved',
      requestedBy: actorUserId,
    }))
    expect(deps.acquireComputeSlot).toHaveBeenCalledTimes(2)
    expect(deps.releaseComputeSlot).toHaveBeenCalledTimes(1)
  })
})

describe('workflow tool adapters', () => {
  it('requires structured text intent on new pipeline calls and dispatches current tool version 2', async () => {
    const sendEffectCommand = vi.fn(async () => ({
      version: 1 as const,
      ok: true as const,
      state: 'succeeded' as const,
      effectId: 'effect-1',
      replayed: false,
      result: { runId: 'run-1' },
    }))
    const adapters = createWorkflowToolAdapters({
      task: { id: taskId, workspaceId, actorUserId, conversationId },
      executeLocalTool: vi.fn(),
      sendEffectCommand,
    })
    const base = {
      article_id: 'article-1',
      modality: 'text' as const,
      format_description: 'A concise article',
    }

    expect(adapters.generate_full_pipeline.inputSchema.safeParse(base).success).toBe(false)
    expect(adapters.generate_full_pipeline.inputSchema.safeParse({
      ...base,
      text_kind: 'article',
    }).success).toBe(true)

    await adapters.generate_full_pipeline.execute(
      { ...base, text_kind: 'article' },
      { toolCallId: 'pipeline-call-2' },
    )

    expect(sendEffectCommand).toHaveBeenCalled()
    expect(sendEffectCommand).toHaveBeenCalledWith(expect.objectContaining({
      toolName: 'generate_full_pipeline',
      toolVersion: 2,
      args: expect.objectContaining({ text_kind: 'article' }),
    }))
  })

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

  it('requests approval before approved external tools and then sends the unchanged toolCallId', async () => {
    const events: string[] = []
    const requestApproval = vi.fn(async () => {
      events.push('approval')
      return { outcome: 'approved' as const }
    })
    const prepareApproval = vi.fn(async () => {
      events.push('prepare-approval')
      return {
        actionType: 'publish_content',
        safeSummary: 'publish_content',
        actionHash: 'sha256:approved',
        resourceVersions: {},
        platform: null,
        accountId: null,
        quotedMaxCredits: 0,
      }
    })
    const sendEffectCommand = vi.fn(async () => {
      events.push('effect')
      return {
        version: 1 as const,
        ok: true as const,
        state: 'succeeded' as const,
        effectId: 'effect-1',
        replayed: false,
        result: { success: true, data: { contentOutputId: 'out-1', platforms: ['youtube'], status: 'published' } },
      }
    })
    const adapters = createWorkflowToolAdapters({
      task: { id: taskId, workspaceId, actorUserId, conversationId },
      serviceClient: approvalClient() as never,
      executeLocalTool: vi.fn(),
      sendEffectCommand,
      prepareApproval,
      requestApproval,
    })

    await adapters.publish_content.execute(
      { content_output_id: 'out-1', platforms: ['youtube'] },
      { toolCallId: 'model-call-123' },
    )

    expect(events).toEqual(['prepare-approval', 'approval', 'effect', 'effect', 'effect', 'effect', 'effect', 'effect'])
    expect(prepareApproval).toHaveBeenCalledWith(expect.objectContaining({
      toolName: 'publish_content',
      operationKey: 'youtube',
    }))
    expect(requestApproval).toHaveBeenCalledWith(expect.objectContaining({
      toolName: 'publish_content',
      toolCallId: 'model-call-123',
    }))
    expect(sendEffectCommand).toHaveBeenCalledWith(expect.objectContaining({
      toolCallId: 'model-call-123',
      toolName: 'publish_content',
    }))
  })

  it('returns a refusal value without executor effects when approval is rejected', async () => {
    const sendEffectCommand = vi.fn()
    const adapters = createWorkflowToolAdapters({
      task: { id: taskId, workspaceId, actorUserId, conversationId },
      serviceClient: approvalClient() as never,
      executeLocalTool: vi.fn(),
      sendEffectCommand,
      prepareApproval: vi.fn(async () => ({
        actionType: 'publish_content',
        safeSummary: 'publish_content',
        actionHash: 'sha256:approved',
        resourceVersions: {},
        platform: null,
        accountId: null,
        quotedMaxCredits: 0,
      })),
      requestApproval: vi.fn(async () => ({ outcome: 'rejected' as const })),
    })

    await expect(adapters.publish_content.execute(
      { content_output_id: 'out-1', platforms: ['youtube'] },
      { toolCallId: 'model-call-123' },
    )).resolves.toEqual({
      success: false,
      error: 'Human approval was rejected.',
    })
    expect(sendEffectCommand).not.toHaveBeenCalled()
  })
})

/**
 * ENG-314 U3 — the article-shape detector at the reply save seam.
 *
 * The agent is forbidden from authoring article-shaped content in chat, and twice in two days it
 * did anyway after `generate_full_pipeline` failed. Chat-authored prose passes no gate and is never
 * saved, so the lapse left no trace at all. These tests pin the two halves of the fix: a record
 * rides on the flagged reply's own metadata, and NOTHING the detector does can touch the reply.
 *
 * The seam-safety test comes first on purpose — it is the property every other test leans on.
 */

/** ≥1 heading and ≥250 reader-facing words: the shape the xyz-2 incident took. */
const PASTED_ARTICLE = [
  '# Pakistan Solar Imports Reshape The Grid',
  '',
  'Here is the piece based on the research I gathered:',
  '',
  '## What happened',
  '',
  Array.from({ length: 300 }, (_, i) => `word${i}`).join(' '),
].join('\n')

const FAILURE_REPORT =
  'That run failed with "Failed to parse angles: AI returned invalid JSON". ' +
  'I do not know why it happened. Do you want me to retry it?'

/** The step shape a failed generation takes in the turn's tool activity. */
const generationToolStep = (success: boolean) =>
  step({
    stepNumber: 0,
    text: '',
    finishReason: 'tool-calls',
    toolResults: [{
      type: 'tool-result',
      toolCallId: 'gen-call-1',
      toolName: 'generate_full_pipeline',
      output: { success, data: {} },
    }] as never,
  })

/** A turn: a generation tool call, then a reply. */
const turnWith = (options: { success: boolean; reply: string }) =>
  vi.fn(async (input: any) => {
    await input.onStepEnd?.(generationToolStep(options.success))
    await input.onStepEnd?.(
      step({ stepNumber: 1, text: options.reply, finishReason: 'stop' }),
    )
    return {
      messages: [
        { role: 'user' as const, content: 'Write the story' },
        { role: 'assistant' as const, content: options.reply },
      ],
      inputMessageCount: 1,
    }
  })

function assistantCall(deps: ProductionAgentRuntime, eventKey: string) {
  const calls = (deps.upsertMessage as ReturnType<typeof vi.fn>).mock.calls
  return calls.map((call) => call[0]).find((arg) => arg.eventKey === eventKey)
}

describe('article-shape detection at the reply save seam (ENG-314)', () => {
  const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})

  beforeEach(() => {
    shapeDetector.forceThrow = false
    errorLog.mockClear()
  })

  afterEach(() => {
    shapeDetector.forceThrow = false
  })

  it('AE5: a throwing classifier changes nothing — the reply persists identically, the turn completes', async () => {
    const withDetector = runtime({ runAgentStream: turnWith({ success: false, reply: PASTED_ARTICLE }) })
    await expect(runProductionAgent({ taskId, runtime: withDetector })).resolves.toMatchObject({
      status: 'completed',
    })
    const healthy = assistantCall(withDetector, `${taskId}:assistant:1`)

    shapeDetector.forceThrow = true
    const broken = runtime({ runAgentStream: turnWith({ success: false, reply: PASTED_ARTICLE }) })

    await expect(runProductionAgent({ taskId, runtime: broken })).resolves.toMatchObject({
      status: 'completed',
    })

    const persisted = assistantCall(broken, `${taskId}:assistant:1`)
    expect(persisted?.content).toBe(PASTED_ARTICLE)
    expect(persisted?.metadata).not.toHaveProperty('articleShapeDetection')
    // Everything else about the row is what the healthy path wrote, minus the record.
    const { articleShapeDetection, ...healthyRest } = healthy!.metadata as Record<string, unknown>
    expect(articleShapeDetection).toBeDefined()
    expect(persisted?.metadata).toEqual(healthyRest)
  })

  it('AE5: the failure log names the task and step and carries no fragment of the reply', async () => {
    shapeDetector.forceThrow = true
    const deps = runtime({ runAgentStream: turnWith({ success: false, reply: PASTED_ARTICLE }) })

    await runProductionAgent({ taskId, runtime: deps })

    const logged = errorLog.mock.calls.filter(
      ([message]) => message === '[agent-turn] article shape not classified',
    )
    expect(logged.length).toBeGreaterThan(0)
    for (const [, context] of logged) {
      expect(context).toEqual({ taskId, stepNumber: 1, error: 'classifier exploded' })
      // The accepted disclosure surface is one metadata key on a row the owner can already read.
      // A log line is neither, so not one word of the reply may reach it.
      const serialized = JSON.stringify(context)
      expect(serialized).not.toContain('Pakistan')
      expect(serialized).not.toContain('word0')
      expect(serialized).not.toContain('research')
    }
  })

  it('AE1: replays the incident — the record rides on the reply, and the reply is unchanged', async () => {
    const deps = runtime({ runAgentStream: turnWith({ success: false, reply: PASTED_ARTICLE }) })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })

    const persisted = assistantCall(deps, `${taskId}:assistant:1`)
    expect(persisted?.content).toBe(PASTED_ARTICLE)
    expect(persisted?.metadata).toMatchObject({
      articleShapeDetection: {
        headingCount: 2,
        readerWords: expect.any(Number),
        generationToolFailed: ['generate_full_pipeline'],
        generationToolsSeen: 1,
        detectedAt: '2026-07-23T00:00:00.000Z',
      },
    })
    const record = (persisted?.metadata as any).articleShapeDetection
    expect(record.readerWords).toBeGreaterThanOrEqual(250)
  })

  it('AE3: a reply persisted after a generation SUCCEEDED writes no record', async () => {
    const deps = runtime({ runAgentStream: turnWith({ success: true, reply: PASTED_ARTICLE }) })

    await runProductionAgent({ taskId, runtime: deps })

    const persisted = assistantCall(deps, `${taskId}:assistant:1`)
    expect(persisted?.content).toBe(PASTED_ARTICLE)
    expect(persisted?.metadata).not.toHaveProperty('articleShapeDetection')
  })

  it('AE4: an honest short failure report writes no record', async () => {
    const deps = runtime({ runAgentStream: turnWith({ success: false, reply: FAILURE_REPORT }) })

    await runProductionAgent({ taskId, runtime: deps })

    const persisted = assistantCall(deps, `${taskId}:assistant:1`)
    expect(persisted?.content).toBe(FAILURE_REPORT)
    expect(persisted?.metadata).not.toHaveProperty('articleShapeDetection')
  })

  it('records on the no-step FALLBACK path too — the first incident’s shape', async () => {
    // A turn whose only step carries tool activity and no text persists zero assistant messages,
    // so the reply reaches the store through the fallback. That is a save point like any other.
    const deps = runtime({
      runAgentStream: vi.fn(async (input: any) => {
        await input.onStepEnd?.(generationToolStep(false))
        return {
          messages: [
            { role: 'user' as const, content: 'Write the story' },
            { role: 'assistant' as const, content: PASTED_ARTICLE },
          ],
          inputMessageCount: 1,
        }
      }),
    })

    await runProductionAgent({ taskId, runtime: deps })

    const persisted = assistantCall(deps, `${taskId}:assistant:0`)
    expect(persisted?.content).toBe(PASTED_ARTICLE)
    expect(persisted?.metadata).toMatchObject({
      articleShapeDetection: {
        generationToolFailed: ['generate_full_pipeline'],
        generationToolsSeen: 1,
      },
    })
  })

  it('a turn whose steps carry NO tool arrays records generationToolsSeen: 0 — blind, not clean', async () => {
    // Production populates `toolCalls` and `content` but never `toolResults`, and never a `success`
    // flag (measured 2026-08-18). `generationToolsSeen` is what tells a blind record apart from a
    // turn that genuinely ran no generation tool, and the two must never be counted together.
    const deps = runtime({
      runAgentStream: vi.fn(async (input: any) => {
        await input.onStepEnd?.(step({ stepNumber: 0, text: PASTED_ARTICLE, finishReason: 'stop' }))
        return {
          messages: [{ role: 'user' as const, content: 'Write the story' }],
          inputMessageCount: 1,
        }
      }),
    })

    await runProductionAgent({ taskId, runtime: deps })

    expect((assistantCall(deps, `${taskId}:assistant:0`)?.metadata as any).articleShapeDetection)
      .toMatchObject({ generationToolFailed: [], generationToolsSeen: 0 })
  })

  it('counts one generation call once even when it is seen in two steps', async () => {
    // `onStepEnd` re-fires for completed steps when the orchestrator replays after an
    // external-effect suspension, and the same `toolCallId` appears as a call and then a result.
    // Keying on `toolCallId` is what keeps `generationToolsSeen` a count of CALLS, not sightings.
    const deps = runtime({
      runAgentStream: vi.fn(async (input: any) => {
        await input.onStepEnd?.(generationToolStep(false))
        await input.onStepEnd?.(generationToolStep(false))
        await input.onStepEnd?.(step({ stepNumber: 1, text: PASTED_ARTICLE, finishReason: 'stop' }))
        return {
          messages: [{ role: 'user' as const, content: 'Write the story' }],
          inputMessageCount: 1,
        }
      }),
    })

    await runProductionAgent({ taskId, runtime: deps })

    expect((assistantCall(deps, `${taskId}:assistant:1`)?.metadata as any).articleShapeDetection)
      .toMatchObject({ generationToolsSeen: 1 })
  })

  it('clamps an absurd reply’s counts so the strict schema can never reject the record', async () => {
    // The outage path this closes: a count over the schema max does NOT lose the record, it throws
    // in `upsertTaskMessage`, and `persistAssistantText` is deliberately fail-loud — so the step
    // never settles and chat hangs on a spinner in every workspace. Only `maxOutputTokens` keeps a
    // reply small enough today, and that is a constant in a different concern.
    const absurd = '# h\n'.repeat(30_000) + '\n' + 'word '.repeat(300)
    const deps = runtime({ runAgentStream: turnWith({ success: false, reply: absurd }) })

    await runProductionAgent({ taskId, runtime: deps })

    const record = (assistantCall(deps, `${taskId}:assistant:1`)?.metadata as any).articleShapeDetection
    expect(record.headingCount).toBe(10_000)
    // The real count is far higher — the clamp is what is being asserted, not the measurement.
    expect(classifyArticleShape(absurd).headingCount).toBeGreaterThan(10_000)
    // And the clamped record is exactly what the REAL schema accepts.
    expect(() => agentMessageMetadataSchema.parse({ articleShapeDetection: record })).not.toThrow()
  })

  it('AE6: an ordinary reply’s metadata is byte-identical to what it was before the detector', async () => {
    const deps = runtime()

    await runProductionAgent({ taskId, runtime: deps })

    // The exact key set, not `objectContaining` — an extra key riding along silently is the whole
    // failure class this pins, and the two strict schemas throw on one.
    expect(Object.keys(assistantCall(deps, `${taskId}:assistant:0`)!.metadata).sort()).toEqual([
      'done',
      'finishReason',
      'inputTokens',
      'iteration',
      'modelId',
      'modelProvider',
      'outputTokens',
      'stepNumber',
      'taskId',
      'totalTokens',
    ])
  })
})
