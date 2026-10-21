import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  CLIENT_FEEDBACK_TITLE,
  clientFeedbackInstruction,
  loadPieceFeedback,
  pickClientFeedbackActor,
  startClientFeedbackTurn,
} from './client-feedback'

const WS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const PIECE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const CLIENT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const PUBLISHER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const OWNER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const CONV = 'ffffffff-ffff-4fff-8fff-ffffffffffff'

type Row = Record<string, unknown>

function memory(tables: Record<string, Row[]>, staff: Set<string>) {
  return {
    from(table: string) {
      let rows = [...(tables[table] ?? [])]
      let patch: Row | null = null
      const api = {
        select: () => api,
        update: (next: Row) => { patch = next; return api },
        eq: (col: string, val: unknown) => { rows = rows.filter((row) => row[col] === val); return api },
        in: (col: string, vals: unknown[]) => { rows = rows.filter((row) => vals.includes(row[col])); return api },
        order: (col: string, opts?: { ascending?: boolean }) => {
          const dir = opts?.ascending === false ? -1 : 1
          rows.sort((a, b) => String(a[col]).localeCompare(String(b[col])) * dir)
          return api
        },
        limit: (n: number) => { rows = rows.slice(0, n); return api },
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (resolve: (value: { data: Row[]; error: null }) => void) => {
          if (patch) for (const row of rows) Object.assign(row, patch)
          resolve({ data: rows, error: null })
        },
      }
      return api
    },
    rpc: async (name: string, args?: { uid?: string }) => {
      if (name !== 'is_staff') return { data: null, error: null }
      return { data: staff.has(args?.uid ?? ''), error: null }
    },
  } as unknown as SupabaseClient
}

function piece(contentLog: unknown = null): Row {
  return {
    id: PIECE,
    run_id: null,
    client_workspace_id: WS,
    version_number: 1,
    created_at: '2026-10-14T09:00:00.000Z',
    review_status: 'rejected',
    rejection_reason: 'cut the last line',
    regeneration_feedback: null,
    content_log: contentLog,
  }
}

