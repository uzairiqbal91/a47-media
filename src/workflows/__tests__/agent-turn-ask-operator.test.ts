/**
 * ENG-478 U0 — the `user_input` round trip, asserted at the seam that has never once run.
 *
 * `createTaskInputWaitHook` shipped on 2026-07-22 with ZERO callers, and `runtime.beginWait` has
 * only ever been called with `'approval'` and `'external_job'`. So the thing worth testing is not
 * that a helper exists — it is that the turn REACHES it. Every assertion below is about wiring:
 * which dependency was called, with what reason, and in what order.
 *
 * See docs/CLARIFYING-QUESTIONS.md — D2a (one wait for the whole set), D6 (24h stop), trap 2
 * (release the compute slot), trap 7 (assert the wiring, not the helper).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ClarifyingQuestion } from '@/lib/agent/clarifying-questions'
import { runProductionAgent, type ProductionAgentRuntime } from '../agent-turn'

const taskId = '11111111-1111-4111-8111-111111111111'
const workspaceId = '22222222-2222-4222-8222-222222222222'
const actorUserId = '33333333-3333-4333-8333-333333333333'
const conversationId = '44444444-4444-4444-8444-444444444444'
const inputId = '77777777-7777-4777-8777-777777777777'

const QUESTIONS: ClarifyingQuestion[] = [
  { question: 'Which angle should I take?', options: ['The regulatory angle', 'What it costs'] },
  { question: 'How long should it run?', options: ['About 600 words', 'About 1,000 words'] },
]

function runtime(overrides: Partial<ProductionAgentRuntime> = {}): ProductionAgentRuntime {
  return {
    bindWorkflowRun: vi.fn(async () => ({ won: true, runId: 'run-1' })),
    loadTask: vi.fn(async () => ({
      id: taskId,
      workspaceId,
      actorUserId,
      conversationId,
      triggerType: 'chat',
      input: { message: 'Write the story' },
      status: 'dispatching',
    })),
    resolveActor: vi.fn(async () => ({ ok: true as const })),
    buildSystemPrompt: vi.fn(async () => ({ prompt: 'System prompt', enabledTools: [] })),
    loadHistory: vi.fn(async () => []),
    loadPriorAttachments: vi.fn(async () => null),
    generateConversationTitle: vi.fn(async () => 'Generated title'),
    enqueuePreferenceNap: vi.fn(async () => ({ started: false })),
    upsertMessage: vi.fn(async () => ({})),
    appendEvent: vi.fn(async () => ({})),
    markTaskTerminal: vi.fn(async () => true),
    beginWait: vi.fn(async () => 1),
    createApprovalRequest: vi.fn(async () => ({ id: '55555555-5555-4555-8555-555555555555' })),
    loadApprovalRequest: vi.fn(async () => null),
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
        answers: [
          { questionIndex: 0, source: 'option' as const, optionIndex: 0, answer: 'The regulatory angle' },
          { questionIndex: 1, source: 'option' as const, optionIndex: 1, answer: 'About 1,000 words' },
        ],
      },
    })),
    waitForOperatorAnswers: vi.fn(async () => ({ outcome: 'received' as const, inputId })),
    releaseAskedUrls: vi.fn(async () => 0),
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
    runAgentStream: vi.fn(async () => ({
      messages: [{ role: 'user' as const, content: 'Write the story' }],
      inputMessageCount: 1,
    })),
    now: vi.fn(() => new Date('2026-09-01T00:00:00.000Z')),
    ...overrides,
  } as ProductionAgentRuntime
}

/**
 * Drives the tool exactly as the adapter does, and hands the result back for assertion.
 *
 * `swallow` reproduces the real runtime's behaviour, and it is the whole point of the expiry
 * tests below. `@ai-sdk/workflow`'s `executeTool` wraps every tool `execute` in try/catch and
 * converts a throw into a tool RESULT the model reads as text — it never propagates. A stub that
 * lets the throw escape tests a stack that does not exist, and that is exactly how the first
 * version of this feature shipped an expiry that silently became "guess anyway".
 */
