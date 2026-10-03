/**
 * ENG-1001 — the chat panel end to end: a turn queued for a compute slot says so in the thread and
 * in the header, and a turn that waited out the whole queue shows the explanation it wrote instead
 * of the generic "this turn stopped" notice.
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
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/w/ws-1',
  useSearchParams: () => new URLSearchParams(),
}))

import { ChatPanel, ACTIVE_TASK_POLL_MS } from '../ChatPanel'

const CONV = '11111111-2222-4333-8444-555555555555'
const TASK = '66666666-7777-4888-8999-000000000000'
const NOTICE = 'I couldn\'t start this request. This workspace already had 3 requests running.'

let taskPayload: Record<string, unknown> | null = null
let latestPayload: Record<string, unknown> | null = null
let persisted: Array<Record<string, unknown>> = []
let activeTaskCalls = 0

const queuedTask = {
  id: TASK,
  status: 'waiting',
  currentStage: 'waiting_for_slot',
  waitReason: 'external_job',
  waitSequence: 1,
  pendingApprovals: [],
  progress: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  taskPayload = null
  latestPayload = null
  persisted = []
  activeTaskCalls = 0
  Element.prototype.scrollIntoView = vi.fn()
  global.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/active-task')) {
      activeTaskCalls += 1
      return new Response(JSON.stringify({ task: taskPayload, latest: latestPayload }), { status: 200 })
    }
    if (url.includes('/stream')) throw new TypeError('no stream in jsdom')
    if (url.includes('/messages')) {
      return new Response(JSON.stringify({ messages: persisted }), { status: 200 })
    }
    if (url.includes('/conversations')) {
      return new Response(
        JSON.stringify({
          conversations: [
            { id: CONV, title: 'Fourth request', updated_at: '2026-10-02T00:00:00Z', canReply: true },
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

async function openConversation() {
  render(<ChatPanel />)
  fireEvent.click(await screen.findByRole('button', { name: /Online/ }))
  fireEvent.click(await screen.findByText('Fourth request'))
  await waitFor(() => expect(activeTaskCalls).toBeGreaterThan(0))
}

describe('ENG-1001 — a request waiting in line for a slot', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })

  it('says "Waiting for a free slot" in the thread and the header, instead of nothing', async () => {
    taskPayload = queuedTask
    await openConversation()
    expect(await screen.findByText('Waiting for a free slot')).toBeInTheDocument()
    expect(screen.getByText(/3 requests are already running in this workspace/)).toBeInTheDocument()
    expect(screen.getAllByText(/Waiting for a free slot\.\.\./).length).toBeGreaterThan(0)
  })

  it('shows the turn\'s own explanation when the wait ran out, not the generic dead-turn notice', async () => {
    taskPayload = queuedTask
    await openConversation()
    expect(await screen.findByText('Waiting for a free slot')).toBeInTheDocument()

    taskPayload = null
    latestPayload = { id: TASK, status: 'failed', errorCode: 'workspace_capacity_timeout' }
    persisted = [{
      id: 'm-1',
      conversation_id: CONV,
      role: 'agent',
      message_type: 'text',
      content: NOTICE,
      metadata: { taskId: TASK, done: true },
      created_at: '2026-10-02T00:10:00Z',
    }]
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ACTIVE_TASK_POLL_MS * 2 + 100)
    })

    expect(await screen.findByText(NOTICE)).toBeInTheDocument()
    expect(screen.queryByText(/This turn stopped before it finished/)).toBeNull()
    expect(screen.queryByText('Waiting for a free slot')).toBeNull()
  })
})
