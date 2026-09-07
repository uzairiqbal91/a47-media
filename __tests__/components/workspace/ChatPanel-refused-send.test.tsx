import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * ENG-540 — a send the server refuses with 429 told the operator "Connection to agent lost. Please
 * try again." and dropped the text they had written.
 *
 * Both halves were wrong. The connection was fine; the conversation already had a turn running, so
 * retrying was the one action that could not succeed — and the refused message never reaches the
 * database, so once the composer cleared it existed nowhere at all.
 */

const mocks = vi.hoisted(() => ({
  uploadChatAttachment: vi.fn(),
  sendMessages: vi.fn(),
  reconnectToStream: vi.fn(),
  createTransport: vi.fn(),
  bumpFeedRefresh: vi.fn(),
  setPendingGeneration: vi.fn(),
  setActiveConversationId: vi.fn(),
}))

vi.mock('@/components/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({
    workspace: { id: 'workspace-1', name: 'Acme' },
    viewerName: 'Ada',
    bumpFeedRefresh: mocks.bumpFeedRefresh,
    feedRefreshKey: 0,
    setPendingGeneration: mocks.setPendingGeneration,
    setActiveConversationId: mocks.setActiveConversationId,
  }),
}))
vi.mock('@/lib/agent/client/a47-workflow-chat-transport', () => ({
  createA47WorkflowChatTransport: mocks.createTransport,
}))
vi.mock('@/app/w/[workspaceId]/actions', () => ({
  uploadChatAttachment: mocks.uploadChatAttachment,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

import { ChatPanel } from '@/components/workspace/ChatPanel'
import { AGENT_BUSY_CODE } from '@/lib/agent/client/chat-send-errors'

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
}

/** Exactly what `WorkflowChatTransport` throws for a non-2xx send: status and body in one message. */
function refusedSend(): Error {
  return new Error(`Failed to fetch chat: 429 ${JSON.stringify({
    error: 'The agent is still finishing the previous message in this conversation.',
    code: AGENT_BUSY_CODE,
  })}`)
}

const TYPED = 'Summarise the fintech roundup'

describe('ChatPanel — a send the server refused', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    URL.createObjectURL = vi.fn(() => 'blob:local-preview')
    URL.revokeObjectURL = vi.fn()
    mocks.createTransport.mockReturnValue({
      sendMessages: mocks.sendMessages,
      reconnectToStream: mocks.reconnectToStream,
    })
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/conversations?limit=20')) return jsonResponse({ conversations: [] })
      return jsonResponse({ error: `Unhandled ${url}` }, { status: 404 })
    }) as never
  })

  async function sendAndFail(error: Error) {
    mocks.sendMessages.mockRejectedValue(error)
    render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    const input = await screen.findByPlaceholderText(/Message Acme agent/) as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: TYPED } })
    fireEvent.click(screen.getByTitle('Send'))
    await waitFor(() => expect(mocks.sendMessages).toHaveBeenCalled())
    return input
  }

  it('says the agent is busy, and does not blame the connection', async () => {
    await sendAndFail(refusedSend())

    expect(await screen.findByText(/still finishing your previous message/i)).toBeInTheDocument()
    // The specific regression: one generic notice stood in for every failure.
    expect(screen.queryByText(/connection to agent lost/i)).not.toBeInTheDocument()
  })

  it('hands the refused text back to the composer', async () => {
    const input = await sendAndFail(refusedSend())

    // Without this the operator's words are gone from the box AND from the history — the send never
    // reached the database — leaving nothing to retype from.
    await waitFor(() => expect(input.value).toBe(TYPED))
  })

  it('keeps the connection wording, and the empty composer, for a genuine transport failure', async () => {
    // A failure we cannot identify may already have started a turn. Refilling the composer there
    // invites the operator to send the same instruction twice.
    const input = await sendAndFail(new Error('NetworkError when attempting to fetch resource'))

    expect(await screen.findByText(/connection to agent lost/i)).toBeInTheDocument()
    expect(screen.queryByText(/still finishing your previous message/i)).not.toBeInTheDocument()
    expect(input.value).toBe('')
  })

  it('does not clobber something typed while the refusal was in flight', async () => {
    mocks.sendMessages.mockImplementation(() => new Promise((_resolve, reject) => {
      setTimeout(() => reject(refusedSend()), 10)
    }))
    render(<ChatPanel />)
    fireEvent.click(await screen.findByTitle('New Chat'))
    const input = await screen.findByPlaceholderText(/Message Acme agent/) as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: TYPED } })
    fireEvent.click(screen.getByTitle('Send'))
    fireEvent.change(input, { target: { value: 'Actually, something else' } })

    expect(await screen.findByText(/still finishing your previous message/i)).toBeInTheDocument()
    expect(input.value).toBe('Actually, something else')
  })
})