function streamThatAsks(capture: { result?: unknown }, options: { swallow?: boolean } = {}) {
  return vi.fn(async (input: Parameters<ProductionAgentRuntime['runAgentStream']>[0]) => {
    try {
      capture.result = await input.askOperator?.({
        toolCallId: 'model-call-ask-1',
        questions: QUESTIONS,
      })
    } catch (error) {
      if (!options.swallow) throw error
      capture.result = { swallowedByRuntime: String(error) }
    }
    return {
      messages: [{ role: 'user' as const, content: 'Write the story' }],
      inputMessageCount: 1,
    }
  })
}

describe('ask_operator durable wait', () => {
  beforeEach(() => vi.clearAllMocks())

  it('begins a user_input wait, writes ONE question set, and resumes with the answers', async () => {
    const order: string[] = []
    const capture: { result?: unknown } = {}
    const deps = runtime({
      beginWait: vi.fn(async (waitInput) => {
        order.push(`begin:${waitInput.reason}`)
        return 4
      }),
      createQuestionSet: vi.fn(async () => {
        order.push('create-questions')
        return { id: '66666666-6666-4666-8666-666666666666' }
      }),
      waitForOperatorAnswers: vi.fn(async () => {
        order.push('hook')
        return { outcome: 'received' as const, inputId }
      }),
      loadTaskInput: vi.fn(async () => {
        order.push('reload-input')
        return {
          wait_sequence: 4,
          content: {
            message: 'The regulatory angle',
            answers: [
              { questionIndex: 0, source: 'option' as const, optionIndex: 0, answer: 'The regulatory angle' },
              { questionIndex: 1, source: 'option' as const, optionIndex: 1, answer: 'About 1,000 words' },
            ],
          },
        }
      }),
      closeQuestionSet: vi.fn(async () => {
        order.push('close')
        return {}
      }),
    })
    deps.runAgentStream = streamThatAsks(capture)

    await expect(runProductionAgent({ taskId, runtime: deps }))
      .resolves.toMatchObject({ status: 'completed' })

    // THE assertion this whole unit exists for: the turn reaches `beginWait` with `user_input`.
    // Before ENG-478 this reason was declared in the contracts and never once produced.
    expect(order).toEqual(['begin:user_input', 'hook', 'create-questions', 'reload-input', 'close'])
    expect(deps.beginWait).toHaveBeenCalledWith({
      taskId,
      expectedStatus: 'running',
      reason: 'user_input',
      currentStage: 'ask_operator',
    })
  })

  it('ENG-1211 — arms the resume hook before the question set is visible', async () => {
    const order: string[] = []
    const capture: { result?: unknown } = {}
    let finishWait: ((wake: { outcome: 'received'; inputId: string }) => void) | undefined
    const pending = new Promise<{ outcome: 'received'; inputId: string }>((resolve) => {
      finishWait = resolve
    })
    const deps = runtime({
      beginWait: vi.fn(async () => {
        order.push('begin')
        return 1
      }),
      armOperatorAnswerHook: vi.fn(async () => {
        order.push('arm')
        return { pending }
      }),
      createQuestionSet: vi.fn(async () => {
        order.push('create-questions')
        finishWait?.({ outcome: 'received', inputId })
        return { id: '66666666-6666-4666-8666-666666666666' }
      }),
      loadTaskInput: vi.fn(async () => {
        order.push('reload-input')
        return {
          wait_sequence: 1,
          content: { message: 'The regulatory angle' },
        }
      }),
      closeQuestionSet: vi.fn(async () => {
        order.push('close')
        return {}
      }),
    })
    deps.runAgentStream = streamThatAsks(capture)

    await expect(runProductionAgent({ taskId, runtime: deps }))
      .resolves.toMatchObject({ status: 'completed' })

    expect(order).toEqual(['begin', 'arm', 'create-questions', 'reload-input', 'close'])
    expect(deps.waitForOperatorAnswers).not.toHaveBeenCalled()
  })

  it('writes one question set for the whole walk-through, never one per question', async () => {
    const capture: { result?: unknown } = {}
    const deps = runtime()
    deps.runAgentStream = streamThatAsks(capture)

    await runProductionAgent({ taskId, runtime: deps })

    // D2a. Two questions, ONE wait and ONE row — the operator steps between them client-side.
    // A wait per question costs a compute-slot release and re-acquire on every tap.
    expect(deps.beginWait).toHaveBeenCalledTimes(1)
    expect(deps.createQuestionSet).toHaveBeenCalledTimes(1)
    expect(deps.createQuestionSet).toHaveBeenCalledWith(expect.objectContaining({
      taskId,
      workspaceId,
      waitSequence: 1,
      toolCallId: 'model-call-ask-1',
      questions: QUESTIONS,
      requestedBy: actorUserId,
      // D6 — a real deadline, 24h out. Approvals record one and race nothing; this one is raced.
      expiresAt: '2026-09-02T00:00:00.000Z',
    }))
  })

  it('releases the compute slot for the wait and reacquires it afterwards', async () => {
    const capture: { result?: unknown } = {}
    const deps = runtime()
    deps.runAgentStream = streamThatAsks(capture)

    await runProductionAgent({ taskId, runtime: deps })

    // Trap 2. Once at the start of the turn, once after the human answers. Miss the second and the
    // task holds a workspace concurrency slot for as long as the operator takes to click.
    expect(deps.acquireComputeSlot).toHaveBeenCalledTimes(2)
  })

  it('hands the model the answers in question order, flagged as not skipped', async () => {
    const capture: { result?: unknown } = {}
    const deps = runtime()
    deps.runAgentStream = streamThatAsks(capture)

    await runProductionAgent({ taskId, runtime: deps })

    expect(capture.result).toEqual({
      success: true,
      data: {
        answers: 'The operator answered your questions:\n'
          + '- Which angle should I take? — The regulatory angle\n'
          + '- How long should it run? — About 1,000 words',
        skipped: false,
      },
    })
  })

  it('records how the ask was answered, in counts only', async () => {
    const capture: { result?: unknown } = {}
    const deps = runtime({
      loadTaskInput: vi.fn(async () => ({
        wait_sequence: 1,
        content: {
          message: 'answers',
          answers: [
            { questionIndex: 0, source: 'option' as const, optionIndex: 0, answer: 'The regulatory angle' },
            { questionIndex: 1, source: 'free_text' as const, optionIndex: null, answer: 'about 800 words' },
          ],
        },
      })),
    })
    deps.runAgentStream = streamThatAsks(capture)

    await runProductionAgent({ taskId, runtime: deps })

    // D9. A declared metric with no writer reports nothing forever, so assert the EMIT, not the
    // schema — the schema is pinned separately in the tool suite.
    expect(deps.appendEvent).toHaveBeenCalledWith(expect.objectContaining({
      eventType: 'clarifying_answered',
      metadata: expect.objectContaining({
        clarifyingAsk: {
          questionCount: 2,
          optionAnswers: 1,
          freeTextAnswers: 1,
          skippedAnswers: 0,
          askedUrlsReleased: 0,
        },
      }),
    }))
    // The operator's own words are never in it — this table is browser-readable through RLS.
    const call = (deps.appendEvent as ReturnType<typeof vi.fn>).mock.calls
      .find(([event]) => event.eventType === 'clarifying_answered')
    expect(JSON.stringify(call?.[0])).not.toContain('about 800 words')
    expect(deps.upsertMessage).toHaveBeenCalledWith(expect.objectContaining({
      eventKey: `${taskId}:interview:1`,
      messageType: 'structured_choice',
      content: 'Asked and answered:\n'
        + '- Which angle should I take? → The regulatory angle\n'
        + '- How long should it run? → about 800 words',
      metadata: expect.objectContaining({
        toolName: 'ask_operator',
        done: true,
      }),
    }))
  })

  it('tells the model to state its assumption when a question was skipped', async () => {
    const capture: { result?: unknown } = {}
    const deps = runtime({
      loadTaskInput: vi.fn(async () => ({
        wait_sequence: 1,
        content: {
          message: 'The regulatory angle',
          answers: [
            { questionIndex: 0, source: 'option' as const, optionIndex: 0, answer: 'The regulatory angle' },
            { questionIndex: 1, source: 'skipped' as const, optionIndex: null, answer: '' },
          ],
        },
      })),
    })
    deps.runAgentStream = streamThatAsks(capture)

    await runProductionAgent({ taskId, runtime: deps })

    // D11 — a skip is stated, never omitted. Omitting it lets the model invent an answer the
    // operator never gave and present it as theirs.
    expect(capture.result).toMatchObject({
      success: true,
      data: {
        answers: expect.stringContaining('SKIPPED. Proceed on your best assumption'),
        skipped: true,
      },
    })
  })

  it('stops the task when nobody answers, EVEN THOUGH the runtime swallows tool errors', async () => {
    const capture: { result?: unknown } = {}
    const deps = runtime({
      waitForOperatorAnswers: vi.fn(async () => ({ outcome: 'expired' as const })),
    })
    // `swallow: true` is the real stack. The turn must still end, and it must end from the
    // generator — not by a throw escaping the tool, which cannot happen in production.
    deps.runAgentStream = streamThatAsks(capture, { swallow: true })

    // D6 — Andre's decision. Stop and flag, never a silent best guess 24 hours later.
    await expect(runProductionAgent({ taskId, runtime: deps }))
      .rejects.toThrow(/No answer to the agent's questions after 24 hours/)

    expect(deps.closeQuestionSet).toHaveBeenCalledWith({
      taskId,
      waitSequence: 1,
      status: 'expired',
    })
    expect(deps.markTaskTerminal).toHaveBeenCalledWith(expect.objectContaining({
      status: 'failed',
    }))
    // The tool told the model to stop rather than throwing at it.
    expect(capture.result).toEqual({
      success: false,
      error: expect.stringContaining('never answered'),
    })
  })

  it('persists nothing the model said after a failed ask', async () => {
    const capture: { result?: unknown } = {}
    const deps = runtime({
      waitForOperatorAnswers: vi.fn(async () => ({ outcome: 'expired' as const })),
    })
    deps.runAgentStream = streamThatAsks(capture, { swallow: true })

    await expect(runProductionAgent({ taskId, runtime: deps })).rejects.toThrow()

    // Whatever a model writes after being told the operator never answered is a guess nobody
    // sanctioned. It must not reach the conversation or the feed.
    expect(deps.upsertMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ role: 'assistant' }),
    )
  })

  it('refuses answers committed against a different wait, and leaves no pending row behind', async () => {
    const capture: { result?: unknown } = {}
    const deps = runtime({
      beginWait: vi.fn(async () => 4),
      loadTaskInput: vi.fn(async () => ({
        wait_sequence: 9,
        content: { message: 'stale', answers: undefined },
      })),
    })
    deps.runAgentStream = streamThatAsks(capture, { swallow: true })

    await expect(runProductionAgent({ taskId, runtime: deps }))
      .rejects.toThrow('Operator answers no longer match the question that was asked')

    // This arm used to return early without closing the set, stranding a `pending` row for a wait
    // that will never be answered.
    expect(deps.closeQuestionSet).toHaveBeenCalledWith({
      taskId,
      waitSequence: 4,
      status: 'expired',
    })
  })

  // ─── D7, guard 2. The single most likely production defect in this ticket. ───
  for (const triggerType of ['automation', 'cron'] as const) {
    it(`refuses to open a wait on an unattended ${triggerType} run, and never calls beginWait`, async () => {
      const capture: { result?: unknown } = {}
      const deps = runtime({
        loadTask: vi.fn(async () => ({
          id: taskId,
          workspaceId,
          actorUserId,
          conversationId,
          triggerType,
          input: { message: 'Write the story' },
          status: 'dispatching',
        })),
      })
      deps.runAgentStream = streamThatAsks(capture)

      // The run COMPLETES. Refusing beats throwing: a cron that asks should still finish its
      // draft on a stated assumption, not die. #733 was nine hourly runs producing nothing.
      await expect(runProductionAgent({ taskId, runtime: deps }))
        .resolves.toMatchObject({ status: 'completed' })

      // Nothing was parked. This is the assertion that matters — a `beginWait` here is a task
      // hung for 24 hours on a human who does not exist.
      expect(deps.beginWait).not.toHaveBeenCalled()
      expect(deps.createQuestionSet).not.toHaveBeenCalled()
      expect(deps.waitForOperatorAnswers).not.toHaveBeenCalled()
      expect(capture.result).toEqual({
        success: false,
        error: expect.stringContaining('No human is watching this run'),
      })
    })
  }

  it('does not derive the unattended guard from the strip list it is meant to back up', async () => {
    const capture: { result?: unknown } = {}
    // An automation task whose `forbiddenTools` was NOT populated — the exact hole guard 1 leaves.
    // Guard 2 must still hold, or the two guards are really one guard written twice.
    const deps = runtime({
      loadTask: vi.fn(async () => ({
        id: taskId,
        workspaceId,
        actorUserId,
        conversationId,
        triggerType: 'automation',
        input: { message: 'Write the story', forbiddenTools: [] },
        status: 'dispatching',
      })),
    })
    deps.runAgentStream = streamThatAsks(capture)

    await runProductionAgent({ taskId, runtime: deps })

    expect(deps.beginWait).not.toHaveBeenCalled()
  })

  it('accepts a bare prose reply from the pre-ENG-478 textarea path', async () => {
    const capture: { result?: unknown } = {}
    const deps = runtime({
      loadTaskInput: vi.fn(async () => ({
        wait_sequence: 1,
        content: { message: 'Do the regulatory one, short.' },
      })),
    })
    deps.runAgentStream = streamThatAsks(capture)

    await runProductionAgent({ taskId, runtime: deps })

    // The bare textarea has shipped since July and still posts `{ message }` with no answer set.
    // It must keep working, or ENG-478 breaks the only reply path that exists today.
    expect(capture.result).toEqual({
      success: true,
      data: { answers: 'Do the regulatory one, short.', skipped: false },
    })
    // ENG-573 — a prose answer releases the asked links exactly as a structured one does.
    expect(deps.releaseAskedUrls).toHaveBeenCalledWith(taskId, workspaceId)
  })

  // ENG-573 — the durable research handler now refuses an `asked` URL. `ask_operator` pauses the
  // SAME turn, so unless the answer releases the link, the research the operator just approved is
  // refused for the rest of the turn. Released on an answer; never on an expiry.
  it('releases the asked links once the operator has answered, before the model gets the answers', async () => {
    const order: string[] = []
    const capture: { result?: unknown } = {}
    const deps = runtime({
      closeQuestionSet: vi.fn(async () => {
        order.push('close')
        return {}
      }),
      releaseAskedUrls: vi.fn(async () => {
        order.push('release')
        return 1
      }),
    })
    deps.runAgentStream = streamThatAsks(capture)

    await runProductionAgent({ taskId, runtime: deps })

    expect(deps.releaseAskedUrls).toHaveBeenCalledWith(taskId, workspaceId)
    expect(order).toEqual(['close', 'release'])
    expect(capture.result).toMatchObject({ success: true })
  })

  it('does not release the asked links when nobody answered', async () => {
    const capture: { result?: unknown } = {}
    const deps = runtime({
      waitForOperatorAnswers: vi.fn(async () => ({ outcome: 'expired' as const })),
    })
    deps.runAgentStream = streamThatAsks(capture, { swallow: true })

    await expect(runProductionAgent({ taskId, runtime: deps })).rejects.toThrow(/No answer/)

    expect(deps.releaseAskedUrls).not.toHaveBeenCalled()
  })

  it('does not release the asked links on an empty reply — that is not an answer', async () => {
    const capture: { result?: unknown } = {}
    const deps = runtime({
      loadTaskInput: vi.fn(async () => ({
        wait_sequence: 1,
        content: { message: '   ' },
      })),
    })
    deps.runAgentStream = streamThatAsks(capture)

    await runProductionAgent({ taskId, runtime: deps })

    expect(capture.result).toEqual({ success: false, error: 'The reply carried no answer.' })
    expect(deps.releaseAskedUrls).not.toHaveBeenCalled()
  })

  it('records how many links the answer released, in the same count-only event', async () => {
    const deps = runtime({ releaseAskedUrls: vi.fn(async () => 2) })
    deps.runAgentStream = streamThatAsks({})

    await runProductionAgent({ taskId, runtime: deps })

    expect(deps.appendEvent).toHaveBeenCalledWith(expect.objectContaining({
      eventType: 'clarifying_answered',
      metadata: expect.objectContaining({
        clarifyingAsk: expect.objectContaining({ askedUrlsReleased: 2 }),
      }),
    }))
  })
})
