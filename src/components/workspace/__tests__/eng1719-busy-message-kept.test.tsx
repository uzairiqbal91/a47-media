/**
 * ENG-1719 — a message written while the agent is still working is never silently lost.
 *
 * Seen on staging (27 Oct, new chat, desktop Chrome): the first request was running, a second one was
 * typed and Enter pressed, and when the first turn ended the second was nowhere — not sent, not in the
 * box, no warning.
 *
 * Two ways the panel did that, both driven below:
 *   - stream OPEN: the box was disabled, so keys typed into it were dropped by the browser, and Enter
 *     returned from `handleSend` without a word;
 *   - stream CLOSED mid-turn (the header reads the task's stage, "Writing..."): the box was open, Enter
 *     cleared it and sent, and the server's refusal went into ENG-540's queue to fire later on its own.
 *
 * Now the box stays open, Enter keeps the words and shows a note until the agent is free, and nothing
 * is sent until the person sends it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { UIMessageChunk } from 'ai'

const mocks = vi.hoisted(() => ({
  sendMessages: vi.fn(),
  reconnectToStream: vi.fn(),
  createTransport: vi.fn(),
  bumpFeedRefresh: vi.fn(),
  setPendingGeneration: vi.fn(),
  setActiveConversationId: vi.fn(),
}))

vi.mock('@/components/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({
    workspace: { id: 'ws-1', name: 'Acme' },
    viewerName: 'Andre',
    bumpFeedRefresh: mocks.bumpFeedRefresh,
    feedRefreshKey: 0,
    setPendingGeneration: mocks.setPendingGeneration,
    setActiveConversationId: mocks.setActiveConversationId,
  }),
}))
vi.mock('@/lib/agent/client/a47-workflow-chat-transport', () => ({
  createA47WorkflowChatTransport: mocks.createTransport,
}))
vi.mock('@/app/w/[workspaceId]/actions', () => ({ uploadChatAttachment: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

import { ChatPanel } from '@/components/workspace/ChatPanel'
import { AGENT_BUSY_CODE } from '@/lib/agent/client/chat-send-errors'
import { chatComposerStorageKey } from '@/components/workspace/chat-composer-storage'

interface TransportOptions {
  onTaskId: (taskId: string) => void
  onConversationId: (conversationId: string) => void
}

const CONV = '11111111-2222-4333-8444-555555555555'
const TASK = 'task-1'
const SECOND = 'Now make a carousel about Tottenham beating Coventry 3-1'
/** Literal on purpose, so the old code (which has no such export) still runs and fails on behaviour. */
const NOTE = 'The agent is still working. Send this when it finishes.'

/** What `/active-task` says: the first turn still working, or done. */
let taskRunning = true
let push: ((chunk: UIMessageChunk) => void) | null = null
let end: (() => void) | null = null

function transportOptions(): TransportOptions {
  const calls = mocks.createTransport.mock.calls
  return calls[calls.length - 1][0] as TransportOptions
}

/** The first turn: accepted (task id), streaming, ended by the test. */
function firstTurn(): ReadableStream<UIMessageChunk> {
  transportOptions().onTaskId(TASK)
  return new ReadableStream<UIMessageChunk>({
    start(controller) {
      push = (chunk) => controller.enqueue(chunk)
      end = () => controller.close()
      controller.enqueue({ type: 'start' })
      controller.enqueue({ type: 'start-step' })
      controller.enqueue({ type: 'text-start', id: 't1' })
      controller.enqueue({ type: 'text-delta', id: 't1', delta: 'Researching the weather' })
    },
  })
}

/** Exactly what `WorkflowChatTransport` throws for the route's busy refusal. */
function refusedSend(): Error {
  return new Error(`Failed to fetch chat: 429 ${JSON.stringify({ error: 'busy', code: AGENT_BUSY_CODE })}`)
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
}