describe('client feedback turn', () => {
  const createTurn = vi.fn()
  const dispatchTask = vi.fn()

  beforeEach(() => {
    createTurn.mockReset()
    dispatchTask.mockReset()
    createTurn.mockResolvedValue({ id: 'task-1', conversationId: CONV })
    dispatchTask.mockResolvedValue(undefined)
  })

  it('tells the desk this is client feedback on this same piece', () => {
    const text = clientFeedbackInstruction(PIECE, 'cut the last line')
    expect(text).toContain('This is feedback from the client.')
    expect(text).toContain(`Piece id: ${PIECE}.`)
    expect(text).toContain('cut the last line')
    expect(text).toMatch(/same piece/i)
    expect(text).toMatch(/do not make a new piece/i)
  })

  it('uses the publisher when they are staff, otherwise the owner when they are staff', () => {
    expect(pickClientFeedbackActor({
      conversationId: null,
      starterId: null,
      starterIsStaff: false,
      publisherId: PUBLISHER,
      publisherIsStaff: true,
      ownerId: CLIENT,
      ownerIsStaff: false,
    })).toBe(PUBLISHER)
    expect(pickClientFeedbackActor({
      conversationId: null,
      starterId: null,
      starterIsStaff: false,
      publisherId: CLIENT,
      publisherIsStaff: false,
      ownerId: OWNER,
      ownerIsStaff: true,
    })).toBe(OWNER)
    expect(pickClientFeedbackActor({
      conversationId: CONV,
      starterId: PUBLISHER,
      starterIsStaff: true,
      publisherId: OWNER,
      publisherIsStaff: true,
      ownerId: OWNER,
      ownerIsStaff: true,
    })).toBe(PUBLISHER)
    expect(pickClientFeedbackActor({
      conversationId: null,
      starterId: null,
      starterIsStaff: false,
      publisherId: CLIENT,
      publisherIsStaff: false,
      ownerId: CLIENT,
      ownerIsStaff: false,
    })).toBeNull()
  })

  it('starts a turn only for a client, as staff, and titles the chat', async () => {
    const tables: Record<string, Row[]> = {
      content_outputs: [piece([{
        version: 1,
        generatedAt: '2026-10-14T09:00:00.000Z',
        createdBy: 'The agent',
        createdByKind: 'agent',
        rejection: { issue: null, feedback: 'cut the last line' },
        changed: null,
      }])],
      client_workspaces: [{ id: WS, created_by: CLIENT }],
      agent_conversations: [],
    }
    createTurn.mockImplementation(async () => {
      tables.agent_conversations.push({ id: CONV, workspace_id: WS, started_by: PUBLISHER, title: null })
      return { id: 'task-1', conversationId: CONV }
    })
    const started = await startClientFeedbackTurn({
      client: memory(tables, new Set([PUBLISHER])),
      requesterId: CLIENT,
      workspaceId: WS,
      pieceId: PIECE,
      feedback: 'cut the last line',
      publisherId: PUBLISHER,
    }, { createTurn, dispatchTask })

    expect(started).toEqual({ started: true })
    expect(createTurn).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: PUBLISHER,
      workspaceId: WS,
      instruction: expect.stringContaining(PIECE),
    }))
    expect(createTurn.mock.calls[0][0].actorUserId).not.toBe(CLIENT)
    expect(createTurn.mock.calls[0][0].conversationId).toBeUndefined()
    expect(createTurn.mock.calls[0][0].instruction).toContain('cut the last line')
    expect(dispatchTask).toHaveBeenCalledWith('task-1')
    expect(tables.agent_conversations[0].title).toBe(CLIENT_FEEDBACK_TITLE)
    expect((tables.content_outputs[0].content_log as Row[])[0].feedbackConversationId).toBe(CONV)
  })

  it('continues the chat that made the piece instead of opening another', async () => {
    const made = '99999999-9999-4999-8999-999999999999'
    const tables: Record<string, Row[]> = {
      content_outputs: [{
        ...piece([{
          version: 1,
          generatedAt: '2026-10-14T09:00:00.000Z',
          createdBy: 'The agent',
          createdByKind: 'agent',
          rejection: null,
          changed: null,
        }]),
        run_id: 'run-1',
      }],
      client_workspaces: [{ id: WS, created_by: CLIENT }],
      runs: [{ id: 'run-1', conversation_id: made, metadata: { agent_task_id: 'task-made' } }],
      agent_tasks: [{ id: 'task-made', conversation_id: made, trigger_type: 'chat', workspace_id: WS }],
      agent_conversations: [{ id: made, workspace_id: WS, started_by: PUBLISHER, title: 'Stop writing new posts' }],
    }
    await startClientFeedbackTurn({
      client: memory(tables, new Set([PUBLISHER])),
      requesterId: CLIENT,
      workspaceId: WS,
      pieceId: PIECE,
      feedback: 'different picture',
      publisherId: PUBLISHER,
    }, { createTurn, dispatchTask })
    expect(createTurn).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: PUBLISHER,
      conversationId: made,
    }))
    expect(tables.agent_conversations[0].title).toBe('Stop writing new posts')
  })

  it('does not start a turn when staff reject', async () => {
    const tables = {
      content_outputs: [piece()],
      client_workspaces: [{ id: WS, created_by: CLIENT }],
      agent_conversations: [],
    }
    const client = memory(tables, new Set([PUBLISHER]))
    const started = await startClientFeedbackTurn({
      client,
      requesterId: PUBLISHER,
      workspaceId: WS,
      pieceId: PIECE,
      feedback: 'off-brand',
      publisherId: PUBLISHER,
    }, { createTurn, dispatchTask })
    expect(started).toEqual({ started: false })
    expect(createTurn).not.toHaveBeenCalled()
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('keeps going when the start throws', async () => {
    createTurn.mockRejectedValue(new Error('desk down'))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const tables = {
      content_outputs: [piece()],
      client_workspaces: [{ id: WS, created_by: OWNER }],
      agent_conversations: [],
    }
    const started = await startClientFeedbackTurn({
      client: memory(tables, new Set([PUBLISHER, OWNER])),
      requesterId: CLIENT,
      workspaceId: WS,
      pieceId: PIECE,
      feedback: 'cut the last line',
      publisherId: CLIENT,
    }, { createTurn, dispatchTask })
    expect(started).toEqual({ started: false })
    expect(errorSpy).toHaveBeenCalled()
    expect(dispatchTask).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('continues the chat already stored on the piece', async () => {
    const log = [{
      version: 1,
      generatedAt: '2026-10-14T09:00:00.000Z',
      createdBy: 'The agent',
      createdByKind: 'agent',
      rejection: { issue: null, feedback: 'cut the last line' },
      changed: null,
      feedbackConversationId: CONV,
    }]
    const tables = {
      content_outputs: [piece(log)],
      client_workspaces: [{ id: WS, created_by: OWNER }],
      agent_conversations: [{ id: CONV, workspace_id: WS, started_by: PUBLISHER, title: CLIENT_FEEDBACK_TITLE }],
    }
    await startClientFeedbackTurn({
      client: memory(tables, new Set([PUBLISHER, OWNER])),
      requesterId: CLIENT,
      workspaceId: WS,
      pieceId: PIECE,
      feedback: 'shorter again',
      publisherId: OWNER,
    }, { createTurn, dispatchTask })
    expect(createTurn).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: PUBLISHER,
      conversationId: CONV,
    }))
    expect(tables.agent_conversations[0].title).toBe(CLIENT_FEEDBACK_TITLE)
  })
})

