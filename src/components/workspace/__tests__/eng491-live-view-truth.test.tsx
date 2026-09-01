/**
 * ENG-491 — the live view must tell the truth about the run behind it.
 *
 * Found by a hands-on production audit on 2026-09-01 and reproduced three times: a turn that
 * pauses to ask the operator a question showed a spinning chip with no question, then erased its
 * own messages, then reported "Online" while the run was still very much alive. Only a reload made
 * the panel correct, because a reload runs `loadActiveTask` on mount.
 *
 * The cause was not a slow server. The question set was already reaching the browser: the
 * active-task POLL fetched it every eight seconds and used the payload purely as a liveness ping,
 * discarding the one field that puts the card on screen. Three things had to change together, and
 * the first test below is the one that fails against the old code.
 *
 * R1 — a task that parks on a question renders its card WITHOUT a reload (the poll applies).
 * R2 — an answered wait is not re-opened by a poll that was already in flight (the regression the
 *      fix could easily introduce: making the poll authoritative also makes it able to go
 *      backwards).
 * R3 — `persistedCoversLiveTurn`: the reconcile hands the turn to the database only once the
 *      database actually has it.
 * R4 — `applyPolledTaskSnapshot`: an answered sequence is spent for ITS task only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'

vi.mock('@/app/w/[workspaceId]/actions', () => ({ uploadChatAttachment: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
vi.mock('../WorkspaceProvider', () => ({
  useWorkspace: () => ({
    workspace: { id: 'ws-1', name: 'Client' },
    viewerName: 'Andre',
    bumpFeedRefresh: vi.fn(),
    feedRefreshKey: 0,
    setPendingGeneration: vi.fn(),
    setActiveConversationId: vi.fn(),
  }),
}))

import {
  ChatPanel,
  persistedCoversLiveTurn,
  applyPolledTaskSnapshot,
  ACTIVE_TASK_POLL_MS,
} from '../ChatPanel'
import type { ChatMessageData } from '../ChatMessage'
import type { ActiveAgentTaskSnapshot } from '@/lib/agent/client/a47-workflow-chat-transport'

const CONV = '11111111-2222-4333-8444-555555555555'
const TASK = 'task-1'

/** The active-task payload the endpoint is currently returning. Swapped mid-test. */
let taskPayload: Record<string, unknown> | null = null
/** Bodies POSTed to the task input endpoint, so a test can prove the answer was sent once. */
let inputPosts: unknown[] = []

function runningTask() {
  return {
    id: TASK,
    status: 'running',
    currentStage: 'researching',
    waitReason: null,
    waitSequence: 0,
    pendingApprovals: [],
  }
}

/** The same task, now parked on a one-question set — what the audit's stuck turn actually was. */
function parkedOnQuestion() {
  return {
    id: TASK,
    status: 'waiting',
    currentStage: 'waiting',
    waitReason: 'user_input',
    waitSequence: 1,
    inputWaitSequence: 1,
    pendingQuestions: {
      id: 'qs-1',
      waitSequence: 1,
      expiresAt: '2026-09-02T00:00:00Z',
      canAnswer: true,
      questions: [
        { question: 'What format works best for you?', options: ['Carousel (visual slides)', 'Article (written piece)'] },
      ],
    },
    pendingApprovals: [],
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  taskPayload = null
  inputPosts = []
  Element.prototype.scrollIntoView = vi.fn()
  global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/active-task')) {
      return new Response(JSON.stringify({ task: taskPayload, latest: null }), { status: 200 })
    }
    if (url.includes('/input')) {
      inputPosts.push(JSON.parse(String(init?.body ?? '{}')))
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    // Re-attaching to a task's stream is not something jsdom can serve; `loadActiveTask` catches.
    if (url.includes('/stream')) throw new TypeError('no stream in jsdom')
    if (url.includes('/messages')) {
      return new Response(JSON.stringify({ messages: [] }), { status: 200 })
    }
    if (url.includes('/conversations')) {
      return new Response(
        JSON.stringify({
          conversations: [
            { id: CONV, title: 'Tariffs explainer', updated_at: '2026-09-01T00:00:00Z', canReply: true },
          ],
        }),
        { status: 200 },
      )
    }
    throw new Error(`unexpected fetch: ${url}`)
  }) as unknown as typeof fetch
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** Opens the one conversation through the switcher, the way a person does. */
async function openConversation() {
  render(<ChatPanel />)
  fireEvent.click(await screen.findByRole('button', { name: /Online/ }))
  fireEvent.click(await screen.findByText('Tariffs explainer'))
  await waitFor(() => {
    expect((global.fetch as ReturnType<typeof vi.fn>).mock.calls
      .some(([u]) => String(u).includes('/active-task'))).toBe(true)
  })
}

