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

import type { AgentEffectCommand } from '@/lib/agent/effects/command-contracts'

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
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(async () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { execution_profile: 'workspace' }, error: null }) }) }) }) })),
}))

import {
  bindAndLoadTask,
  COMPUTE_SLOT_TIMEOUT_MID_TURN_NOTICE,
  COMPUTE_SLOT_TIMEOUT_NOTICE,
  createProductionAgentRuntime,
  GREETING_FAST_PATH_INSTRUCTION,
  observeToolResults,
  runProductionAgent,
  observeSoleCompletions,
  stepRepliedAndCompleted,
  holdPieceToolsUntilAsked,
  carryOperatorAnswersIntoPipeline,
  QUESTIONS_FIRST_COMPLETION_HOLD,
  QUESTIONS_FIRST_HOLD,
  FORMAT_MISSING_HOLD,
  TOOLS_ALLOWED_BEFORE_THE_ASK,
  type WorkflowAgentStep,
  type ProductionAgentRuntime,
} from '../agent-turn'
import { createWorkflowToolAdapters } from '../agent-tool-adapters'
import { agentMessageMetadataSchema, GENERATION_TOOL_NAMES } from '@/lib/agent/durable/message-store'
import { AGENT_TOOL_REGISTRY } from '@/lib/agent/tool-registry'
import { agentTaskEventMetadataSchema } from '@/lib/agent/durable/task-event-store'
import { classifyArticleShape } from '@/lib/content/article-shape'
import { HEADLESS_DIRECTIVE } from '@/lib/automation/agent-runner'
import { buildNothingNewMessage } from '@/lib/ai/recency-window'

const taskId = '11111111-1111-4111-8111-111111111111'
const workspaceId = '22222222-2222-4222-8222-222222222222'
const actorUserId = '33333333-3333-4333-8333-333333333333'
const conversationId = '44444444-4444-4444-8444-444444444444'

function fatalError(message: string) {
  const error = new Error(message)
  error.name = 'FatalError'
  return error
}

function carouselCheckpointResult(operationKey: string) {
  if (
    operationKey === 'prepare'
    || operationKey === 'generate-angles'
    || operationKey === 'select-angle'
    || operationKey === 'build-storyboard'
  ) {
    return { runId: 'run-1' }
  }
  return { runId: 'run-1', contentOutputId: 'output-1' }
}

function carouselPipelineMock(failingOperation: string, error: Error) {
  return vi.fn(async (command: AgentEffectCommand) => {
    if (command.operationKey === failingOperation) throw error
    return {
      version: 1 as const,
      ok: true as const,
      state: 'succeeded' as const,
      effectId: 'effect-1',
      replayed: false,
      result: carouselCheckpointResult(command.operationKey),
    }
  })
}

