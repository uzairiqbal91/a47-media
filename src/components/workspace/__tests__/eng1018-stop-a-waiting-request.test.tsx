/**
 * ENG-1018 — a chat request that is WAITING could not be stopped from the chat.
 *
 * Two holes, found while proving ENG-1004 on staging (2 Oct):
 *   1. While a question card is waiting, the composer's square is Send (typing is how a free-text
 *      answer is given), so there was no Stop anywhere on screen.
 *   2. Stop on a request queued for a free slot, or waiting on a question, 400'd in the database
 *      (fixed by `20261002_03_agent_cancellation_clears_wait_reason.sql`). After a Stop the request
 *      just vanished, with nothing in the chat to say it had been stopped.
 *
 * These drive the real panel: the Stop must be there, must POST the cancel, must take the card
 * down at once, and must pull the "You stopped this request…" line into the conversation.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'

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

import { ChatPanel } from '../ChatPanel'

/** What `cancelAgentTask` writes (`STOPPED_NOTICE`); spelled out so this jsdom file stays server-free. */
const STOPPED_NOTICE = 'You stopped this request, so I won\'t do any more on it.'

const CONV = '11111111-2222-4333-8444-555555555555'
const TASK = 'task-1'

let taskPayload: Record<string, unknown> | null = null
let cancelPosts: string[] = []

function parkedOnQuestion() {
  return {
    id: TASK,
    status: 'waiting',
    currentStage: 'ask_operator',
    waitReason: 'user_input',
    waitSequence: 1,
    inputWaitSequence: 1,
    pendingQuestions: {
      id: 'qs-1',
      waitSequence: 1,
      expiresAt: '2026-10-03T00:00:00Z',
      canAnswer: true,
      questions: [
        { question: 'Which angle should the post lead with?', options: ['Cost', 'Routes'] },
      ],
    },
    pendingApprovals: [],
  }
}

function queuedForSlot() {
  return {
    id: TASK,
    status: 'waiting',
    currentStage: 'waiting_for_slot',
    waitReason: 'external_job',
    waitSequence: 1,
    pendingApprovals: [],
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  taskPayload = null
  cancelPosts = []
  Element.prototype.scrollIntoView = vi.fn()
  global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/cancel')) {
      cancelPosts.push(`${init?.method ?? 'GET'} ${url}`)
      taskPayload = null
      return new Response(JSON.stringify({ taskId: TASK, status: 'cancelled' }), { status: 200 })
    }
    if (url.includes('/active-task')) {
      return new Response(JSON.stringify({ task: taskPayload, latest: null }), { status: 200 })
    }
    if (url.includes('/stream')) throw new TypeError('no stream in jsdom')
    if (url.includes('/messages')) {
      // The cancel route writes the line; the conversation has it once the cancel has been sent.
      const messages = cancelPosts.length > 0
        ? [{
            id: 'm-stopped',
            role: 'agent',
            message_type: 'text',
            content: STOPPED_NOTICE,
            metadata: { taskId: TASK, done: true },
            created_at: '2026-10-02T15:00:00Z',
          }]
        : []
      return new Response(JSON.stringify({ messages }), { status: 200 })
    }
    if (url.includes('/conversations')) {
      return new Response(
        JSON.stringify({
          conversations: [
            { id: CONV, title: 'Abu Dhabi buses', updated_at: '2026-10-02T00:00:00Z', canReply: true },
          ],
        }),
        { status: 200 },
      )
    }
    throw new Error(`unexpected fetch: ${url}`)
  }) as unknown as typeof fetch
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function openConversation() {
  render(<ChatPanel />)
  fireEvent.click(await screen.findByRole('button', { name: /Online|Waiting/ }))
  fireEvent.click(await screen.findByText('Abu Dhabi buses'))
}

describe('ENG-1018 — Stop on a request waiting on a question card', () => {
  it('offers Stop next to the card, stops the request, and says so in the chat', async () => {
    taskPayload = parkedOnQuestion()
    await openConversation()

    expect(await screen.findByText('Which angle should the post lead with?')).toBeInTheDocument()
    // The composer still offers Send (typing answers the question)…
    expect(screen.getByTitle('Send')).toBeInTheDocument()
    // …and the request can now be stopped as well.
    fireEvent.click(screen.getByRole('button', { name: 'Stop this request' }))

    await waitFor(() => expect(cancelPosts).toEqual([`POST /api/agent/ws-1/tasks/${TASK}/cancel`]))
    await waitFor(() => {
      expect(screen.queryByText('Which angle should the post lead with?')).not.toBeInTheDocument()
    })
    expect(await screen.findByText(STOPPED_NOTICE)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Stop this request' })).not.toBeInTheDocument()
  })
})

describe('ENG-1018 — Stop on a request waiting for a free slot', () => {
  it('the composer Stop cancels it and the chat says it was stopped', async () => {
    taskPayload = queuedForSlot()
    await openConversation()

    expect(await screen.findAllByText('Waiting for a free slot')).not.toHaveLength(0)
    fireEvent.click(screen.getByTitle('Stop'))

    await waitFor(() => expect(cancelPosts).toEqual([`POST /api/agent/ws-1/tasks/${TASK}/cancel`]))
    expect(await screen.findByText(STOPPED_NOTICE)).toBeInTheDocument()
  })
})