describe('ENG-491 R1 — a turn that parks on a question shows its card without a reload', () => {
  it('the active-task poll APPLIES the question set it was already fetching', async () => {
    // The task is running when the conversation is opened, so the poll is alive. This is the state
    // the audit was in at 40 seconds: work in progress, nothing to answer yet.
    taskPayload = runningTask()
    await openConversation()
    expect(screen.queryByText('What format works best for you?')).not.toBeInTheDocument()

    // The agent now asks. The stream does not carry this — the poll is the only thing that learns
    // it. Before the fix the snapshot was read for liveness and thrown away, so this never landed
    // and the operator sat in front of a spinner until they reloaded the page.
    taskPayload = parkedOnQuestion()
    await act(async () => {
      vi.advanceTimersByTime(ACTIVE_TASK_POLL_MS + 10)
    })

    expect(await screen.findByText('What format works best for you?')).toBeInTheDocument()
    expect(screen.getByText('Article (written piece)')).toBeInTheDocument()
  })

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })
})

describe('ENG-491 R2 — an answered wait is not re-opened by a poll already in flight', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })

  it('the card stays closed after answering, even while the server still reports the wait', async () => {
    taskPayload = parkedOnQuestion()
    await openConversation()
    fireEvent.click(await screen.findByText('Article (written piece)'))

    await waitFor(() => expect(inputPosts).toHaveLength(1))
    await waitFor(() =>
      expect(screen.queryByText('What format works best for you?')).not.toBeInTheDocument(),
    )

    // The server has not processed the answer yet, so the next poll still carries the same wait.
    // Applying it verbatim would drop the card back on top of the reply box.
    await act(async () => {
      vi.advanceTimersByTime(ACTIVE_TASK_POLL_MS + 10)
    })
    expect(screen.queryByText('What format works best for you?')).not.toBeInTheDocument()
    expect(inputPosts).toHaveLength(1)
  })
})

// ─── The two pure guards ────────────────────────────────────────────────────────────────────

function row(id: string, role: ChatMessageData['role']): ChatMessageData {
  return { id, role, messageType: 'text', content: 'x' }
}

describe('ENG-491 R3 — persistedCoversLiveTurn', () => {
  it('a parked turn whose agent rows are NOT persisted yet keeps its streamed rows', () => {
    // Exactly the audit's frame: the refetch came back with the operator's own message and nothing
    // else, while the screen was showing the agent's reply and its progress chips.
    const before = [row('m1', 'user')]
    const persisted = [row('m1', 'user')]
    const live = [row('agent-1-0', 'agent'), row('tool-abc', 'agent')]
    expect(persistedCoversLiveTurn(before, persisted, live)).toBe(false)
  })

  it('a turn the database DID pick up hands over', () => {
    const before = [row('m1', 'user')]
    const persisted = [row('m1', 'user'), row('m2', 'agent')]
    const live = [row('agent-1-0', 'agent')]
    expect(persistedCoversLiveTurn(before, persisted, live)).toBe(true)
  })

  it('a live turn with no agent output of its own has nothing to protect', () => {
    expect(persistedCoversLiveTurn([row('m1', 'user')], [row('m1', 'user')], [])).toBe(true)
  })

  it('client-only done- notes do not count as persisted agent rows', () => {
    // `reconcileMessages` re-appends these into dbMessages, so counting them would compare a list
    // that has them against a raw database list that never can — and would report cover that the
    // database has not actually given.
    const before = [row('m1', 'user'), row('done-1', 'agent')]
    const persisted = [row('m1', 'user')]
    const live = [row('agent-1-0', 'agent')]
    expect(persistedCoversLiveTurn(before, persisted, live)).toBe(false)
  })
})

describe('ENG-491 R4 — applyPolledTaskSnapshot', () => {
  const snapshot = (over: Partial<ActiveAgentTaskSnapshot> = {}): ActiveAgentTaskSnapshot => ({
    taskId: TASK,
    status: 'waiting',
    currentStage: 'waiting',
    statusReason: 'user_input',
    waitSequence: 1,
    streamTailIndex: null,
    inputWaitSequence: 1,
    pendingQuestions: {
      id: 'qs-1',
      waitSequence: 1,
      expiresAt: '',
      canAnswer: true,
      questions: [{ question: 'Q?', options: ['a', 'b'] }],
    },
    approvals: [],
    ...over,
  })

  it('passes an unanswered set straight through', () => {
    expect(applyPolledTaskSnapshot(snapshot(), null).pendingQuestions).not.toBeNull()
  })

  it('drops a set this panel has already answered', () => {
    const applied = applyPolledTaskSnapshot(snapshot(), { taskId: TASK, waitSequence: 1 })
    expect(applied.pendingQuestions).toBeNull()
    // The whole wait is spent, not just its questions — otherwise the bare reply card takes over.
    expect(applied.statusReason).toBeNull()
    expect(applied.inputWaitSequence).toBeNull()
  })

  it('does NOT drop another task’s set at the same sequence', () => {
    // Wait sequences restart per task. Comparing the number alone would let one task's answered
    // sequence silently suppress the next task's first genuine question, forever.
    const applied = applyPolledTaskSnapshot(snapshot(), { taskId: 'other-task', waitSequence: 1 })
    expect(applied.pendingQuestions).not.toBeNull()
  })

  it('promotes a dispatching task so the badge does not sit on a stale stage', () => {
    const applied = applyPolledTaskSnapshot(
      snapshot({ status: 'dispatching', currentStage: 'dispatching', pendingQuestions: null }),
      null,
    )
    expect(applied.status).toBe('running')
  })
})