beforeEach(() => {
  vi.clearAllMocks()
  window.sessionStorage.clear()
  Element.prototype.scrollIntoView = vi.fn()
  taskRunning = true
  push = null
  end = null
  mocks.createTransport.mockReturnValue({
    sendMessages: mocks.sendMessages,
    reconnectToStream: mocks.reconnectToStream,
  })
  mocks.reconnectToStream.mockResolvedValue(null)
  mocks.sendMessages.mockImplementationOnce(async () => firstTurn())
  // Any later send is refused: the first turn is still running on the server.
  mocks.sendMessages.mockRejectedValue(refusedSend())
  global.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/active-task')) {
      return jsonResponse(taskRunning
        ? { task: { id: TASK, status: 'running', currentStage: 'writing', waitSequence: 0, pendingApprovals: [] }, latest: null }
        : { task: null, latest: { id: TASK, status: 'completed' } })
    }
    if (url.includes('/messages')) return jsonResponse({ messages: [] })
    if (url.includes('/conversations')) return jsonResponse({ conversations: [] })
    return jsonResponse({})
  }) as never
})

afterEach(() => {
  vi.restoreAllMocks()
  window.sessionStorage.clear()
})

const composer = () => screen.getByPlaceholderText(/Message Acme agent/) as HTMLTextAreaElement

async function settle(ms = 30) {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
}

/** A new chat, the first request sent and streaming. */
async function startFirstTurn() {
  render(<ChatPanel />)
  fireEvent.change(composer(), { target: { value: 'Make a carousel about the UAE weather' } })
  fireEvent.keyDown(composer(), { key: 'Enter' })
  await settle()
  expect(mocks.sendMessages).toHaveBeenCalledTimes(1)
}

describe('ENG-1719 — a message written while the agent works', () => {
  it('with the reply streaming: the typed words stay in the box, with a note, and nothing is sent', async () => {
    const user = userEvent.setup()
    await startFirstTurn()

    // A real keyboard, not a value write: a disabled box drops these keys.
    await user.type(composer(), SECOND)
    await user.keyboard('{Enter}')

    expect(composer().value).toBe(SECOND)
    expect(screen.getByText(NOTE)).toBeInTheDocument()
    expect(mocks.sendMessages).toHaveBeenCalledTimes(1)
  })

  it('the words survive the new chat getting its id and the turn finishing; the note goes when the agent is free', async () => {
    const user = userEvent.setup()
    await startFirstTurn()
    await user.type(composer(), SECOND)
    await user.keyboard('{Enter}')

    // The server names the new conversation mid-turn.
    await act(async () => { transportOptions().onConversationId(CONV) })
    expect(composer().value).toBe(SECOND)

    // The first turn ends.
    taskRunning = false
    await act(async () => {
      push!({ type: 'text-end', id: 't1' })
      push!({ type: 'finish-step' })
      push!({ type: 'finish', finishReason: 'stop' })
      end!()
    })
    await settle(100)

    expect(composer().value).toBe(SECOND)
    expect(window.sessionStorage.getItem(chatComposerStorageKey('ws-1'))).toContain(SECOND)
    await waitFor(() => expect(screen.queryByText(NOTE)).toBeNull())
    // Nothing fired on its own.
    expect(mocks.sendMessages).toHaveBeenCalledTimes(1)

    // It goes when the person sends it.
    mocks.sendMessages.mockImplementationOnce(async () => new ReadableStream<UIMessageChunk>({ start() {} }))
    await user.click(composer())
    await user.keyboard('{Enter}')
    await settle()
    expect(mocks.sendMessages).toHaveBeenCalledTimes(2)
    expect(composer().value).toBe('')
  })

  it('with the stream closed mid-turn ("Writing..."): Enter keeps the words instead of clearing them into a queue', async () => {
    await startFirstTurn()
    await act(async () => { transportOptions().onConversationId(CONV) })

    // The stream ends without `finish` while the task keeps working; the re-attach finds it running.
    await act(async () => {
      push!({ type: 'text-end', id: 't1' })
      end!()
    })
    await settle(100)
    expect(screen.getByText('Writing...')).toBeInTheDocument()

    fireEvent.change(composer(), { target: { value: SECOND } })
    fireEvent.keyDown(composer(), { key: 'Enter' })
    await settle(100)

    expect(composer().value).toBe(SECOND)
    expect(screen.getByText(NOTE)).toBeInTheDocument()
    expect(mocks.sendMessages).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/waiting for the current message to finish/i)).toBeNull()
    // The header still says the agent is working.
    expect(screen.getByText('Writing...')).toBeInTheDocument()
  })

  it('Stop is still offered while the next message is being written', async () => {
    const user = userEvent.setup()
    await startFirstTurn()
    await user.type(composer(), SECOND)

    expect(screen.getByTitle('Stop')).toBeInTheDocument()
    expect(screen.queryByTitle('Send')).toBeNull()
  })
})