describe('loadPieceFeedback', () => {
  it('returns the visible tool call and whether the turn is still running', async () => {
    const log = [{
      version: 1,
      generatedAt: '2026-10-14T09:00:00.000Z',
      createdBy: 'The agent',
      createdByKind: 'agent',
      rejection: null,
      changed: null,
      feedbackConversationId: CONV,
    }]
    const tables = {
      content_outputs: [piece(log)],
      agent_conversations: [{ id: CONV, workspace_id: WS }],
      agent_messages: [
        { id: 'made', conversation_id: CONV, workspace_id: WS, role: 'user', message_type: 'text', content: 'Make a 3-slide carousel', metadata: null, created_at: '2026-10-14T09:00:00.000Z', sender_id: PUBLISHER, task_id: 'task-made' },
        { id: 'made-tool', conversation_id: CONV, workspace_id: WS, role: 'agent', message_type: 'tool_call', content: 'generate_carousel: Done', metadata: { toolName: 'generate_carousel', toolCallId: 'c0', done: true }, created_at: '2026-10-14T09:01:00.000Z', sender_id: null, task_id: 'task-made' },
        { id: 'u1', conversation_id: CONV, workspace_id: WS, role: 'user', message_type: 'text', content: 'This is feedback from the client.\ncut the last line', metadata: null, created_at: '2026-10-14T10:00:00.000Z', sender_id: PUBLISHER, task_id: 'task-1' },
        { id: 't1', conversation_id: CONV, workspace_id: WS, role: 'agent', message_type: 'tool_call', content: 'research_topic: Done', metadata: { toolName: 'research_topic', toolCallId: 'c1', done: true }, created_at: '2026-10-14T10:01:00.000Z', sender_id: null, task_id: 'task-1' },
        { id: 'hidden', conversation_id: CONV, workspace_id: WS, role: 'agent', message_type: 'thinking', content: 'secret', metadata: null, created_at: '2026-10-14T10:02:00.000Z', sender_id: null, task_id: 'task-1' },
      ],
      agent_tasks: [{ id: 'task-1', conversation_id: CONV, workspace_id: WS, status: 'running' }],
      publishers: [{ id: PUBLISHER, display_name: 'Ada', name: 'Ada' }],
    }
    const feedback = await loadPieceFeedback(memory(tables, new Set()), {
      pieceId: PIECE,
      workspaceId: WS,
      viewerId: CLIENT,
    })
    expect(feedback.running).toBe(true)
    expect(feedback.messages.map((message) => message.content).join('\n')).not.toContain('Make a 3-slide carousel')
    expect(feedback.messages.map((message) => message.messageType)).toEqual(['text', 'tool_call'])
    expect(feedback.messages[1].metadata).toMatchObject({ toolName: 'research_topic' })
    expect(feedback.messages[0].isOwn).toBe(false)
  })

  it('shows a later staff run that keeps working on the same feedback, and hides a text-only note', async () => {
    const log = [{
      version: 1,
      generatedAt: '2026-10-14T09:00:00.000Z',
      createdBy: 'The agent',
      createdByKind: 'agent',
      rejection: null,
      changed: null,
      feedbackConversationId: CONV,
    }]
    const tables = {
      content_outputs: [piece(log)],
      agent_conversations: [{ id: CONV, workspace_id: WS }],
      agent_messages: [
        { id: 'u1', conversation_id: CONV, workspace_id: WS, role: 'user', message_type: 'text', content: 'This is feedback from the client.\nnew picture', metadata: null, created_at: '2026-10-14T10:00:00.000Z', sender_id: PUBLISHER, task_id: 'task-1' },
        { id: 'stopped', conversation_id: CONV, workspace_id: WS, role: 'agent', message_type: 'text', content: 'You stopped this request, so I won\'t do any more on it.', metadata: null, created_at: '2026-10-14T10:02:00.000Z', sender_id: null, task_id: 'task-1' },
        { id: 'note', conversation_id: CONV, workspace_id: WS, role: 'user', message_type: 'text', content: 'Checking this after stop.', metadata: null, created_at: '2026-10-14T10:03:00.000Z', sender_id: PUBLISHER, task_id: 'task-note' },
        { id: 'note-reply', conversation_id: CONV, workspace_id: WS, role: 'agent', message_type: 'text', content: 'Noted.', metadata: null, created_at: '2026-10-14T10:04:00.000Z', sender_id: null, task_id: 'task-note' },
        { id: 'again', conversation_id: CONV, workspace_id: WS, role: 'user', message_type: 'text', content: 'Change slide 1 now.', metadata: null, created_at: '2026-10-14T10:05:00.000Z', sender_id: PUBLISHER, task_id: 'task-again' },
        { id: 'again-tool', conversation_id: CONV, workspace_id: WS, role: 'agent', message_type: 'tool_call', content: 'change_carousel_slides: Done', metadata: { toolName: 'change_carousel_slides', toolCallId: 'c2', done: true }, created_at: '2026-10-14T10:06:00.000Z', sender_id: null, task_id: 'task-again' },
      ],
      agent_tasks: [
        { id: 'task-1', conversation_id: CONV, workspace_id: WS, status: 'cancelled' },
        { id: 'task-note', conversation_id: CONV, workspace_id: WS, status: 'completed' },
        { id: 'task-again', conversation_id: CONV, workspace_id: WS, status: 'running' },
      ],
      publishers: [{ id: PUBLISHER, display_name: 'Uzair', name: 'Uzair' }],
    }
    const feedback = await loadPieceFeedback(memory(tables, new Set()), {
      pieceId: PIECE,
      workspaceId: WS,
      viewerId: CLIENT,
    })
    const text = feedback.messages.map((message) => message.content).join('\n')
    expect(text).toContain('This is feedback from the client.')
    expect(text).toContain('You stopped this request')
    expect(text).toContain('Change slide 1 now.')
    expect(text).toContain('change_carousel_slides: Done')
    expect(text).not.toContain('Checking this after stop.')
    expect(feedback.running).toBe(true)
    expect(feedback.messages.find((message) => message.content === 'Change slide 1 now.')?.senderName).toBe('Uzair')
  })

  it('does not return a chat that belongs to another workspace', async () => {
    const log = [{
      version: 1,
      generatedAt: null,
      createdBy: 'The agent',
      createdByKind: 'agent',
      rejection: null,
      changed: null,
      feedbackConversationId: CONV,
    }]
    const tables = {
      content_outputs: [piece(log)],
      agent_conversations: [{ id: CONV, workspace_id: '99999999-9999-4999-8999-999999999999' }],
      agent_messages: [{ id: 'u1', conversation_id: CONV, workspace_id: WS, role: 'user', message_type: 'text', content: 'secret', metadata: null, created_at: 't', sender_id: null, task_id: null }],
      agent_tasks: [],
      publishers: [],
    }
    const feedback = await loadPieceFeedback(memory(tables, new Set()), {
      pieceId: PIECE,
      workspaceId: WS,
      viewerId: CLIENT,
    })
    expect(feedback).toEqual({ conversationId: null, running: false, messages: [] })
  })
})