function runtime(overrides: Partial<ProductionAgentRuntime> = {}): ProductionAgentRuntime {
  return {
    bindWorkflowRun: vi.fn(async () => ({ won: true, runId: 'run-1' })),
    loadTask: vi.fn(async () => ({
      id: taskId,
      triggerType: 'chat',
      workspaceId,
      actorUserId,
      conversationId,
      input: { message: 'Write the story' },
      status: 'dispatching',
    })),
    resolveActor: vi.fn(async () => ({ ok: true as const })),
    buildPreviewPrompt: vi.fn(async () => 'Preview prompt'),
    buildSystemPrompt: vi.fn(async () => ({
      prompt: 'System prompt',
      enabledTools: [],
    })),
    loadHistory: vi.fn(async () => []),
    loadPriorAttachments: vi.fn(async () => null),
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
    createQuestionSet: vi.fn(async () => ({ id: '66666666-6666-4666-8666-666666666666' })),
    closeQuestionSet: vi.fn(async () => ({})),
    loadTaskInput: vi.fn(async () => ({
      wait_sequence: 1,
      content: {
        message: 'The regulatory angle',
        answers: [{
          questionIndex: 0,
          source: 'option' as const,
          optionIndex: 0,
          answer: 'The regulatory angle',
        }],
      },
    })),
    releaseAskedUrls: vi.fn(async () => 0),
    waitForOperatorAnswers: vi.fn(async () => ({
      outcome: 'received' as const,
      inputId: '77777777-7777-4777-8777-777777777777',
    })),
    acquireComputeSlot: vi.fn(async () => true),
    releaseComputeSlot: vi.fn(async () => true),
    markWaitingForSlot: vi.fn(async () => true),
    settleCancellation: vi.fn(async () => ({ status: 'cancelled', refundedCredits: 0 })),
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
  it('persists the preview reset-required code before running the model', async () => {
    const deps = runtime({ buildPreviewPrompt: vi.fn(async () => { throw new Error('PREVIEW_SESSION_RESET_REQUIRED') }) })
    const task = (await deps.loadTask(taskId))!
    vi.mocked(deps.loadTask).mockResolvedValue({ ...task, executionProfile: 'mission_control_preview', previewSessionId: 'session', previewClientSlug: 'meranti-coffee' })
    await expect(runProductionAgent({ taskId, runtime: deps })).rejects.toThrow('PREVIEW_SESSION_RESET_REQUIRED')
    expect(deps.runAgentStream).not.toHaveBeenCalled()
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', errorCode: 'PREVIEW_SESSION_RESET_REQUIRED' }))
  })
  it('shares preview persistence and compute lifecycle while omitting production side behaviors', async () => {
    const deps = runtime()
    const task = (await deps.loadTask(taskId))!
    vi.mocked(deps.loadTask).mockResolvedValue({ ...task, executionProfile: 'mission_control_preview', previewSessionId: 'session', previewClientSlug: 'meranti-coffee', input: { message: 'Write the story', attachments: [{ path: 'private.png' }] } })
    await runProductionAgent({ taskId, runtime: deps })
    expect(deps.buildPreviewPrompt).toHaveBeenCalled()
    expect(deps.buildSystemPrompt).not.toHaveBeenCalled()
    expect(deps.loadHistory).toHaveBeenCalledWith(conversationId, 8)
    expect(deps.loadPriorAttachments).not.toHaveBeenCalled()
    expect(deps.generateConversationTitle).not.toHaveBeenCalled()
    expect(deps.enqueuePreferenceNap).not.toHaveBeenCalled()
    expect(deps.createApprovalRequest).not.toHaveBeenCalled()
    expect(deps.upsertMessage).toHaveBeenCalled()
    expect(deps.acquireComputeSlot).toHaveBeenCalled()
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({ status: 'completed' }))
    expect(deps.runAgentStream).toHaveBeenCalledWith(expect.objectContaining({ messages: [{ role: 'user', content: 'Write the story' }] }))
  })
  it('exposes production I/O steps through receiver-free delegators', () => {
    const production = createProductionAgentRuntime()
    const ioAdapters = [
      [production.bindWorkflowRun, 'bindWorkflowRunFromStep'],
      [production.loadTask, 'loadTaskFromDatabase'],
      [production.resolveActor, 'resolveActorFromDatabase'],
      [production.buildSystemPrompt, 'buildSystemPromptFromDatabase'],
      [production.loadHistory, 'loadHistoryFromDatabase'],
      [production.loadPriorAttachments, 'loadPriorAttachmentsFromDatabase'],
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
      [production.markWaitingForSlot, 'markWaitingForSlotFromStep'],
      [production.settleCancellation, 'settleTaskCancellationFromStep'],
      // ENG-892 — the local tool step, then (for a rejection) the learning step after it.
      [production.executeLocalTool, 'executeLocalWorkflowToolThenLearn'],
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
    expect(production.runAgentStream.toString()).not.toContain('loadOfferedWorkflowToolsFromStep')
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

  it('ENG-492: keeps the standing order on the model turn when history stored the stripped brief', async () => {
    const full = `Write the story\n\n${HEADLESS_DIRECTIVE}`
    const deps = runtime({
      loadTask: vi.fn(async () => ({
        id: taskId,
        workspaceId,
        actorUserId,
        conversationId,
        triggerType: 'automation',
        input: { message: full },
        status: 'dispatching',
      })),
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
    expect(deps.runAgentStream).toHaveBeenCalledWith(expect.objectContaining({
      messages: [
        { role: 'user', content: full },
      ],
    }))
  })

  /**
   * The prod failure this closes (Myco Sports, 2026-08-30, conversation 0d1ef204): turn one
   * attached an image, turn two said "make a carousel in this style" and attached nothing. The
   * path was never written to history, so the model invented one, the workspace guard refused it,
   * and the run died — then the agent regenerated WITHOUT the reference and called it that style.
   *
   * Asserting `attachmentsForTurn` in isolation would not have caught any of that: the bug was
   * that nothing ever ASKED for the earlier attachment. So assert the wiring — what actually
   * reaches the model.
   */
  it('carries an earlier attachment into a follow-up turn that attached nothing', async () => {
    const deps = runtime({
      loadPriorAttachments: vi.fn(async () => ({
        attachments: [{ path: 'agent-chat-attachments/ws-1/118560f0.png', name: 'image.png' }],
        uploadedAt: new Date().toISOString(),
      })),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })

    expect(deps.loadPriorAttachments).toHaveBeenCalledWith(conversationId, taskId)
    const sent = vi.mocked(deps.runAgentStream).mock.calls[0][0] as { messages: Array<{ content: unknown }> }
    const userTurn = String(sent.messages[sent.messages.length - 1].content)
    expect(userTurn).toContain('agent-chat-attachments/ws-1/118560f0.png')
    expect(userTurn).toMatch(/earlier in this conversation/i)
    // The operator did not attach anything to THIS message; the model must not say they did.
    expect(userTurn).toMatch(/did NOT attach anything to this message/i)
  })

  it('does NOT go looking for a prior attachment when this message brought its own', async () => {
    const deps = runtime({
      loadTask: vi.fn(async () => ({
        id: taskId,
        triggerType: 'chat',
        workspaceId,
        actorUserId,
        conversationId,
        input: {
          message: 'what does this say?',
          attachments: [{ path: 'agent-chat-attachments/ws-1/fresh.png' }],
        },
        status: 'dispatching',
      })),
    })

    await runProductionAgent({ taskId, runtime: deps })

    expect(deps.loadPriorAttachments).not.toHaveBeenCalled()
    const sent = vi.mocked(deps.runAgentStream).mock.calls[0][0] as { messages: Array<{ content: unknown }> }
    const userTurn = String(sent.messages[sent.messages.length - 1].content)
    expect(userTurn).toContain('agent-chat-attachments/ws-1/fresh.png')
    expect(userTurn).not.toMatch(/earlier in this conversation/i)
  })

  it('a turn with no attachment anywhere still sends a clean message', async () => {
    const deps = runtime()
    await runProductionAgent({ taskId, runtime: deps })
    const sent = vi.mocked(deps.runAgentStream).mock.calls[0][0] as { messages: Array<{ content: unknown }> }
    expect(sent.messages[sent.messages.length - 1].content).toBe('Write the story')
  })

  it('ENG-1260 — a greeting skips House Lens and sends no tools', async () => {
    const deps = runtime({
      loadTask: vi.fn(async () => ({
        id: taskId,
        triggerType: 'chat',
        workspaceId,
        actorUserId,
        conversationId,
        input: { message: 'hi' },
        status: 'dispatching',
      })),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })

    expect(deps.buildSystemPrompt).not.toHaveBeenCalled()
    expect(deps.upsertMessage).toHaveBeenCalledWith(expect.objectContaining({
      role: 'user',
      content: 'hi',
      conversationId,
    }))
    expect(deps.upsertMessage).toHaveBeenCalledWith(expect.objectContaining({
      role: 'agent',
      content: 'Done',
      conversationId,
    }))
    expect(deps.loadHistory).not.toHaveBeenCalled()
    expect(deps.loadPriorAttachments).not.toHaveBeenCalled()
    // Talk still takes a compute slot so the task leaves `dispatching`.
    expect(deps.acquireComputeSlot).toHaveBeenCalled()
    expect(deps.generateConversationTitle).not.toHaveBeenCalled()
    expect(deps.enqueuePreferenceNap).not.toHaveBeenCalled()
    expect(deps.runAgentStream).toHaveBeenCalledWith(expect.objectContaining({
      greetingFastPath: true,
      systemPrompt: GREETING_FAST_PATH_INSTRUCTION,
      enabledTools: [],
      userInstruction: 'hi',
      messages: [{ role: 'user', content: 'hi' }],
    }))
  })

  it.each([
    'who are you',
    'what are you',
    'what is 2+3',
  ])('ENG-1838 — %j skips the brand prompt and history, and still takes the turn slot', async (message) => {
    const deps = runtime({
      loadTask: vi.fn(async () => ({
        id: taskId,
        triggerType: 'chat',
        workspaceId,
        actorUserId,
        conversationId,
        input: { message },
        status: 'dispatching',
      })),
    })

    await runProductionAgent({ taskId, runtime: deps })

    expect(deps.resolveActor).toHaveBeenCalled()
    expect(deps.buildSystemPrompt).not.toHaveBeenCalled()
    expect(deps.loadHistory).not.toHaveBeenCalled()
    expect(deps.acquireComputeSlot).toHaveBeenCalled()
    expect(deps.generateConversationTitle).not.toHaveBeenCalled()
    expect(deps.enqueuePreferenceNap).not.toHaveBeenCalled()
    expect(deps.runAgentStream).toHaveBeenCalledWith(expect.objectContaining({
      greetingFastPath: true,
      systemPrompt: GREETING_FAST_PATH_INSTRUCTION,
      enabledTools: [],
      userInstruction: message,
    }))
  })

  it.each([
    'ok',
    'okay',
    'what can you do?',
    'who is elon musk',
    'Make a 3-slide carousel',
    'hi, make a carousel',
    'hi, make me a reel',
    'hi, write me a short headline about tea',
    'ok, make a reel about this',
    'what did we just make?',
    'Make a 3-slide Instagram carousel about tea. Do not ask questions.',
  ])('ENG-1838 — %j keeps the system prompt, history, and the turn slot', async (message) => {
    const deps = runtime({
      loadTask: vi.fn(async () => ({
        id: taskId,
        triggerType: 'chat',
        workspaceId,
        actorUserId,
        conversationId,
        input: { message },
        status: 'dispatching',
      })),
    })

    await runProductionAgent({ taskId, runtime: deps })

    expect(deps.buildSystemPrompt).toHaveBeenCalledWith(workspaceId, actorUserId)
    expect(deps.loadHistory).toHaveBeenCalled()
    expect(deps.acquireComputeSlot).toHaveBeenCalled()
    const sent = vi.mocked(deps.runAgentStream).mock.calls[0][0] as {
      greetingFastPath?: boolean
      systemPrompt: string
      enabledTools: string[]
    }
    expect(sent.greetingFastPath).toBeUndefined()
    expect(sent.systemPrompt).toBe('System prompt')
    expect(sent.enabledTools).toEqual([])
  })

  it('ENG-1837. a clear carousel request is shown the carousel maker only', async () => {
    const deps = runtime({
      loadTask: vi.fn(async () => ({
        id: taskId,
        triggerType: 'chat',
        workspaceId,
        actorUserId,
        conversationId,
        input: { message: 'Make a carousel about tea' },
        status: 'dispatching',
      })),
      buildSystemPrompt: vi.fn<ProductionAgentRuntime['buildSystemPrompt']>(async () => ({
        prompt: 'System prompt',
        enabledTools: [
          'generate_full_pipeline',
          'make_reel',
          'make_slideshow',
          'research_topic',
          'search_articles',
          'search_knowledge',
          'scan_trending',
          'publish_content',
          'ask_operator',
          'complete_task',
        ],
      })),
    })

    await runProductionAgent({ taskId, runtime: deps })

    const sent = vi.mocked(deps.runAgentStream).mock.calls[0][0] as { enabledTools: string[] }
    // ENG-2052 — the maker comes with research_topic, which it needs for its article.
    expect(sent.enabledTools).toEqual(['research_topic', 'generate_full_pipeline', 'ask_operator', 'complete_task'])
  })

  it('ENG-1260 — an unattended "hi" still loads the system prompt', async () => {
    const deps = runtime({
      loadTask: vi.fn(async () => ({
        id: taskId,
        triggerType: 'automation',
        workspaceId,
        actorUserId,
        conversationId,
        input: { message: 'hi' },
        status: 'dispatching',
      })),
    })

    await runProductionAgent({ taskId, runtime: deps })

    expect(deps.buildSystemPrompt).toHaveBeenCalledWith(workspaceId, actorUserId)
    const sent = vi.mocked(deps.runAgentStream).mock.calls[0][0] as { greetingFastPath?: boolean }
    expect(sent.greetingFastPath).toBeUndefined()
  })

  it('ENG-1260 — a greeting with an attachment still loads the system prompt', async () => {
    const deps = runtime({
      loadTask: vi.fn(async () => ({
        id: taskId,
        triggerType: 'chat',
        workspaceId,
        actorUserId,
        conversationId,
        input: {
          message: 'hi',
          attachments: [{ path: 'agent-chat-attachments/ws-1/fresh.png' }],
        },
        status: 'dispatching',
      })),
    })

    await runProductionAgent({ taskId, runtime: deps })

    expect(deps.buildSystemPrompt).toHaveBeenCalledWith(workspaceId, actorUserId)
    const sent = vi.mocked(deps.runAgentStream).mock.calls[0][0] as { greetingFastPath?: boolean }
    expect(sent.greetingFastPath).toBeUndefined()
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
      // ENG-1609 — the title call is recorded against the turn's workspace and task.
      expect.objectContaining({ workspaceId: expect.any(String), taskId }),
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
      runAgentStream: streamReturning([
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
                output: { type: 'json' as const, value: { kept: false } },
              },
            ],
          },
        ]),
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

/**
 * ENG-343 R5 — the rejection record.
 *
 * A schema-rejected tool call reaches no tool, so it produces no `tool_step_result`, and
 * `buildStepResult` filters it out before `onStepEnd` fires. Before this, ~23% of tool steps were
 * being rejected and NOTHING recorded a single one of them. These fixtures are the real message
 * shapes: the assistant message keeps the invalid call with its parsed input, and the paired tool
 * message carries the SDK's `error-text` result.
 */
const REJECTION_TEXT_PREFIX = 'AI_InvalidToolInputError: Invalid input for tool generate_full_pipeline: '
const VALIDATION_FAILURE = 'AI_TypeValidationError: Type validation failed'

/**
 * The exact string `createInvalidToolResult` puts in the messages, ajv fragment and all.
 *
 * NOTE THE LEADING CLASS NAME. These fixtures used to omit it, which is how a `startsWith` bug
 * survived every test here and recorded nothing in production: `getErrorMessage` stringifies the
 * error, so the value is `AI_InvalidToolInputError: Invalid input for tool …`, not the bare
 * template. Hand-written fixtures agreed with the code and both were wrong together.
 * `workflow-agent-rejection-seam.test.ts` now produces this string from a real agent instead of
 * asserting it; these stay for the cases that are awkward to drive end-to-end.
 */
function rejectionText(ajvText: string, toolName = 'generate_full_pipeline'): string {
  return `AI_InvalidToolInputError: Invalid input for tool ${toolName}: ${VALIDATION_FAILURE}: Value: {"redacted":true}.\nError message: Error: ${ajvText}`
}

function rejectedCall(input: {
  toolCallId: string
  toolName?: string
  args: Record<string, unknown> | string
  errorText: string
}) {
  const toolName = input.toolName ?? 'generate_full_pipeline'
  return [
    {
      role: 'assistant' as const,
      content: [{
        type: 'tool-call',
        toolCallId: input.toolCallId,
        toolName,
        input: input.args,
      }],
    },
    {
      role: 'tool' as const,
      content: [{
        type: 'tool-result',
        toolCallId: input.toolCallId,
        toolName,
        output: { type: 'error-text', value: input.errorText },
      }],
    },
  ]
}

function streamReturning(messages: unknown[], steps: Partial<WorkflowAgentStep>[] = []) {
  return vi.fn(async (input: { onStepEnd?: (step: WorkflowAgentStep) => Promise<void> }) => {
    for (const overrides of steps) await input.onStepEnd?.(step(overrides))
    return { messages, inputMessageCount: 1 }
  }) as unknown as ProductionAgentRuntime['runAgentStream']
}

function rejectionEvents(api: ProductionAgentRuntime) {
  return vi.mocked(api.appendEvent).mock.calls
    .map(([event]) => event)
    .filter((event) => event.eventType === 'tool_input_rejected')
}

describe('tool_input_rejected (ENG-343)', () => {
  it('records one names-only row for a rejected call, with the offending key', async () => {
    const api = runtime({
      runAgentStream: streamReturning(rejectedCall({
        toolCallId: 'call-1',
        args: { modality: 'text', format_description: 'A short article' },
        errorText: rejectionText("data must have required property 'text_kind'"),
      })),
    })

    await runProductionAgent({ taskId, runtime: api })

    const events = rejectionEvents(api)
    expect(events).toHaveLength(1)
    expect(events[0].eventKey).toBe(`${taskId}:tool_input_rejected:call-1`)
    expect(events[0].toolCallId).toBe('call-1')
    expect(events[0].metadata).toMatchObject({
      toolName: 'generate_full_pipeline',
      offendingKeys: ['text_kind'],
      attempt: 1,
    })
    // The one thing these rows must never carry. The SDK's text embeds the whole rejected input.
    expect(JSON.stringify(events[0].metadata)).not.toContain('Invalid input for tool')
    expect(JSON.stringify(events[0].metadata)).not.toContain('redacted')
  })

  it('names a declared field the model got WRONG, not just a missing one', async () => {
    const api = runtime({
      runAgentStream: streamReturning(rejectedCall({
        toolCallId: 'call-2',
        args: { modality: 'article', format_description: 'A short article' },
        errorText: rejectionText('data/modality must be equal to one of the allowed values'),
      })),
    })

    await runProductionAgent({ taskId, runtime: api })

    expect(rejectionEvents(api)[0].metadata).toMatchObject({ offendingKeys: ['modality'] })
  })

  it('recovers the INVENTED key ajv refuses to name — the whole reason this record exists', async () => {
    // `errorsText()` renders an additionalProperties failure as "data must NOT have additional
    // properties" and drops `params.additionalProperty`. The key is recovered from the parsed input
    // instead: whatever the tool does not declare.
    const api = runtime({
      runAgentStream: streamReturning(rejectedCall({
        toolCallId: 'call-3',
        args: {
          modality: 'text',
          text_kind: 'article',
          format_description: 'A short article',
          angle_instructions: 'Conversational, four lessons.',
        },
        errorText: rejectionText('data must NOT have additional properties'),
      })),
    })

    await runProductionAgent({ taskId, runtime: api })

    const metadata = rejectionEvents(api)[0].metadata as { offendingKeys: string[] }
    expect(metadata.offendingKeys).toEqual(['angle_instructions'])
    // The VALUE of the invented key is operator prose and must not ride along with its name.
    expect(JSON.stringify(metadata)).not.toContain('Conversational')
  })

  it('counts attempts per tool, and writes one row per call id', async () => {
    const api = runtime({
      runAgentStream: streamReturning([
        ...rejectedCall({
          toolCallId: 'call-a',
          args: { modality: 'text', format_description: 'x' },
          errorText: rejectionText("data must have required property 'text_kind'"),
        }),
        ...rejectedCall({
          toolCallId: 'call-b',
          args: { modality: 'article', format_description: 'x' },
          errorText: rejectionText('data/modality must be equal to one of the allowed values'),
        }),
      ]),
    })

    await runProductionAgent({ taskId, runtime: api })

    const events = rejectionEvents(api)
    expect(events.map((event) => event.metadata.attempt)).toEqual([1, 2])
    // Distinct, deterministic keys — the unique index on (task_id, event_key) is what makes a
    // replayed turn update nothing rather than double-count.
    expect(new Set(events.map((event) => event.eventKey)).size).toBe(2)
    expect(events[1].eventKey).toBe(`${taskId}:tool_input_rejected:call-b`)
  })

  it('records an unparseable input as a FACT, with no invented key list', async () => {
    // The SDK replaces an unparseable input with `{}` in the assistant message, so the SHAPE cannot
    // distinguish "sent nothing" from "sent broken JSON". Only the error class can.
    const api = runtime({
      runAgentStream: streamReturning(rejectedCall({
        toolCallId: 'call-4',
        args: {},
        errorText: 'AI_InvalidToolInputError: Invalid input for tool generate_full_pipeline: AI_JSONParseError: JSON parsing failed: Text: {"modality".\nError message: SyntaxError: Expected \',\' or \'}\'',
      })),
    })

    await runProductionAgent({ taskId, runtime: api })

    const metadata = rejectionEvents(api)[0].metadata
    expect(metadata).toMatchObject({ inputUnparsed: true, attempt: 1 })
    expect(metadata).not.toHaveProperty('offendingKeys')
  })

  it('bounds a 300-character invented key to 64 and flags the truncation', async () => {
    const api = runtime({
      runAgentStream: streamReturning(rejectedCall({
        toolCallId: 'call-5',
        args: { modality: 'text', text_kind: 'article', format_description: 'x', ['k'.repeat(300)]: 1 },
        errorText: rejectionText('data must NOT have additional properties'),
      })),
    })

    await runProductionAgent({ taskId, runtime: api })

    const metadata = rejectionEvents(api)[0].metadata as { offendingKeys: string[]; keysTruncated: boolean }
    expect(metadata.offendingKeys[0]).toHaveLength(64)
    expect(metadata.keysTruncated).toBe(true)
  })

  it('caps 25 invented keys at 20 and flags it', async () => {
    const invented = Object.fromEntries(
      Array.from({ length: 25 }, (_unused, index) => [`invented_${index}`, index]),
    )
    const api = runtime({
      runAgentStream: streamReturning(rejectedCall({
        toolCallId: 'call-6',
        args: { modality: 'text', text_kind: 'article', format_description: 'x', ...invented },
        errorText: rejectionText('data must NOT have additional properties'),
      })),
    })

    await runProductionAgent({ taskId, runtime: api })

    const metadata = rejectionEvents(api)[0].metadata as { offendingKeys: string[]; keysTruncated: boolean }
    expect(metadata.offendingKeys).toHaveLength(20)
    expect(metadata.keysTruncated).toBe(true)
  })

  it('writes nothing for a turn with no rejections', async () => {
    const api = runtime()

    await runProductionAgent({ taskId, runtime: api })

    expect(rejectionEvents(api)).toHaveLength(0)
  })

  it('writes nothing for a tool result that merely FAILED — that is not a schema rejection', async () => {
    // A tool that ran and returned an error already has a `tool_step_result` row. Counting it here
    // would inflate the rejection rate with executions that reached the tool.
    const api = runtime({
      runAgentStream: streamReturning(rejectedCall({
        toolCallId: 'call-7',
        args: { modality: 'text', text_kind: 'article', format_description: 'x' },
        errorText: 'Content generation could not be prepared. Reference: abc123',
      })),
    })

    await runProductionAgent({ taskId, runtime: api })

    expect(rejectionEvents(api)).toHaveLength(0)
  })

  it('says so LOUDLY when the steps show rejections but the scan explains none', async () => {
    // Everything here rests on an SDK message template nobody in this repo owns. Reword it and the
    // scan goes quiet — and a run of clean zeros reads exactly like a fixed system. So the
    // fingerprint the step telemetry CAN see becomes a row of its own when the scan finds nothing.
    const api = runtime({
      runAgentStream: streamReturning(
        [{ role: 'user' as const, content: 'Write the story' }],
        [
          { stepNumber: 0, finishReason: 'tool-calls', toolResults: [] },
          { stepNumber: 1, finishReason: 'tool-calls', toolResults: [] },
        ],
      ),
    })

    await runProductionAgent({ taskId, runtime: api })

    const events = rejectionEvents(api)
    expect(events).toHaveLength(1)
    expect(events[0].eventKey).toBe(`${taskId}:tool_input_rejected:could-not-observe`)
    expect(events[0].metadata).toEqual({ couldNotObserve: true, fingerprintSteps: 2 })
  })

  it('does not raise could-not-observe when the scan DID explain the fingerprint', async () => {
    const api = runtime({
      runAgentStream: streamReturning(
        rejectedCall({
          toolCallId: 'call-8',
          args: { modality: 'text', format_description: 'x' },
          errorText: rejectionText("data must have required property 'text_kind'"),
        }),
        [{ stepNumber: 0, finishReason: 'tool-calls', toolResults: [] }],
      ),
    })

    await runProductionAgent({ taskId, runtime: api })

    const events = rejectionEvents(api)
    expect(events).toHaveLength(1)
    expect(events[0].metadata).not.toHaveProperty('couldNotObserve')
  })

  it('R8: a throwing event store loses the record, never the turn', async () => {
    // The trade this feature makes on purpose. A sustained event-store outage loses rows; it must
    // not leave a task at `running` forever showing the operator a spinner (ENG-312's symptom).
    const appendEvent = vi.fn(async (event: { eventType: string }) => {
      if (event.eventType === 'tool_input_rejected') throw new Error('event store down')
      return {}
    })
    const api = runtime({
      appendEvent: appendEvent as unknown as ProductionAgentRuntime['appendEvent'],
      runAgentStream: streamReturning(rejectedCall({
        toolCallId: 'call-9',
        args: { modality: 'text', format_description: 'x' },
        errorText: rejectionText("data must have required property 'text_kind'"),
      })),
    })

    await expect(runProductionAgent({ taskId, runtime: api })).resolves.toMatchObject({ status: 'completed' })
    expect(api.markTaskTerminal).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'completed' }),
    )
  })

  it('never extracts a key name from the rejected input echoed in the error text', async () => {
    // The SDK's message is `… Value: {the whole input} … Error message: <ajv text>`. Matching key
    // patterns against the WHOLE string would copy the operator's own words into a row the
    // workspace can read, dressed up as a field name.
    const api = runtime({
      runAgentStream: streamReturning(rejectedCall({
        toolCallId: 'call-10',
        args: { modality: 'text', text_kind: 'article', format_description: 'x' },
        errorText: `AI_InvalidToolInputError: Invalid input for tool generate_full_pipeline: ${VALIDATION_FAILURE}: Value: {"format_description":"data/secret_client_name must be equal to one of the allowed values, required property 'leaked_word'"}.\nError message: Error: data must NOT have additional properties`,
      })),
    })

    await runProductionAgent({ taskId, runtime: api })

    const serialized = JSON.stringify(rejectionEvents(api)[0].metadata)
    expect(serialized).not.toContain('secret_client_name')
    expect(serialized).not.toContain('leaked_word')
    expect(REJECTION_TEXT_PREFIX.length).toBeGreaterThan(0)
  })
})

describe('workflow tool adapters', () => {
  it('requires structured text intent on new pipeline calls and dispatches current tool version 2', async () => {
    const sendEffectCommand = vi.fn(async (_command: AgentEffectCommand) => ({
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
    expect(adapters).not.toHaveProperty('generate_avatar')
    expect(adapters).not.toHaveProperty('get_avatar_status')
    // ENG-1217 — agent AI video was dropped: its tools stay registered but get no adapter.
    for (const dropped of ['generate_video', 'resolve_partial_video', 'render_video', 'get_video_assembly', 'reorder_video_scenes']) {
      expect(adapters).not.toHaveProperty(dropped)
    }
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

  it('canonicalizes a legacy carousel count before dispatching the durable effect', async () => {
    const sendEffectCommand = vi.fn(async (_command: AgentEffectCommand) => ({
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

    await adapters.generate_full_pipeline.execute({
      article_id: 'article-1',
      modality: 'carousel',
      format_description: 'a 3-slide news carousel',
      carousel_slide_count: '3',
    }, { toolCallId: 'pipeline-carousel-legacy-count' })

    expect(sendEffectCommand).toHaveBeenCalledWith(expect.objectContaining({
      args: expect.objectContaining({ target_slides: '3' }),
    }))
    expect(sendEffectCommand.mock.calls[0]?.[0].args).not.toHaveProperty('carousel_slide_count')
  })

  it('returns the saved carousel identity instead of inviting a duplicate after a later effect error', async () => {
    const sendEffectCommand = carouselPipelineMock(
      'render-carousel',
      fatalError('Step "sendWorkflowEffectCommandFromStep" failed after 3 retries: The effect outcome could not be reconciled with durable state.'),
    )
    const adapters = createWorkflowToolAdapters({
      task: { id: taskId, workspaceId, actorUserId, conversationId },
      executeLocalTool: vi.fn(),
      sendEffectCommand,
    })

    await expect(adapters.generate_full_pipeline.execute({
      article_id: 'article-1',
      modality: 'carousel',
      format_description: 'a 3-slide news carousel',
      target_slides: 3,
    }, { toolCallId: 'pipeline-carousel-saved' })).resolves.toEqual({
      success: false,
      error: expect.stringMatching(/draft is in your feed \(content_output_id: output-1\)[\s\S]*Do NOT call generate_full_pipeline again/),
    })

    expect(sendEffectCommand.mock.calls.at(-1)?.[0].operationKey).toBe('render-carousel')
    expect(sendEffectCommand).toHaveBeenCalledWith(expect.objectContaining({
      operationKey: 'generate-content',
    }))
  })

  it('returns the saved carousel identity after a post-save EXECUTION_FAILED FatalError', async () => {
    const sendEffectCommand = carouselPipelineMock(
      'render-carousel',
      fatalError('EXECUTION_FAILED: Carousel render timed out'),
    )
    const adapters = createWorkflowToolAdapters({
      task: { id: taskId, workspaceId, actorUserId, conversationId },
      executeLocalTool: vi.fn(),
      sendEffectCommand,
    })

    const result = await adapters.generate_full_pipeline.execute({
      article_id: 'article-1',
      modality: 'carousel',
      format_description: 'a 3-slide news carousel',
      target_slides: 3,
    }, { toolCallId: 'pipeline-carousel-execution-failed' })

    expect(result).toEqual({
      success: false,
      error: expect.stringMatching(/draft is in your feed \(content_output_id: output-1\)[\s\S]*Do NOT call generate_full_pipeline again[\s\S]*Carousel render timed out/),
    })
    expect(String((result as { error: string }).error)).not.toContain('EXECUTION_FAILED:')
  })

  it('ENG-732: an EXECUTION_FAILED refusal reaches the model as the tool answer even when the error lost its FatalError name', async () => {
    const refusal = 'EXECUTION_FAILED: Variant wrong is not a completed AI + references render of piece out. The editable render of that piece is variant right — call edit_carousel_image again with variant_id "right".'
    for (const shape of [
      Object.assign(new Error(refusal), { name: 'Error' }),
      Object.assign(new Error(`FatalError: ${refusal}`), { name: 'WorkflowRuntimeError' }),
      { name: 'FatalError', message: refusal },
    ]) {
      const sendEffectCommand = vi.fn(async () => { throw shape })
      const adapters = createWorkflowToolAdapters({
        task: { id: taskId, workspaceId, actorUserId, conversationId },
        executeLocalTool: vi.fn(),
        sendEffectCommand,
      })
      const result = await adapters.edit_carousel_image.execute({
        content_output_id: '10000000-0000-4000-8000-000000000001',
        variant_id: '90000000-0000-4000-8000-000000000009',
        slide_number: 1,
        instruction: 'Make the arrows bigger.',
        selection: { type: 'bbox', x1: 0, y1: 0, x2: 999, y2: 999 },
      }, { toolCallId: `edit-refusal-${String(shape.name)}` })
      expect(result).toEqual({
        success: false,
        error: expect.stringMatching(/^Variant wrong is not a completed[\s\S]*variant_id "right"\.$/),
      })
    }
  })

  it('returns the saved carousel identity after an exhausted step wrapping EXECUTION_FAILED', async () => {
    const sendEffectCommand = carouselPipelineMock(
      'render-carousel',
      fatalError(
        'Step "sendWorkflowEffectCommandFromStep" failed after 3 retries: EXECUTION_FAILED: Carousel render timed out',
      ),
    )
    const adapters = createWorkflowToolAdapters({
      task: { id: taskId, workspaceId, actorUserId, conversationId },
      executeLocalTool: vi.fn(),
      sendEffectCommand,
    })

    const result = await adapters.generate_full_pipeline.execute({
      article_id: 'article-1',
      modality: 'carousel',
      format_description: 'a 3-slide news carousel',
      target_slides: 3,
    }, { toolCallId: 'pipeline-carousel-exhausted-execution-failed' })

    expect(result).toEqual({
      success: false,
      error: expect.stringMatching(/draft is in your feed \(content_output_id: output-1\)[\s\S]*Do NOT call generate_full_pipeline again[\s\S]*Carousel render timed out/),
    })
    expect(String((result as { error: string }).error)).not.toContain('EXECUTION_FAILED:')
    expect(String((result as { error: string }).error)).not.toContain('failed after 3 retries')
  })

  it('returns the saved carousel identity when generate-content acknowledgement is lost', async () => {
    const sendEffectCommand = carouselPipelineMock(
      'generate-content',
      fatalError('Step "sendWorkflowEffectCommandFromStep" failed after 3 retries: The effect outcome could not be reconciled with durable state. (content_output_id: output-1)'),
    )
    const adapters = createWorkflowToolAdapters({
      task: { id: taskId, workspaceId, actorUserId, conversationId },
      executeLocalTool: vi.fn(),
      sendEffectCommand,
    })

    await expect(adapters.generate_full_pipeline.execute({
      article_id: 'article-1',
      modality: 'carousel',
      format_description: 'a 3-slide news carousel',
      target_slides: 3,
    }, { toolCallId: 'pipeline-carousel-generate-ack' })).resolves.toEqual({
      success: false,
      error: expect.stringMatching(/draft is in your feed \(content_output_id: output-1\)[\s\S]*Do NOT call generate_full_pipeline again/),
    })

    expect(sendEffectCommand.mock.calls.at(-1)?.[0].operationKey).toBe('generate-content')
  })

  it('does not invent a saved carousel when generate-content acknowledgement is lost without an output id', async () => {
    const failure = fatalError('Step "sendWorkflowEffectCommandFromStep" failed after 3 retries: The effect outcome could not be reconciled with durable state.')
    const adapters = createWorkflowToolAdapters({
      task: { id: taskId, workspaceId, actorUserId, conversationId },
      executeLocalTool: vi.fn(),
      sendEffectCommand: carouselPipelineMock('generate-content', failure),
    })

    await expect(adapters.generate_full_pipeline.execute({
      article_id: 'article-1',
      modality: 'carousel',
      format_description: 'a 3-slide news carousel',
    }, { toolCallId: 'pipeline-carousel-generate-ack-no-id' })).rejects.toBe(failure)
  })

  it('does not claim a saved carousel when the pipeline fails before an output checkpoint', async () => {
    const failure = new Error('prepare failed')
    const adapters = createWorkflowToolAdapters({
      task: { id: taskId, workspaceId, actorUserId, conversationId },
      executeLocalTool: vi.fn(),
      sendEffectCommand: vi.fn(async () => { throw failure }),
    })

    await expect(adapters.generate_full_pipeline.execute({
      article_id: 'article-1',
      modality: 'carousel',
      format_description: 'a 3-slide news carousel',
    }, { toolCallId: 'pipeline-carousel-pre-save' })).rejects.toBe(failure)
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
        result: { success: true, data: { contentOutputId: 'out-1', status: 'completed' } },
      })
    const adapters = createWorkflowToolAdapters({
      task: { id: taskId, workspaceId, actorUserId, conversationId },
      executeLocalTool: vi.fn(),
      sendEffectCommand,
      waitForSubmittedEffect,
    })

    await expect(adapters.decompose_carousel_image.execute(
      { content_output_id: 'out-1', variant_id: '00000000-0000-4000-8000-000000000001', slide_number: 1 },
      { toolCallId: 'model-call-123' },
    )).resolves.toEqual({ success: true, data: { contentOutputId: 'out-1', status: 'completed' } })

    expect(waitForSubmittedEffect).toHaveBeenCalledWith(expect.objectContaining({
      taskId,
      toolCallId: 'model-call-123',
      toolName: 'decompose_carousel_image',
      operationKey: 'queue_decomposition',
    }))
    expect(sendEffectCommand).toHaveBeenCalledTimes(2)
    expect(sendEffectCommand).toHaveBeenNthCalledWith(2, expect.objectContaining({
      toolCallId: 'model-call-123',
      operationKey: 'queue_decomposition',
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

describe('ENG-491 tool_call persistence at persistWorkflowStep', () => {
  it('persists each tool the step ran as a tool_call chat row so history can render the chips', async () => {
    const deps = runtime({
      runAgentStream: turnWith({ success: true, reply: 'Here is the piece' }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })

    expect(deps.upsertMessage).toHaveBeenCalledWith(expect.objectContaining({
      eventKey: `${taskId}:tool-call:gen-call-1`,
      messageType: 'tool_call',
      toolCallId: 'gen-call-1',
      content: 'generate_full_pipeline: Done',
      metadata: expect.objectContaining({
        toolName: 'generate_full_pipeline',
        toolCallId: 'gen-call-1',
        done: true,
        success: true,
      }),
    }))
    expect(() => agentMessageMetadataSchema.parse(
      assistantCall(deps, `${taskId}:tool-call:gen-call-1`)?.metadata,
    )).not.toThrow()
  })

  /**
   * ENG-499, reported live: "first it was showing the sources but after reload it is showing this".
   *
   * The chips render citations from `metadata.result`, and this persist wrote no `result` at all,
   * so every source the operator had just read vanished on reload. The write is fail-soft, which
   * is the trap: `agentMessageMetadataSchema` is strict, `safeResultSchema` declares NO `data` key,
   * and `sourceSchema.title` is required with a parseable `url`. Any of those wrong and the throw
   * is swallowed with the WHOLE chip, so the parse assertions below are the point of these tests.
   */
  const researchStep = (sources: unknown[]) =>
    step({
      stepNumber: 0,
      text: '',
      finishReason: 'tool-calls',
      toolResults: [{
        type: 'tool-result',
        toolCallId: 'research-call-1',
        toolName: 'research_topic',
        output: { success: true, data: { sources } },
      }] as never,
    })

  const researchTurn = (sources: unknown[]) =>
    vi.fn(async (input: any) => {
      await input.onStepEnd?.(researchStep(sources))
      await input.onStepEnd?.(step({ stepNumber: 1, text: 'Here is what I found', finishReason: 'stop' }))
      return {
        messages: [
          { role: 'user' as const, content: 'Research this' },
          { role: 'assistant' as const, content: 'Here is what I found' },
        ],
        inputMessageCount: 1,
      }
    })

  it('persists the cited sources on the chip, so citations survive a reload', async () => {
    const deps = runtime({
      runAgentStream: researchTurn([
        { url: 'https://example.com/a', title: 'First report', source_name: 'Example', published_date: '2026-09-01' },
        { url: 'https://example.com/b', title: 'Second report' },
      ]),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })

    const metadata = assistantCall(deps, `${taskId}:tool-call:research-call-1`)?.metadata
    expect(metadata).toMatchObject({
      // FLAT under `result`, the only spelling `safeResultSchema` accepts.
      result: {
        sources: [
          { url: 'https://example.com/a', title: 'First report', source_name: 'Example', published_date: '2026-09-01' },
          { url: 'https://example.com/b', title: 'Second report' },
        ],
      },
    })
    expect(() => agentMessageMetadataSchema.parse(metadata)).not.toThrow()
  })

  it('keeps a titleless source renderable and drops one whose url cannot be parsed', async () => {
    const deps = runtime({
      runAgentStream: researchTurn([
        { url: 'https://example.com/no-title' },
        { url: 'not a url at all', title: 'Unreachable' },
        { title: 'No url at all' },
      ]),
    })
    await runProductionAgent({ taskId, runtime: deps })

    const metadata = assistantCall(deps, `${taskId}:tool-call:research-call-1`)?.metadata
    // A required-but-empty title costs one label; a malformed url would cost the entire chip.
    expect(metadata).toMatchObject({ result: { sources: [{ url: 'https://example.com/no-title', title: '' }] } })
    expect(() => agentMessageMetadataSchema.parse(metadata)).not.toThrow()
  })

  it('writes no result key when the tool cited nothing, rather than an empty source list', async () => {
    const deps = runtime({ runAgentStream: researchTurn([]) })
    await runProductionAgent({ taskId, runtime: deps })

    const metadata = assistantCall(deps, `${taskId}:tool-call:research-call-1`)?.metadata
    expect(metadata).not.toHaveProperty('result')
    expect(() => agentMessageMetadataSchema.parse(metadata)).not.toThrow()
  })

  it('writes Failed when the tool reported success: false, and Done when the runtime omitted outcome', async () => {
    const failed = runtime({
      runAgentStream: turnWith({ success: false, reply: FAILURE_REPORT }),
    })
    await runProductionAgent({ taskId, runtime: failed })
    expect(failed.upsertMessage).toHaveBeenCalledWith(expect.objectContaining({
      messageType: 'tool_call',
      content: 'generate_full_pipeline: Failed',
      metadata: expect.objectContaining({ success: false, done: true }),
    }))

    const nameOnly = runtime({
      runAgentStream: vi.fn(async (input) => {
        await input.onStepEnd?.(step({
          stepNumber: 0,
          text: '',
          finishReason: 'tool-calls',
          toolCalls: [{
            type: 'tool-call',
            toolCallId: 'research-1',
            toolName: 'research_topic',
          }] as never,
          toolResults: [],
        }))
        await input.onStepEnd?.(
          step({ stepNumber: 1, text: 'Here is what I found.', finishReason: 'stop' }),
        )
        return {
          messages: [
            { role: 'user' as const, content: 'Write the story' },
            { role: 'assistant' as const, content: 'Here is what I found.' },
          ],
          inputMessageCount: 1,
        }
      }),
    })
    await runProductionAgent({ taskId, runtime: nameOnly })
    const chip = assistantCall(nameOnly, `${taskId}:tool-call:research-1`)
    expect(chip).toMatchObject({
      content: 'research_topic: Done',
      metadata: { taskId, toolName: 'research_topic', toolCallId: 'research-1', done: true },
    })
    expect(chip?.metadata).not.toHaveProperty('success')
  })

  it('rewrites a Done watch chip to Failed when the turn messages carry the failure', async () => {
    const deps = runtime({
      runAgentStream: vi.fn(async (input) => {
        await input.onStepEnd?.(step({
          stepNumber: 0,
          text: '',
          finishReason: 'tool-calls',
          toolCalls: [{
            type: 'tool-call',
            toolCallId: 'watch-1',
            toolName: 'watch_video',
          }] as never,
          toolResults: [],
        }))
        await input.onStepEnd?.(step({
          stepNumber: 1,
          text: 'The watch failed and the usage was refunded.',
          finishReason: 'stop',
        }))
        return {
          messages: [
            {
              role: 'assistant' as const,
              content: [
                { type: 'tool-call' as const, toolCallId: 'watch-1', toolName: 'watch_video', input: {} },
                { type: 'tool-call' as const, toolCallId: 'ig-1', toolName: 'watch_video', input: {} },
                { type: 'tool-call' as const, toolCallId: 'x-1', toolName: 'read_social_post', input: {} },
              ],
            },
            {
              role: 'tool' as const,
              content: [
                {
                  type: 'tool-result' as const,
                  toolCallId: 'watch-1',
                  toolName: 'watch_video',
                  output: { type: 'json' as const, value: { success: false, error: 'not configured. The usage was refunded.' } },
                },
                {
                  type: 'tool-result' as const,
                  toolCallId: 'ig-1',
                  toolName: 'watch_video',
                  output: { type: 'error-text' as const, value: 'Instagram lookup failed. The usage was refunded.' },
                },
                {
                  type: 'tool-result' as const,
                  toolCallId: 'x-1',
                  toolName: 'read_social_post',
                  output: { success: false, error: 'Social post reading is not configured.' },
                },
              ],
            },
          ] as never,
          inputMessageCount: 1,
        }
      }),
    })

    await runProductionAgent({ taskId, runtime: deps })

    const rows = vi.mocked(deps.upsertMessage).mock.calls.map(([row]) => row)
    const lastFor = (id: string) => rows.filter((row) => row.toolCallId === id).at(-1)
    expect(lastFor('watch-1')).toMatchObject({
      content: 'watch_video: Failed',
      metadata: expect.objectContaining({ success: false, done: true }),
    })
    expect(lastFor('ig-1')).toMatchObject({ content: 'watch_video: Failed' })
    expect(lastFor('x-1')).toMatchObject({ content: 'read_social_post: Failed' })
    const failedAt = vi.mocked(deps.upsertMessage).mock.invocationCallOrder.at(-1) ?? 0
    const terminalAt = vi.mocked(deps.markTaskTerminal).mock.invocationCallOrder[0]
    expect(failedAt).toBeLessThan(terminalAt)
  })

  it('writes Failed on the step itself when the result is json-wrapped', async () => {
    const deps = runtime({
      runAgentStream: vi.fn(async (input) => {
        await input.onStepEnd?.(step({
          stepNumber: 0,
          text: '',
          finishReason: 'tool-calls',
          content: [{
            type: 'tool-result',
            toolCallId: 'watch-wrapped',
            toolName: 'watch_video',
            output: { type: 'json', value: { success: false, error: 'not configured' } },
          }] as never,
        }))
        await input.onStepEnd?.(step({ stepNumber: 1, text: 'It failed.', finishReason: 'stop' }))
        return {
          messages: [
            { role: 'assistant' as const, content: 'It failed.' },
          ],
          inputMessageCount: 1,
        }
      }),
    })

    await runProductionAgent({ taskId, runtime: deps })
    expect(assistantCall(deps, `${taskId}:tool-call:watch-wrapped`)).toMatchObject({
      content: 'watch_video: Failed',
      metadata: expect.objectContaining({ success: false }),
    })
  })

  // ENG-1336 — production, 16 Oct (task e65cb226): 14 identical make_reel refusals, then the step
  // limit, and the turn ended with no message; "Show details" on each step was empty.
  it('stops after three identical failures, keeps each reason, and still ends with a message', async () => {
    const refusal = { success: false, error: 'Slides from one video are a video carousel: call make_reel with format "carousel".' }
    const deps = runtime({
      runAgentStream: vi.fn(async (input) => {
        const calls: unknown[] = []
        const results: unknown[] = []
        for (let n = 0; n < 3; n += 1) {
          const toolCallId = `reel-${n}`
          const output = input.repeatedFailures!.observe('make_reel', { story: 'F1' }, refusal)
          await input.onStepEnd?.(step({
            stepNumber: n,
            text: '',
            finishReason: 'tool-calls',
            content: [{ type: 'tool-result', toolCallId, toolName: 'make_reel', output: { type: 'json', value: output } }] as never,
          }))
          calls.push({ type: 'tool-call' as const, toolCallId, toolName: 'make_reel', input: {} })
          results.push({ type: 'tool-result' as const, toolCallId, toolName: 'make_reel', output: { type: 'json' as const, value: output } })
        }
        expect(input.repeatedFailures!.tripped()).toBe(true)
        return {
          messages: [{ role: 'assistant' as const, content: calls }, { role: 'tool' as const, content: results }] as never,
          inputMessageCount: 1,
        }
      }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({ status: 'completed' })

    const rows = vi.mocked(deps.upsertMessage).mock.calls.map(([row]) => row)
    for (const row of rows) expect(() => agentMessageMetadataSchema.parse(row.metadata)).not.toThrow()
    const chip = rows.filter((row) => row.toolCallId === 'reel-0').at(-1)
    expect(chip).toMatchObject({ content: 'make_reel: Failed', metadata: { success: false, result: { error: refusal.error } } })
    const reply = rows.find((row) => row.role === 'agent' && row.messageType === undefined)
    expect(reply?.content).toMatch(/"Making the reel" failed 3 times with the same problem/)
    expect(reply?.metadata).toMatchObject({ done: true })
  })

  it('after the guard trips, earlier narration is not the answer: the explanation is still written (review of #1778)', async () => {
    const refusal = { success: false, error: 'Slides from one video are a video carousel.' }
    const deps = runtime({
      runAgentStream: vi.fn(async (input) => {
        for (let n = 0; n < 3; n += 1) {
          const output = input.repeatedFailures!.observe('make_reel', { story: 'F1' }, refusal)
          await input.onStepEnd?.(step({
            stepNumber: n,
            text: n === 0 ? 'Let me make the reel now.' : '',
            finishReason: 'tool-calls',
            content: [{ type: 'tool-result', toolCallId: `reel-${n}`, toolName: 'make_reel', output: { type: 'json', value: output } }] as never,
          }))
        }
        return { messages: [{ role: 'assistant' as const, content: 'Let me make the reel now.' }] as never, inputMessageCount: 1 }
      }),
    })

    await runProductionAgent({ taskId, runtime: deps })

    const texts = vi.mocked(deps.upsertMessage).mock.calls.map(([row]) => row)
      .filter((row) => row.role === 'agent' && row.messageType === undefined)
    expect(texts.at(-1)?.content).toMatch(/"Making the reel" failed 3 times with the same problem/)
    expect(texts.at(-1)?.metadata).toMatchObject({ done: true })
  })

  it('does not hang the turn when a tool_call row is refused', async () => {
    const deps = runtime({
      runAgentStream: turnWith({ success: true, reply: 'Here is the piece' }),
      upsertMessage: vi.fn(async (input: { messageType?: string }) => {
        if (input.messageType === 'tool_call') throw new Error('metadata is too large')
        return {}
      }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })
    expect(deps.upsertMessage).toHaveBeenCalledWith(expect.objectContaining({
      eventKey: `${taskId}:assistant:1`,
      content: 'Here is the piece',
    }))
  })
})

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

describe('tool_input_rejected — payload survivability (ENG-343)', () => {
  it('drops an empty key name rather than losing the whole row to it', async () => {
    // JSON objects can carry a `""` key, and `agentTaskEventMetadataSchema` requires every entry to
    // be non-empty. Without this, one weird key throws inside the append, the swallow catches it,
    // and the record — including the keys that meant something — is gone.
    const api = runtime({
      runAgentStream: streamReturning([
        {
          role: 'assistant' as const,
          content: [{
            type: 'tool-call',
            toolCallId: 'call-empty',
            toolName: 'generate_full_pipeline',
            input: { modality: 'text', text_kind: 'article', format_description: 'x', '': 1, angle: 'y' },
          }],
        },
        {
          role: 'tool' as const,
          content: [{
            type: 'tool-result',
            toolCallId: 'call-empty',
            toolName: 'generate_full_pipeline',
            output: {
              type: 'error-text',
              value: 'AI_InvalidToolInputError: Invalid input for tool generate_full_pipeline: AI_TypeValidationError: Type validation failed: Value: {}.\nError message: Error: data must NOT have additional properties',
            },
          }],
        },
      ]),
    })

    await runProductionAgent({ taskId, runtime: api })

    const events = vi.mocked(api.appendEvent).mock.calls
      .map(([event]) => event)
      .filter((event) => event.eventType === 'tool_input_rejected')
    expect(events).toHaveLength(1)
    expect(events[0].metadata.offendingKeys).toEqual(['angle'])
    // And the row it produced is one the real schema accepts, not just one the mock swallowed.
    expect(() => agentTaskEventMetadataSchema.parse(events[0].metadata)).not.toThrow()
  })
})

/**
 * ENG-848 (A6a) — an unattended turn ends when its one draft exists; the closing model reply is
 * replaced by a fixed summary. A chat turn is untouched.
 */
describe('ENG-848 unattended finish line', () => {
  const automationTask = () => ({
    id: taskId,
    triggerType: 'automation',
    workspaceId,
    actorUserId,
    conversationId,
    input: { message: `Write the story\n\n${HEADLESS_DIRECTIVE}` },
    status: 'dispatching',
  })
  const pipelineResult = {
    success: true,
    data: {
      runId: 'run-9',
      contentOutputId: 'co-9',
      format: 'Carousel 10',
      reviewStatus: 'pending_review',
      article: 'Fed holds rates',
      gatedForApproval: false,
    },
  }

  it('hands an automation turn a finish line and writes the summary once the draft exists', async () => {
    let offered: { observe: (name: string, result: unknown) => void; reached: () => boolean } | undefined
    const deps = runtime({
      loadTask: vi.fn(async () => automationTask()),
      runAgentStream: vi.fn(async (input) => {
        offered = input.finishLine
        expect(offered?.reached()).toBe(false)
        input.finishLine?.observe('generate_full_pipeline', pipelineResult)
        expect(offered?.reached()).toBe(true)
        await input.onStepEnd?.(step({ stepNumber: 2, finishReason: 'tool-calls' }))
        return {
          messages: [{ role: 'user' as const, content: 'Write the story' }],
          inputMessageCount: 1,
        }
      }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({ status: 'completed' })

    expect(offered).toBeDefined()
    const agentRows = (deps.upsertMessage as ReturnType<typeof vi.fn>).mock.calls
      .map(([row]) => row as { role: string; content: string; eventKey: string; metadata: Record<string, unknown> })
      .filter((row) => row.role === 'agent')
    expect(agentRows).toHaveLength(1)
    expect(agentRows[0].content).toBe(
      'Done. I made one Carousel 10 draft about “Fed holds rates” and saved it for review. Nothing was published.',
    )
    expect(agentRows[0].metadata).toMatchObject({ done: true, iteration: 3 })
    // The message store's strict schema must accept what the summary writes.
    expect(agentMessageMetadataSchema.safeParse(agentRows[0].metadata).success).toBe(true)
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({ status: 'completed' }))
  })

  it('writes no summary when the pipeline did not produce a draft', async () => {
    const deps = runtime({
      loadTask: vi.fn(async () => automationTask()),
      runAgentStream: vi.fn(async (input) => {
        input.finishLine?.observe('generate_full_pipeline', { success: false, error: 'Research first.' })
        await input.onStepEnd?.(step({ stepNumber: 3, text: 'I could not make the draft.', finishReason: 'stop' }))
        return {
          messages: [{ role: 'user' as const, content: 'Write the story' }],
          inputMessageCount: 1,
        }
      }),
    })

    await runProductionAgent({ taskId, runtime: deps })

    const contents = (deps.upsertMessage as ReturnType<typeof vi.fn>).mock.calls
      .map(([row]) => row as { role: string; content: string })
      .filter((row) => row.role === 'agent')
      .map((row) => row.content)
    expect(contents).toEqual(['I could not make the draft.'])
  })

  it('ENG-991 — two "nothing new" refusals end the turn with the fixed note, and the task records it', async () => {
    const nothingNew = (topic: string) => ({
      success: false,
      error: buildNothingNewMessage({ topic, days: 1, newestSourceDate: null }),
    })
    const deps = runtime({
      loadTask: vi.fn(async () => automationTask()),
      runAgentStream: vi.fn(async (input) => {
        input.finishLine?.observe('research_topic', nothingNew('Botim GCash partnership'))
        expect(input.finishLine?.reached()).toBe(false)
        await input.onStepEnd?.(step({ stepNumber: 0, text: 'Nothing on that; trying the wider beat.', finishReason: 'tool-calls' }))
        input.finishLine?.observe('research_topic', nothingNew('UAE fintech news'))
        expect(input.finishLine?.reached()).toBe(true)
        await input.onStepEnd?.(step({ stepNumber: 1, text: 'Still nothing.', finishReason: 'tool-calls' }))
        return { messages: [{ role: 'user' as const, content: 'Write the story' }], inputMessageCount: 1 }
      }),
    })

    await runProductionAgent({ taskId, runtime: deps })

    const rows = (deps.upsertMessage as ReturnType<typeof vi.fn>).mock.calls
      .map(([row]) => row as { role: string; messageType?: string; content: string })
      .filter((row) => row.role === 'agent' && row.messageType !== 'tool_call')
      .map((row) => row.content)
    expect(rows).toEqual([
      'Nothing on that; trying the wider beat.',
      'Nothing new today, so I made no piece rather than present older news as new. Nothing was published.'
        + '\n\nNothing on "UAE fintech news" published in the last 24 hours could be verified.',
    ])
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({
      status: 'completed',
      // ENG-2185: the fixed note is also the reason the bell and get_automation_result show.
      output: expect.objectContaining({
        nothingNew: true,
        stopReason: 'Nothing new today, so I made no piece rather than present older news as new. Nothing was published.'
          + ' Nothing on "UAE fintech news" published in the last 24 hours could be verified.',
      }),
    }))
  })

  it('ENG-1580 — an unattended turn that stops on purpose records its reason on the task', async () => {
    const deps = runtime({
      loadTask: vi.fn(async () => automationTask()),
      runAgentStream: vi.fn(async () => ({
        messages: [
          { role: 'user' as const, content: 'Write the story' },
          { role: 'assistant' as const, content: 'I stopped: the **source** is about a homestay cleaning bill, not a fine for alcohol.' },
        ],
        inputMessageCount: 1,
      })),
    })

    await runProductionAgent({ taskId, runtime: deps })

    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({
      status: 'completed',
      output: expect.objectContaining({ stopReason: 'I stopped: the source is about a homestay cleaning bill, not a fine for alcohol.' }),
    }))
  })

  it('ENG-1580 (review) — a turn cut off mid-tool-call records no stop reason (its narration is not one)', async () => {
    const deps = runtime({
      loadTask: vi.fn(async () => automationTask()),
      runAgentStream: vi.fn(async () => ({
        messages: [
          { role: 'user' as const, content: 'Write the story' },
          { role: 'assistant' as const, content: [{ type: 'text' as const, text: 'Let me make the reel now.' }, { type: 'tool-call' as const, toolCallId: 'c1', toolName: 'make_reel', input: {} }] },
        ],
        inputMessageCount: 1,
      })) as never,
    })

    await runProductionAgent({ taskId, runtime: deps })

    const output = ((deps.markTaskTerminal as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as { output?: Record<string, unknown> })?.output
    expect(output).not.toHaveProperty('stopReason')
  })

  it('ENG-991 — one "nothing new" then the model stops itself: its reply stands, the task still records it', async () => {
    const deps = runtime({
      loadTask: vi.fn(async () => automationTask()),
      runAgentStream: vi.fn(async (input) => {
        input.finishLine?.observe('research_topic', {
          success: false,
          error: buildNothingNewMessage({ topic: 'MENA fintech', days: 1, newestSourceDate: null }),
        })
        await input.onStepEnd?.(step({ stepNumber: 0, text: 'Nothing new today on MENA fintech.', finishReason: 'stop' }))
        return {
          messages: [
            { role: 'user' as const, content: 'Write the story' },
            { role: 'assistant' as const, content: 'Nothing new today on MENA fintech.' },
          ],
          inputMessageCount: 1,
        }
      }),
    })

    await runProductionAgent({ taskId, runtime: deps })

    const contents = (deps.upsertMessage as ReturnType<typeof vi.fn>).mock.calls
      .map(([row]) => row as { role: string; content: string })
      .filter((row) => row.role === 'agent')
      .map((row) => row.content)
    expect(contents).toEqual(['Nothing new today on MENA fintech.'])
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({
      // ENG-2185: the model's own reply is the reason.
      output: expect.objectContaining({ nothingNew: true, stopReason: 'Nothing new today on MENA fintech.' }),
    }))
  })

  it('ENG-2185 — one "nothing new" then a cut-off turn: its narration is never the reason', async () => {
    const deps = runtime({
      loadTask: vi.fn(async () => automationTask()),
      runAgentStream: vi.fn(async (input) => {
        input.finishLine?.observe('research_topic', {
          success: false,
          error: buildNothingNewMessage({ topic: 'MENA fintech', days: 1, newestSourceDate: null }),
        })
        return {
          messages: [
            { role: 'user' as const, content: 'Write the story' },
            { role: 'assistant' as const, content: [{ type: 'text' as const, text: 'Let me try another story.' }, { type: 'tool-call' as const, toolCallId: 'c1', toolName: 'research_topic', input: {} }] },
          ] as never,
          inputMessageCount: 1,
        }
      }),
    })

    await runProductionAgent({ taskId, runtime: deps })

    const output = ((deps.markTaskTerminal as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as { output?: Record<string, unknown> })?.output
    expect(output).toMatchObject({ nothingNew: true })
    expect(output).not.toHaveProperty('stopReason')
  })

  // The directive's own shape: the reply and complete_task in one step, so the last message is the tool's.
  const repliedAndCompleted = (text: string) => ({
    messages: [
      { role: 'user' as const, content: 'Write the story' },
      { role: 'assistant' as const, content: [{ type: 'text' as const, text }, { type: 'tool-call' as const, toolCallId: 'c1', toolName: 'complete_task', input: {} }] },
      { role: 'tool' as const, content: [{ type: 'tool-result' as const, toolCallId: 'c1', toolName: 'complete_task', output: { type: 'json' as const, value: { success: true } } }] },
    ] as never,
    inputMessageCount: 1,
    completedReply: text,
  })
  const terminalOutput = (deps: ReturnType<typeof runtime>) =>
    ((deps.markTaskTerminal as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as { output?: Record<string, unknown> }).output
  const oneNothingNew = { success: false, error: buildNothingNewMessage({ topic: 'MENA fintech', days: 1, newestSourceDate: null }) }

  it('ENG-2185 — a nothing-new reply written beside complete_task is the reason', async () => {
    const deps = runtime({
      loadTask: vi.fn(async () => automationTask()),
      runAgentStream: vi.fn(async (input) => {
        input.finishLine?.observe('research_topic', oneNothingNew)
        return repliedAndCompleted('Nothing new on **MENA fintech** today.')
      }),
    })
    await runProductionAgent({ taskId, runtime: deps })
    expect(terminalOutput(deps)).toMatchObject({ nothingNew: true, stopReason: 'Nothing new on MENA fintech today.' })
  })

  it('ENG-2185 — an ordinary no-draft reply written beside complete_task is the reason', async () => {
    const deps = runtime({
      loadTask: vi.fn(async () => automationTask()),
      runAgentStream: vi.fn(async () => repliedAndCompleted('I stopped: I have no tool for a brand video.')),
    })
    await runProductionAgent({ taskId, runtime: deps })
    expect(terminalOutput(deps)).toMatchObject({ stopReason: 'I stopped: I have no tool for a brand video.' })
    expect(terminalOutput(deps)).not.toHaveProperty('nothingNew')
  })

  it('ENG-2185 — the failure guard still rules out a reply, beside complete_task or not', async () => {
    const deps = runtime({
      loadTask: vi.fn(async () => automationTask()),
      runAgentStream: vi.fn(async (input) => {
        input.finishLine?.observe('research_topic', oneNothingNew)
        for (let i = 0; i < 3; i += 1) input.repeatedFailures?.observe('make_reel', {}, { success: false, error: 'no photo' })
        return repliedAndCompleted('All done.')
      }),
    })
    await runProductionAgent({ taskId, runtime: deps })
    expect(terminalOutput(deps)).toMatchObject({ nothingNew: true })
    expect(terminalOutput(deps)).not.toHaveProperty('stopReason')
  })

  it('ENG-2185 — a nothing-new turn that ends by itself with no words gets the plain reason', async () => {
    const deps = runtime({
      loadTask: vi.fn(async () => automationTask()),
      runAgentStream: vi.fn(async (input) => {
        input.finishLine?.observe('research_topic', oneNothingNew)
        await input.onStepEnd?.(step({ stepNumber: 1, text: '', finishReason: 'stop' }))
        return { messages: [{ role: 'user' as const, content: 'Write the story' }], inputMessageCount: 1 }
      }),
    })
    await runProductionAgent({ taskId, runtime: deps })
    expect(terminalOutput(deps)).toMatchObject({ nothingNew: true, stopReason: 'Its search found nothing new.' })
  })

  it('ENG-991 — a turn that made its draft never records "nothing new"', async () => {
    const deps = runtime({
      loadTask: vi.fn(async () => automationTask()),
      runAgentStream: vi.fn(async (input) => {
        input.finishLine?.observe('research_topic', {
          success: false,
          error: buildNothingNewMessage({ topic: 'x', days: 1, newestSourceDate: null }),
        })
        input.finishLine?.observe('generate_full_pipeline', pipelineResult)
        await input.onStepEnd?.(step({ stepNumber: 1, finishReason: 'tool-calls' }))
        return { messages: [{ role: 'user' as const, content: 'Write the story' }], inputMessageCount: 1 }
      }),
    })

    await runProductionAgent({ taskId, runtime: deps })

    const terminal = (deps.markTaskTerminal as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as { output?: Record<string, unknown> }
    expect(terminal.output?.nothingNew).toBeUndefined()
  })

  it('never gives a chat turn a finish line — a person reads the closing reply', async () => {
    const deps = runtime()
    await runProductionAgent({ taskId, runtime: deps })
    const input = (deps.runAgentStream as ReturnType<typeof vi.fn>).mock.calls[0][0] as { finishLine?: unknown }
    expect(input.finishLine).toBeUndefined()
  })
  it('ENG-924 — drops the narration of the step that made the draft; the summary is the one reply', async () => {
    const deps = runtime({
      loadTask: vi.fn(async () => automationTask()),
      runAgentStream: vi.fn(async (input) => {
        await input.onStepEnd?.(step({ stepNumber: 0, text: 'I will research the story first.', finishReason: 'tool-calls' }))
        input.finishLine?.observe('generate_full_pipeline', pipelineResult)
        await input.onStepEnd?.(step({
          stepNumber: 1,
          text: 'Now I\'ll generate the carousel from this research.',
          finishReason: 'tool-calls',
          toolCalls: [{ type: 'tool-call', toolCallId: 'gen-1', toolName: 'generate_full_pipeline' }] as never,
        }))
        return {
          messages: [{ role: 'user' as const, content: 'Write the story' }],
          inputMessageCount: 1,
        }
      }),
    })

    await runProductionAgent({ taskId, runtime: deps })

    const rows = (deps.upsertMessage as ReturnType<typeof vi.fn>).mock.calls
      .map(([row]) => row as { role: string; messageType?: string; content: string })
      .filter((row) => row.role === 'agent' && row.messageType !== 'tool_call')
      .map((row) => row.content)
    expect(rows).toEqual([
      'I will research the story first.',
      'Done. I made one Carousel 10 draft about “Fed holds rates” and saved it for review. Nothing was published.',
    ])
    // The chip for the pipeline call still lands.
    expect((deps.upsertMessage as ReturnType<typeof vi.fn>).mock.calls
      .some(([row]) => (row as { toolCallId?: string }).toolCallId === 'gen-1')).toBe(true)
  })
})

/**
 * ENG-924 — the chat said its answer twice: the model wrote the reply AND called complete_task in one
 * step, then wrote the reply again after the tool's empty result (12 of 12 doubled chat replies on
 * production, 1–2 Oct). That step is the reply now: the loop stops on it.
 */
describe('ENG-924 the answer is said once', () => {
  const completeCall = (id = 'complete-1') => ({ type: 'tool-call', toolCallId: id, toolName: 'complete_task' })
  const sole = new Set(['complete-1'])

  it('treats a step with text and only complete_task as the reply', () => {
    expect(stepRepliedAndCompleted(step({
      text: 'The carousel is in the feed for review.',
      finishReason: 'tool-calls',
      toolCalls: [completeCall()] as never,
    }), sole)).toBe(true)
  })

  it('keeps going when the step has no text, another tool beside it, or no tool at all', () => {
    expect(stepRepliedAndCompleted(step({ text: '  ', finishReason: 'tool-calls', toolCalls: [completeCall()] as never }), sole)).toBe(false)
    expect(stepRepliedAndCompleted(step({
      text: 'Generating now, then I am done.',
      finishReason: 'tool-calls',
      toolCalls: [
        { type: 'tool-call', toolCallId: 'gen-1', toolName: 'generate_full_pipeline' },
        completeCall(),
      ] as never,
    }), new Set(['complete-1', 'gen-1']))).toBe(false)
    expect(stepRepliedAndCompleted(step({ text: 'Here it is.', finishReason: 'stop' }), sole)).toBe(false)
    expect(stepRepliedAndCompleted(undefined, sole)).toBe(false)
  })

  it('keeps going when a call the SDK refused for bad input sat beside complete_task', async () => {
    // The step result never lists the refused call (buildStepResult drops `invalid` calls), so the
    // step alone looks like a clean finish. The assistant message the tool is handed still has it.
    const ids = new Set<string>()
    const execute = vi.fn(async (..._args: unknown[]) => ({ success: true, completed: true }))
    const tools = observeSoleCompletions({ complete_task: { execute } }, ids)
    const assistant = (calls: unknown[]) => [
      { role: 'user', content: 'Paint slide 2' },
      { role: 'assistant', content: [{ type: 'text', text: 'Applied artwork to slide 2.' }, ...calls] },
    ]

    await tools.complete_task.execute({ summary: 'done' }, {
      toolCallId: 'complete-1',
      messages: assistant([
        { type: 'tool-call', toolCallId: 'bad-1', toolName: 'resolve_no_photo_slides', input: { content_output_id: 'CAROUSEL_FORMAT' } },
        completeCall(),
      ]),
    })
    const replied = step({ text: 'Applied artwork to slide 2.', finishReason: 'tool-calls', toolCalls: [completeCall()] as never })
    expect(stepRepliedAndCompleted(replied, ids)).toBe(false)

    await tools.complete_task.execute({ summary: 'done' }, { toolCallId: 'complete-2', messages: assistant([completeCall('complete-2')]) })
    expect(stepRepliedAndCompleted(
      step({ text: 'Applied artwork to slide 2.', finishReason: 'tool-calls', toolCalls: [completeCall('complete-2')] as never }),
      ids,
    )).toBe(true)
    expect(execute).toHaveBeenCalledTimes(2)
  })
})

/**
 * ENG-1004 — "Before you begin, ask me as many clarifying questions as you need" was skipped on
 * production (piece 3799dd8d): the agent made the deck, then apologised. When the operator asks to be
 * asked first, every piece-making tool is held until ask_operator has come back.
 */
describe('ENG-1004 questions first', () => {
  function toolSet() {
    const calls: string[] = []
    const tool = (name: string) => ({
      execute: vi.fn(async (..._args: unknown[]): Promise<{ success: boolean; data: Record<string, unknown> }> => {
        calls.push(name)
        return { success: true, data: { tool: name } }
      }),
    })
    return {
      calls,
      tools: {
        research_topic: tool('research_topic'),
        generate_full_pipeline: tool('generate_full_pipeline'),
        generate_video: tool('generate_video'),
        edit_carousel_image: tool('edit_carousel_image'),
        ask_operator: tool('ask_operator'),
        complete_task: tool('complete_task'),
      },
    }
  }

  it('changes nothing when the operator did not ask, or when ask_operator is not offered', () => {
    const { tools } = toolSet()
    expect(holdPieceToolsUntilAsked(tools, false)).toBe(tools)
    const { ask_operator: _ask, ...withoutAsk } = tools
    expect(holdPieceToolsUntilAsked(withoutAsk, true)).toBe(withoutAsk)
  })

  it('refuses every piece-making tool until the operator has been asked, then lets it run', async () => {
    const { tools, calls } = toolSet()
    const held = holdPieceToolsUntilAsked(tools, true)

    await expect(held.generate_full_pipeline.execute({ modality: 'carousel' }, { toolCallId: 'gen-1' }))
      .resolves.toEqual({ success: false, error: QUESTIONS_FIRST_HOLD })
    await expect(held.generate_video.execute({}, { toolCallId: 'vid-1' }))
      .resolves.toEqual({ success: false, error: QUESTIONS_FIRST_HOLD })
    await expect(held.edit_carousel_image.execute({}, { toolCallId: 'edit-1' }))
      .resolves.toEqual({ success: false, error: QUESTIONS_FIRST_HOLD })
    // Looking at material is not making anything.
    await held.research_topic.execute({ topic: 'metro' }, { toolCallId: 'r-1' })
    expect(calls).toEqual(['research_topic'])

    await held.ask_operator.execute({ questions: [] }, { toolCallId: 'ask-1' })
    await held.generate_full_pipeline.execute({ modality: 'carousel' }, { toolCallId: 'gen-2' })
    expect(calls).toEqual(['research_topic', 'ask_operator', 'generate_full_pipeline'])
  })

  it('does not count an ask that threw as asked', async () => {
    const { tools, calls } = toolSet()
    tools.ask_operator.execute.mockRejectedValueOnce(new Error('questions are not configured'))
    const held = holdPieceToolsUntilAsked(tools, true)
    await expect(held.ask_operator.execute({}, { toolCallId: 'ask-1' })).rejects.toThrow()
    await expect(held.generate_full_pipeline.execute({}, { toolCallId: 'gen-1' }))
      .resolves.toEqual({ success: false, error: QUESTIONS_FIRST_HOLD })
    expect(calls).toEqual([])
  })

  it('holds a prose-question complete_task once, so ENG-924 does not end the turn before the ask', async () => {
    const { tools, calls } = toolSet()
    const ids = new Set<string>()
    const held = holdPieceToolsUntilAsked(observeSoleCompletions(tools, ids), true)
    const completeCall = (id: string) => ({ type: 'tool-call', toolCallId: id, toolName: 'complete_task' })
    const reply = 'Before I start: who is the audience, and what tone do you want?'
    const options = (id: string) => ({
      toolCallId: id,
      messages: [{ role: 'assistant', content: [{ type: 'text', text: reply }, completeCall(id)] }],
    })

    await expect(held.complete_task.execute({ summary: 'asked' }, options('c-1')))
      .resolves.toEqual({ success: false, error: QUESTIONS_FIRST_COMPLETION_HOLD })
    // The refused call never reached observeSoleCompletions, so the step is not the turn's end.
    expect(stepRepliedAndCompleted(
      step({ text: reply, finishReason: 'tool-calls', toolCalls: [completeCall('c-1')] as never }),
      ids,
    )).toBe(false)

    // Once only: a model that will not ask can still finish its turn.
    await held.complete_task.execute({ summary: 'asked' }, options('c-2'))
    expect(calls).toEqual(['complete_task'])
    expect(ids.has('c-2')).toBe(true)
  })

  it('lets complete_task through at once after the ask', async () => {
    const { tools, calls } = toolSet()
    const held = holdPieceToolsUntilAsked(tools, true)
    await held.ask_operator.execute({ questions: [] }, { toolCallId: 'ask-1' })
    await held.complete_task.execute({ summary: 'done' }, { toolCallId: 'c-1' })
    expect(calls).toEqual(['ask_operator', 'complete_task'])
  })

  it('ENG-1205: puts the pick on generate_full_pipeline even when the hold is not armed', async () => {
    const { tools } = toolSet()
    const pick = 'The operator answered your questions:\n- Who should this article speak to? — Writers using AI for drafts'
    tools.ask_operator.execute.mockResolvedValueOnce({ success: true, data: { answers: pick, skipped: false } })
    const wrapped = carryOperatorAnswersIntoPipeline(tools)

    await wrapped.ask_operator.execute({ questions: [] }, { toolCallId: 'ask-1' })
    await wrapped.generate_full_pipeline.execute(
      { modality: 'text', text_kind: 'article', format_description: 'a short article' },
      { toolCallId: 'gen-1' },
    )

    expect(tools.generate_full_pipeline.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        modality: 'text',
        instructions: expect.stringContaining('Writers using AI for drafts'),
      }),
      { toolCallId: 'gen-1' },
    )
  })

  it('uses the format-missing hold copy when that is the reason the turn is armed', async () => {
    const { tools } = toolSet()
    const held = holdPieceToolsUntilAsked(tools, true, { hold: FORMAT_MISSING_HOLD })
    await expect(held.generate_full_pipeline.execute({ modality: 'text' }, { toolCallId: 'gen-1' }))
      .resolves.toEqual({ success: false, error: FORMAT_MISSING_HOLD })
  })

  it('holds every registered tool outside the look-only allow list, including every generation tool', () => {
    const registered = new Set(AGENT_TOOL_REGISTRY.map((tool) => tool.name as string))
    // A stale name in the allow list would be a hole nobody sees.
    for (const name of TOOLS_ALLOWED_BEFORE_THE_ASK) expect(registered.has(name)).toBe(true)
    for (const name of GENERATION_TOOL_NAMES) expect(TOOLS_ALLOWED_BEFORE_THE_ASK.has(name)).toBe(false)
    for (const name of [
      'generate_full_pipeline', 'generate_video', 'edit_carousel_image', 'resolve_no_photo_slides', 'change_carousel_slides',
      'decompose_carousel_image', 'render_video', 'resolve_partial_video', 'publish_content',
      'review_content', 'reorder_video_scenes', 'reframe_as_opinion',
    ]) {
      expect(TOOLS_ALLOWED_BEFORE_THE_ASK.has(name)).toBe(false)
    }
    // Every allowed tool either only reads, or is a control tool, or looks at outside material.
    for (const tool of AGENT_TOOL_REGISTRY) {
      if (TOOLS_ALLOWED_BEFORE_THE_ASK.has(tool.name)) {
        expect(['read', 'control', 'external_effect']).toContain(tool.executionClass)
      }
    }
  })
})

describe('ENG-848 submitted-effect wait schedule', () => {
  it('checks sooner at first and keeps the full 300 s budget', async () => {
    const { submittedEffectWaitSeconds, MAX_SUBMITTED_OBSERVATIONS } = await import('../agent-tool-adapters')
    expect(submittedEffectWaitSeconds(1)).toBe(2)
    expect(submittedEffectWaitSeconds(6)).toBe(5)
    let total = 0
    for (let attempt = 1; attempt <= MAX_SUBMITTED_OBSERVATIONS; attempt += 1) total += submittedEffectWaitSeconds(attempt)
    expect(total).toBeGreaterThanOrEqual(300)
  })

  it('sleeps the scheduled time for the attempt it is on', async () => {
    const { sleep } = await import('workflow')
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
        return { messages: [{ role: 'user' as const, content: 'Write the story' }], inputMessageCount: 1 }
      }),
    })
    await runProductionAgent({ taskId, runtime: deps })
    expect(sleep).toHaveBeenCalledWith('2s')
  })
})

describe('ENG-848 observeToolResults', () => {
  it('hands each tool result to the finish line and returns it unchanged', async () => {
    const seen: Array<[string, unknown]> = []
    const tools = observeToolResults({
      generate_full_pipeline: {
        description: 'x',
        execute: vi.fn(async (..._args: unknown[]) => ({ success: true, data: { contentOutputId: 'co-1' } })),
      },
      research_topic: { description: 'y', execute: vi.fn(async (...args: unknown[]) => ({ echoed: args[0] })) },
    }, { observe: (name, result) => { seen.push([name, result]) }, reached: () => false })

    await expect(tools.research_topic.execute({ q: 1 }, { toolCallId: 't1' })).resolves.toEqual({ echoed: { q: 1 } })
    await tools.generate_full_pipeline.execute({}, { toolCallId: 't2' })
    expect(seen.map(([name]) => name)).toEqual(['research_topic', 'generate_full_pipeline'])
    expect(tools.research_topic.description).toBe('y')
  })

  it('is the identity when there is no finish line', () => {
    const tools = { a: { execute: async () => 1 } }
    expect(observeToolResults(tools, undefined)).toBe(tools)
  })
})

/**
 * ENG-848 — "Finishing up" after a carousel. Each runtime write is a durable step, so the order
 * they are awaited in is time the operator waits. These pin what may overlap and what may not.
 */
describe('ENG-848 turn-end persistence timing', () => {
  const toolStepWithText = step({
    stepNumber: 0,
    text: 'Now I will make the carousel.',
    finishReason: 'tool-calls',
    toolResults: [{
      type: 'tool-result',
      toolCallId: 'gen-call-1',
      toolName: 'generate_full_pipeline',
      output: { success: true, data: {} },
    }] as never,
  })
  const turn = () => vi.fn(async (input: any) => {
    await input.onStepEnd?.(toolStepWithText)
    await input.onStepEnd?.(step({ stepNumber: 1, text: 'Here is the carousel.', finishReason: 'stop' }))
    return {
      messages: [
        { role: 'user' as const, content: 'Write the story' },
        { role: 'assistant' as const, content: 'Here is the carousel.' },
      ],
      inputMessageCount: 1,
    }
  })

  it('writes the step telemetry without waiting for the chat rows', async () => {
    // Telemetry cannot finish until the chip row has been written. Written one after the other
    // (telemetry first, as before), this turn never ends.
    let openGate: () => void = () => {}
    const chipWritten = new Promise<void>((resolve) => { openGate = resolve })
    const deps = runtime({
      runAgentStream: turn(),
      appendEvent: vi.fn(async () => {
        await chipWritten
        return {}
      }),
      upsertMessage: vi.fn(async (input: { messageType?: string }) => {
        if (input.messageType === 'tool_call') openGate()
        return {}
      }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })
    const eventKeys = vi.mocked(deps.appendEvent).mock.calls.map(([event]) => event.eventKey)
    expect(eventKeys).toEqual(expect.arrayContaining([
      `${taskId}:step:0:end`,
      `${taskId}:step:0:end:tool:gen-call-1`,
      `${taskId}:step:1:end`,
    ]))
  })

  it('keeps the chat rows in order: the chip, then the text, then the next step', async () => {
    const deps = runtime({ runAgentStream: turn() })

    await runProductionAgent({ taskId, runtime: deps })

    const written = vi.mocked(deps.upsertMessage).mock.calls
      .map(([row]) => row.eventKey)
      .filter((key) => key.startsWith(taskId))
    expect(written).toEqual([
      `${taskId}:tool-call:gen-call-1`,
      `${taskId}:assistant:0`,
      `${taskId}:assistant:1`,
    ])
  })

  it('still fails the turn when the reply cannot be saved, after the telemetry settles', async () => {
    const deps = runtime({
      runAgentStream: turn(),
      upsertMessage: vi.fn(async (input: { eventKey: string }) => {
        if (input.eventKey.includes(':assistant:')) throw new Error('message store down')
        return {}
      }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).rejects.toThrow('message store down')
    expect(deps.appendEvent).toHaveBeenCalledWith(expect.objectContaining({
      eventKey: `${taskId}:step:0:end:tool:gen-call-1`,
    }))
    expect(deps.markTaskTerminal).toHaveBeenCalledTimes(1)
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }))
  })

  it('marks the task completed before the title, the rejection record and the preference nap', async () => {
    const deps = runtime({ runAgentStream: turn() })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })

    const terminalAt = vi.mocked(deps.markTaskTerminal).mock.invocationCallOrder[0]
    const replySavedAt = Math.max(...vi.mocked(deps.upsertMessage).mock.invocationCallOrder)
    expect(replySavedAt).toBeLessThan(terminalAt)
    expect(vi.mocked(deps.generateConversationTitle).mock.invocationCallOrder[0]).toBeGreaterThan(terminalAt)
    expect(vi.mocked(deps.enqueuePreferenceNap).mock.invocationCallOrder[0]).toBeGreaterThan(terminalAt)
    expect(deps.markTaskTerminal).toHaveBeenCalledTimes(1)
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({ status: 'completed' }))
  })

  it('stays completed when the title and the nap fail after the terminal write', async () => {
    const deps = runtime({
      runAgentStream: turn(),
      generateConversationTitle: vi.fn(async () => { throw new Error('title model down') }),
      enqueuePreferenceNap: vi.fn(async () => { throw new Error('nap start failed') }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'completed',
    })
    expect(deps.markTaskTerminal).toHaveBeenCalledTimes(1)
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({ status: 'completed' }))
  })
})

/**
 * ENG-1001 — a 4th request in a workspace whose 3 compute slots are busy used to fail on the spot
 * ("Workspace agent capacity is full", `workflow_agent_failed`) with nothing in the chat. It now
 * waits in line, shows as `waiting_for_slot`, starts by itself, and says so plainly if 10 minutes
 * pass without a free slot.
 */
describe('ENG-1001 waiting in line for a compute slot', () => {
  const base = Date.parse('2026-10-02T00:00:00.000Z')

  /** A clock that moves ten seconds every time it is read, like the workflow clock across sleeps. */
  function tickingClock(stepMs = 10_000) {
    let t = base
    return vi.fn(() => {
      const now = new Date(t)
      t += stepMs
      return now
    })
  }

  beforeEach(async () => {
    const { sleep } = await import('workflow')
    vi.mocked(sleep).mockClear()
  })

  it('parks a full-workspace turn as waiting, retries on a sleep, and runs once a slot frees', async () => {
    const deps = runtime({
      acquireComputeSlot: vi.fn()
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true),
      now: tickingClock(),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toEqual({
      status: 'completed',
      taskId,
    })

    const { sleep } = await import('workflow')
    expect(deps.markWaitingForSlot).toHaveBeenCalledTimes(1)
    expect(deps.markWaitingForSlot).toHaveBeenCalledWith(taskId)
    expect(sleep).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledWith('10s')
    expect(deps.acquireComputeSlot).toHaveBeenCalledTimes(3)
    expect(deps.runAgentStream).toHaveBeenCalledTimes(1)
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({ status: 'completed' }))
  })

  it('does not park or sleep when a slot is free on the first try', async () => {
    const deps = runtime()
    await runProductionAgent({ taskId, runtime: deps })
    const { sleep } = await import('workflow')
    expect(deps.markWaitingForSlot).not.toHaveBeenCalled()
    expect(sleep).not.toHaveBeenCalled()
  })

  it('after 10 minutes tells the operator in the chat and ends the turn without running the model', async () => {
    const deps = runtime({
      acquireComputeSlot: vi.fn(async () => false),
      now: tickingClock(),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toEqual({
      status: 'capacity_timeout',
      taskId,
    })

    const { sleep } = await import('workflow')
    // 10 minutes at 10 s a try, on a clock read once per try — not one try more than the window.
    expect(vi.mocked(sleep).mock.calls.length).toBeGreaterThanOrEqual(59)
    expect(vi.mocked(sleep).mock.calls.length).toBeLessThanOrEqual(61)
    expect(deps.runAgentStream).not.toHaveBeenCalled()
    expect(deps.upsertMessage).toHaveBeenCalledWith(expect.objectContaining({
      taskId,
      conversationId,
      eventKey: `${taskId}:capacity-timeout`,
      role: 'agent',
      content: COMPUTE_SLOT_TIMEOUT_NOTICE,
    }))
    expect(deps.markTaskTerminal).toHaveBeenCalledTimes(1)
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({
      status: 'failed',
      errorCode: 'workspace_capacity_timeout',
    }))
    expect(deps.releaseComputeSlot).not.toHaveBeenCalled()
  })

  it('the notice it writes passes the message store schema', async () => {
    const deps = runtime({ acquireComputeSlot: vi.fn(async () => false), now: tickingClock() })
    await runProductionAgent({ taskId, runtime: deps })
    const notice = vi.mocked(deps.upsertMessage).mock.calls
      .map(([call]) => call)
      .find((call) => call.eventKey.endsWith(':capacity-timeout'))!
    expect(agentMessageMetadataSchema.safeParse(notice.metadata).success).toBe(true)
  })

  it('cannot loop forever on a clock that never moves', async () => {
    const deps = runtime({
      acquireComputeSlot: vi.fn(async () => false),
      now: vi.fn(() => new Date(base)),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'capacity_timeout',
    })
    const { sleep } = await import('workflow')
    expect(vi.mocked(sleep).mock.calls.length).toBe(120)
  })

  it('a turn coming back from an approval waits in line too, and explains itself mid-turn if it never gets back in', async () => {
    let toolError: string | null = null
    const deps = runtime({
      // First acquire starts the turn; every one after the approval finds the workspace full.
      acquireComputeSlot: vi.fn()
        .mockResolvedValueOnce(true)
        .mockResolvedValue(false),
      now: tickingClock(),
      runAgentStream: vi.fn(async (input) => {
        try {
          await input.requestApproval?.({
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
        } catch (error) {
          // The real stream turns a tool throw into a tool result the model reads.
          toolError = (error as Error).message
        }
        return {
          messages: [{ role: 'user' as const, content: 'Write the story' }],
          inputMessageCount: 1,
        }
      }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toEqual({
      status: 'capacity_timeout',
      taskId,
    })
    expect(toolError).toMatch(/do not call another tool/i)
    expect(deps.markWaitingForSlot).toHaveBeenCalledTimes(1)
    expect(deps.upsertMessage).toHaveBeenCalledWith(expect.objectContaining({
      eventKey: `${taskId}:capacity-timeout`,
      content: COMPUTE_SLOT_TIMEOUT_MID_TURN_NOTICE,
    }))
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({
      status: 'failed',
      errorCode: 'workspace_capacity_timeout',
    }))
    expect(deps.markTaskTerminal).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'completed' }))
  })

  it('a slot timeout that escapes the stream still gets the plain explanation, not the generic failure', async () => {
    const deps = runtime({
      acquireComputeSlot: vi.fn()
        .mockResolvedValueOnce(true)
        .mockResolvedValue(false),
      now: tickingClock(),
      runAgentStream: vi.fn(async (input) => {
        await input.requestApproval?.({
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
        throw new Error('unreachable')
      }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'capacity_timeout',
    })
    expect(deps.markTaskTerminal).toHaveBeenCalledTimes(1)
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({
      errorCode: 'workspace_capacity_timeout',
    }))
    expect(deps.upsertMessage).toHaveBeenCalledWith(expect.objectContaining({
      content: COMPUTE_SLOT_TIMEOUT_MID_TURN_NOTICE,
    }))
  })

  it('tells the model loop to stop after a mid-turn timeout, so it writes nothing more', async () => {
    let stopAfterTimeout: boolean | undefined
    const deps = runtime({
      acquireComputeSlot: vi.fn()
        .mockResolvedValueOnce(true)
        .mockResolvedValue(false),
      now: tickingClock(),
      runAgentStream: vi.fn(async (input) => {
        expect(input.stopTurn?.()).toBe(false)
        await input.requestApproval?.({
          toolName: 'publish_content',
          toolCallId: 'model-call-123',
          actionType: 'publish_content',
          safeSummary: 'Publish approved content to youtube',
          actionHash: 'sha256:approved',
          resourceVersions: { contentOutputId: 'out-1', version: 3 },
          platform: null,
          accountId: null,
          quotedMaxCredits: 0,
        }).catch(() => undefined)
        stopAfterTimeout = input.stopTurn?.()
        return {
          messages: [{ role: 'user' as const, content: 'Write the story' }],
          inputMessageCount: 1,
        }
      }),
    })

    await runProductionAgent({ taskId, runtime: deps })
    expect(stopAfterTimeout).toBe(true)
  })

  it('never gives up while a submitted long step is in flight — a paid job must not be abandoned', async () => {
    const acquire = vi.fn().mockResolvedValueOnce(true)
    // Far past the 10-minute window (70 tries at 10 s), then a slot frees.
    for (let i = 0; i < 70; i += 1) acquire.mockResolvedValueOnce(false)
    acquire.mockResolvedValue(true)
    const deps = runtime({
      acquireComputeSlot: acquire,
      now: tickingClock(),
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

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toEqual({
      status: 'completed',
      taskId,
    })
    expect(acquire).toHaveBeenCalledTimes(72)
    expect(deps.markTaskTerminal).not.toHaveBeenCalledWith(expect.objectContaining({
      errorCode: 'workspace_capacity_timeout',
    }))
  })
})

/**
 * ENG-1018 — Stop on a turn parked on a question or in the slot queue used to 400 in the database.
 * With that fixed, Stop cancels the workflow run and none of this runs again. These pin the case
 * where the cancel did NOT reach the run: the task is already `cancelling`, the next slot acquire is
 * refused, and that refusal must end the turn as a Stop — settled, never marked `failed`, and with
 * no model call after it.
 */
describe('ENG-1018 a Stop that reaches a parked turn', () => {
  const refused = () => new Error('acquire compute slot: task cannot acquire compute from status cancelling')

  function stoppedAfterFirstLoad() {
    return vi.fn()
      .mockResolvedValueOnce({
        id: taskId,
        triggerType: 'chat',
        workspaceId,
        actorUserId,
        conversationId,
        input: { message: 'Write the story' },
        status: 'dispatching',
      })
      .mockResolvedValue({
        id: taskId,
        triggerType: 'chat',
        workspaceId,
        actorUserId,
        conversationId,
        input: { message: 'Write the story' },
        status: 'cancelling',
      })
  }

  beforeEach(async () => {
    const { sleep } = await import('workflow')
    vi.mocked(sleep).mockClear()
  })

  it('a turn stopped while waiting for a free slot ends as a Stop and never runs the model', async () => {
    const deps = runtime({
      loadTask: stoppedAfterFirstLoad(),
      acquireComputeSlot: vi.fn()
        .mockResolvedValueOnce(false)
        .mockRejectedValue(refused()),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toEqual({
      status: 'stopped',
      taskId,
    })
    expect(deps.runAgentStream).not.toHaveBeenCalled()
    expect(deps.settleCancellation).toHaveBeenCalledWith(taskId)
    expect(deps.markTaskTerminal).not.toHaveBeenCalled()
    // Never took a slot, so there is none to hand back.
    expect(deps.releaseComputeSlot).not.toHaveBeenCalled()
    // Stopped on the first retry: it does not keep sleeping in a line it has left.
    const { sleep } = await import('workflow')
    expect(sleep).toHaveBeenCalledTimes(1)
  })

  it('a turn stopped on a question card ends as a Stop, and the model gets no further step', async () => {
    let toolResult: unknown
    let stopAfter: boolean | undefined
    const deps = runtime({
      loadTask: stoppedAfterFirstLoad(),
      // Starts the turn, then is refused on the way back from the question.
      acquireComputeSlot: vi.fn()
        .mockResolvedValueOnce(true)
        .mockRejectedValue(refused()),
      runAgentStream: vi.fn(async (input) => {
        try {
          toolResult = await input.askOperator?.({
            toolCallId: 'ask-1',
            questions: [{ question: 'Which angle?', options: ['Cost', 'Route'] }],
          })
        } catch (error) {
          // The real stream turns a tool throw into a tool result the model reads.
          toolResult = (error as Error).message
        }
        stopAfter = input.stopTurn?.()
        return {
          messages: [{ role: 'user' as const, content: 'Write the story' }],
          inputMessageCount: 1,
        }
      }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toEqual({
      status: 'stopped',
      taskId,
    })
    expect(String(toolResult)).toMatch(/stopped/i)
    expect(stopAfter).toBe(true)
    expect(deps.settleCancellation).toHaveBeenCalledWith(taskId)
    expect(deps.markTaskTerminal).not.toHaveBeenCalled()
  })

  it('a Stop that surfaces as any other error is settled, not marked failed', async () => {
    const deps = runtime({
      loadTask: stoppedAfterFirstLoad(),
      runAgentStream: vi.fn(async () => {
        throw new Error('Agent task is cancelling')
      }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toEqual({
      status: 'stopped',
      taskId,
    })
    expect(deps.markTaskTerminal).not.toHaveBeenCalled()
    expect(deps.releaseComputeSlot).toHaveBeenCalledWith(taskId, `workflow-agent:${taskId}`)
    expect(deps.settleCancellation).toHaveBeenCalledWith(taskId)
  })

  it('a stop on a submitted long step is settled through the ledger, never marked failed', async () => {
    const deps = runtime({
      loadTask: stoppedAfterFirstLoad(),
      acquireComputeSlot: vi.fn()
        .mockResolvedValueOnce(true)
        .mockRejectedValue(refused()),
      // The settlement keeps a task with a submitted effect in `cancelling`.
      settleCancellation: vi.fn(async () => ({ status: 'cancelling', pendingEffectIds: ['effect-1'] })),
      runAgentStream: vi.fn(async (input) => {
        await input.waitForSubmittedEffect?.({
          effectId: 'effect-1',
          taskId,
          toolCallId: 'model-call-123',
          toolName: 'render_video',
          operationKey: 'submit_render',
          attempt: 1,
        }).catch(() => undefined)
        return {
          messages: [{ role: 'user' as const, content: 'Write the story' }],
          inputMessageCount: 1,
        }
      }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).resolves.toMatchObject({
      status: 'stopped',
    })
    expect(deps.settleCancellation).toHaveBeenCalledWith(taskId)
    expect(deps.markTaskTerminal).not.toHaveBeenCalled()
  })

  it('a real failure on a task nobody stopped is still marked failed', async () => {
    const deps = runtime({
      runAgentStream: vi.fn(async () => {
        throw new Error('model exploded')
      }),
    })

    await expect(runProductionAgent({ taskId, runtime: deps })).rejects.toThrow('model exploded')
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }))
    expect(deps.settleCancellation).not.toHaveBeenCalled()
  })
})
