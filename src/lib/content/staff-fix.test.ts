/**
 * ENG-2009 — "Reject & fix it": the turn's instruction, the per-piece limit, and settling the piece
 * back into review once the turn ends (changed, or not, with the agent's reason).
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/agent/durable/task-store', () => ({ createAgentTurn: vi.fn() }))

import { parseContentLog, type ContentLogEntry } from './content-log'
import {
  fixCount,
  fixRunning,
  loadPieceFixes,
  startStaffFixTurn,
  pieceFingerprint,
  pieceIdFromFixInstruction,
  settleStaffFix,
  settleStaffFixForTask,
  shortenReply,
  staffFixInstruction,
  withFixOutcome,
  withFixRequest,
} from './staff-fix'

const PIECE = '55555555-5555-4555-8555-555555555555'
const WS = '11111111-1111-4111-8111-111111111111'
const TASK = '77777777-7777-4777-8777-777777777777'
const CONV = '66666666-6666-4666-8666-666666666666'
const STAFF = '44444444-4444-4444-8444-444444444444'

const v1: ContentLogEntry = {
  version: 1, generatedAt: null, createdBy: 'The agent', createdByKind: 'agent',
  rejection: { issue: null, feedback: 'headline wrong' }, changed: null,
}
const fix = { taskId: TASK, conversationId: CONV, note: 'headline wrong', requestedAt: '2026-11-10T00:00:00.000Z', requestedBy: STAFF }

describe('the fix instruction', () => {
  it('names the piece, keeps everything else, and asks for a plain reason when it cannot', () => {
    const text = staffFixInstruction(PIECE, '  slide 3 photo is a stranger ')
    expect(text.startsWith('This is a fix the team asked for.')).toBe(true)
    expect(text).toContain(`Piece id: ${PIECE}.`)
    expect(text).toMatch(/Do not make a new piece/)
    expect(text).toMatch(/Change only what the note/)
    expect(text).toMatch(/what you could not do and why/)
    expect(text).toContain('The note: slide 3 photo is a stranger')
    expect(pieceIdFromFixInstruction(text)).toBe(PIECE)
  })

  it('does not mistake other turns for a fix', () => {
    expect(pieceIdFromFixInstruction(`This is feedback from the client.\nPiece id: ${PIECE}.`)).toBeNull()
    expect(pieceIdFromFixInstruction('make a carousel')).toBeNull()
    expect(pieceIdFromFixInstruction(null)).toBeNull()
  })
})

describe('the log', () => {
  it('keeps a fix through a parse and counts it', () => {
    const log = withFixRequest([v1], 1, { ...fix, before: 'a'.repeat(32) })
    const parsed = parseContentLog(JSON.parse(JSON.stringify(log)))
    expect(parsed[0].fixes).toEqual([{ ...fix, before: 'a'.repeat(32) }])
    expect(fixCount(parsed)).toBe(1)
    expect(fixRunning(parsed)).toBe(true)
  })

  it('counts every request, even several on one version that never changed', () => {
    const first = withFixOutcome(withFixRequest([v1], 1, fix), TASK, null)!.log
    const second = withFixRequest(first, 1, { ...fix, taskId: '88888888-8888-4888-8888-888888888888' })
    expect(fixCount(second)).toBe(2)
    expect(second[0].fixes).toHaveLength(2)
    expect(fixRunning(first)).toBe(false)
    expect(fixRunning(second)).toBe(true)
  })

  it('drops a fix with a missing id rather than inventing one', () => {
    const parsed = parseContentLog([{ ...v1, fixes: [{ ...fix, taskId: 'task-1' }] }])
    expect(parsed[0].fixes).toBeUndefined()
  })

  it('a newer version means changed', () => {
    const asked = withFixRequest([v1], 1, fix)
    const after = [...asked, { ...v1, version: 2, rejection: null, changed: 'Fixed slide 3.' }]
    const settled = withFixOutcome(after, TASK, 'I swapped the photo on slide 3.')
    expect(settled?.outcome).toBe('changed')
    expect(settled?.log[0].fixes?.[0]).toMatchObject({ outcome: 'changed', reply: 'I swapped the photo on slide 3.' })
    expect(withFixOutcome(settled!.log, TASK, 'again')).toBeNull()
  })

  it('a video edit that keeps its version is changed when the media moved', () => {
    const asked = withFixRequest([v1], 1, { ...fix, before: 'aaaa' })
    expect(withFixOutcome(asked, TASK, null, 'bbbb')?.outcome).toBe('changed')
    expect(withFixOutcome(asked, TASK, null, 'aaaa')?.outcome).toBe('unchanged')
  })

  it('the fingerprint follows the words and media, not the review fields', () => {
    const row = { version_number: 1, content: { body: 'x' }, video_url: 'a.mp4', review_status: 'rejected' }
    expect(pieceFingerprint(row)).toBe(pieceFingerprint({ ...row, review_status: 'pending_review' }))
    expect(pieceFingerprint(row)).not.toBe(pieceFingerprint({ ...row, video_url: 'b.mp4' }))
  })

  it('shortens a long markdown reply to plain sentences', () => {
    expect(shortenReply('**Done.** I changed the [headline](http://x).')).toBe('Done. I changed the headline.')
    const long = `${'I could not find a better photo of James Gunn that is licensed for use. '.repeat(6)}`
    const short = shortenReply(long)!
    expect(short.length).toBeLessThanOrEqual(281)
    expect(short.endsWith('.')).toBe(true)
    expect(shortenReply('   ')).toBeNull()
  })

  it('keeps what could not be done when the reply is too long (staging, 10 Nov)', () => {
    const reply = 'Slide 2 has been redone in the **same piece** using a real photo found through a new search. Every other slide remains unchanged, and the new version is selected for review.\n\nI could not verify that the photo came from Ronaldo’s own phone or private family collection; the photo found was published by *Repubblica*.'
    const short = shortenReply(reply)!
    expect(short.startsWith('I could not verify that the photo came from Ronaldo’s own phone')).toBe(true)
    expect(short.length).toBeLessThanOrEqual(280)
  })

  it('asks the agent to lead with what it could not do', () => {
    expect(staffFixInstruction(PIECE, 'x')).toMatch(/START your reply with what you could not do/)
  })
})

type Row = Record<string, unknown>
function fakeClient(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      let rows = [...(tables[table] ?? [])]
      let patch: Row | null = null
      const api = {
        select: () => api,
        update: (next: Row) => { patch = next; return api },
        eq: (col: string, val: unknown) => { rows = rows.filter((row) => row[col] === val); return api },
        in: (col: string, vals: unknown[]) => { rows = rows.filter((row) => vals.includes(row[col])); return api },
        lte: (col: string, val: string) => { rows = rows.filter((row) => typeof row[col] === 'string' && (row[col] as string) <= val); return api },
        is: (col: string, val: unknown) => { rows = rows.filter((row) => (row[col] ?? null) === val); return api },
        order: () => api,
        limit: () => api,
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (resolve: (value: { data: Row[]; error: null }) => void) => {
          if (patch) for (const row of rows) Object.assign(row, patch)
          resolve({ data: rows, error: null })
        },
      }
      return api
    },
  }
}

function piece(overrides: Row = {}): Row {
  return {
    id: PIECE, client_workspace_id: WS, run_id: null, version_number: 1, created_at: null,
    review_status: 'rejected', rejection_reason: 'headline wrong', regeneration_feedback: null, reviewed_at: '2026-11-09T23:59:00.000Z',
    content: { body: 'x' }, video_url: null,
    content_log: withFixRequest([v1], 1, { ...fix, before: pieceFingerprint({ version_number: 1, content: { body: 'x' }, video_url: null }) }),
    ...overrides,
  }
}

describe('settling', () => {
  it('nothing changed: back to review with the agent’s reason', async () => {
    const tables = {
      content_outputs: [piece()],
      agent_messages: [{ task_id: TASK, role: 'agent', message_type: 'text', content: 'I could not find a licensed photo of him.' }],
    }
    const outcome = await settleStaffFix(fakeClient(tables) as never, { pieceId: PIECE, taskId: TASK })
    expect(outcome).toEqual({ kind: 'settled', outcome: 'unchanged', movedBack: true })
    expect(tables.content_outputs[0].review_status).toBe('pending_review')
    expect(tables.content_outputs[0].rejection_reason).toBeNull()
    const log = parseContentLog(tables.content_outputs[0].content_log)
    expect(log[0].fixes?.[0]).toMatchObject({ outcome: 'unchanged', reply: 'I could not find a licensed photo of him.' })
    // A second settle (the feed fallback) changes nothing.
    expect(await settleStaffFix(fakeClient(tables) as never, { pieceId: PIECE, taskId: TASK })).toBeNull()
  })

  it('a reject someone made while the fix ran is kept', async () => {
    // The agent's render left the piece draft; the reviewer looked and rejected it again.
    const tables = { content_outputs: [piece({ reviewed_at: '2026-11-10T00:05:00.000Z', rejection_reason: 'still wrong' })], agent_messages: [] }
    expect(await settleStaffFix(fakeClient(tables) as never, { pieceId: PIECE, taskId: TASK })).toEqual({ kind: 'settled', outcome: 'unchanged', movedBack: false })
    expect(tables.content_outputs[0].review_status).toBe('rejected')
    expect(tables.content_outputs[0].rejection_reason).toBe('still wrong')
  })

  it('a carousel the agent repainted (draft, no reviewer) goes back to review', async () => {
    // select_content_render_variant clears review_status to draft and reviewed_at to null.
    const tables = { content_outputs: [piece({ review_status: 'draft', reviewed_at: null, video_url: 'new.mp4' })], agent_messages: [] }
    expect(await settleStaffFix(fakeClient(tables) as never, { pieceId: PIECE, taskId: TASK })).toEqual({ kind: 'settled', outcome: 'changed', movedBack: true })
    expect(tables.content_outputs[0].review_status).toBe('pending_review')
  })

  it('the feed does not claim review for a reject kept mid-fix', async () => {
    const tables: Record<string, Row[]> = {
      content_outputs: [piece({ reviewed_at: '2026-11-10T00:05:00.000Z' })],
      agent_messages: [],
      agent_tasks: [{ id: TASK, workspace_id: WS, status: 'completed' }],
    }
    const client = fakeClient(tables) as never
    const cards = await loadPieceFixes(client, client, WS, [PIECE])
    expect(cards.get(PIECE)?.state).toBe('unchanged')
    expect(cards.get(PIECE)?.settledNow).toBeUndefined()
  })

  it('a render that lands after the turn ended still reads as fixed', async () => {
    const tables: Record<string, Row[]> = { content_outputs: [piece()], agent_messages: [], agent_tasks: [{ id: TASK, workspace_id: WS, status: 'completed' }] }
    const client = fakeClient(tables) as never
    expect((await settleStaffFix(client, { pieceId: PIECE, taskId: TASK }))?.kind).toBe('settled')
    const log = parseContentLog(tables.content_outputs[0].content_log)
    tables.content_outputs[0].content_log = [...log, { ...v1, version: 2, rejection: null, changed: 'New reel.' }]
    const cards = await loadPieceFixes(client, client, WS, [PIECE])
    expect(cards.get(PIECE)?.state).toBe('changed')
  })

  it('a piece someone approved meanwhile stays approved', async () => {
    const tables = { content_outputs: [piece({ review_status: 'approved', video_url: 'new.mp4' })], agent_messages: [] }
    expect(await settleStaffFix(fakeClient(tables) as never, { pieceId: PIECE, taskId: TASK })).toEqual({ kind: 'settled', outcome: 'changed', movedBack: false })
    expect(tables.content_outputs[0].review_status).toBe('approved')
  })

  it('the end-of-turn hook settles only finished fix turns', async () => {
    const tables: Record<string, Row[]> = {
      content_outputs: [piece()],
      agent_messages: [],
      agent_tasks: [{ id: TASK, status: 'running', input: { message: staffFixInstruction(PIECE, 'headline wrong') } }],
    }
    await settleStaffFixForTask(fakeClient(tables) as never, TASK)
    expect(tables.content_outputs[0].review_status).toBe('rejected')
    tables.agent_tasks[0].status = 'completed'
    await settleStaffFixForTask(fakeClient(tables) as never, TASK)
    expect(tables.content_outputs[0].review_status).toBe('pending_review')
  })

  it('the hook ignores ordinary turns', async () => {
    const tables: Record<string, Row[]> = {
      content_outputs: [piece()],
      agent_tasks: [{ id: TASK, status: 'completed', input: { message: 'make a carousel' } }],
    }
    await settleStaffFixForTask(fakeClient(tables) as never, TASK)
    expect(tables.content_outputs[0].review_status).toBe('rejected')
  })

  it('the feed shows a running fix, and settles one whose turn already ended', async () => {
    const tables: Record<string, Row[]> = {
      content_outputs: [piece()],
      agent_messages: [],
      agent_tasks: [{ id: TASK, workspace_id: WS, status: 'running' }],
    }
    const client = fakeClient(tables) as never
    let cards = await loadPieceFixes(client, client, WS, [PIECE])
    expect(cards.get(PIECE)).toMatchObject({ state: 'fixing', note: 'headline wrong', conversationId: CONV, count: 1 })
    expect(cards.get(PIECE)?.settledNow).toBeUndefined()

    tables.agent_tasks[0].status = 'cancelled'
    cards = await loadPieceFixes(client, client, WS, [PIECE])
    expect(cards.get(PIECE)).toMatchObject({ state: 'unchanged', settledNow: true })
    expect(tables.content_outputs[0].review_status).toBe('pending_review')
  })
})

describe('starting', () => {
  const turn = { id: TASK, conversationId: CONV }

  it('refuses a second fix while one is running', async () => {
    const tables = { content_outputs: [piece()] }
    const createTurn = vi.fn(async () => turn)
    const result = await startStaffFixTurn({ client: fakeClient(tables) as never, requesterId: STAFF, workspaceId: WS, pieceId: PIECE, note: 'again' }, { createTurn, dispatchTask: vi.fn() })
    expect(result).toEqual({ started: false, reason: 'busy' })
    expect(createTurn).not.toHaveBeenCalled()
  })

  it('falls back to a fresh chat when the making chat is busy', async () => {
    const OWN = '99999999-9999-4999-8999-999999999999'
    const tables: Record<string, Row[]> = {
      content_outputs: [piece({ run_id: 'run-1', content_log: [v1] })],
      runs: [{ id: 'run-1', conversation_id: OWN }],
      agent_conversations: [{ id: OWN, workspace_id: WS, started_by: STAFF }],
    }
    const createTurn = vi.fn(async (input: { conversationId?: string }) => {
      if (input.conversationId) throw new Error('create agent turn: conversation already has a nonterminal task')
      return turn
    })
    const dispatchTask = vi.fn(async () => undefined)
    const result = await startStaffFixTurn({ client: fakeClient(tables) as never, requesterId: STAFF, workspaceId: WS, pieceId: PIECE, note: 'swap the photo' }, { createTurn, dispatchTask })
    expect(result).toEqual({ started: true, conversationId: CONV, taskId: TASK })
    expect(createTurn).toHaveBeenCalledTimes(2)
    expect(createTurn.mock.calls[0][0].conversationId).toBe(OWN)
    expect(createTurn.mock.calls[1][0].conversationId).toBeUndefined()
    expect(parseContentLog(tables.content_outputs[0].content_log)[0].fixes?.[0]).toMatchObject({ taskId: TASK, note: 'swap the photo' })
    expect(dispatchTask).toHaveBeenCalledWith(TASK)
  })

  it('a version the agent adds during the write is kept, and the request is too', async () => {
    const tables: Record<string, Row[]> = { content_outputs: [piece({ content_log: [v1] })] }
    const base = fakeClient(tables)
    let raced = false
    const client = {
      from(table: string) {
        const api = base.from(table) as ReturnType<typeof base.from> & { update: (next: Row) => unknown }
        const update = api.update
        api.update = (next: Row) => {
          if (!raced && table === 'content_outputs' && 'content_log' in next) {
            // The agent's edit lands between our read and our write: a new version on the same row.
            raced = true
            const row = tables.content_outputs[0]
            row.version_number = 2
            row.content_log = [...(row.content_log as Row[]), { ...v1, version: 2, rejection: null, changed: 'Fixed slide 3.' }]
          }
          return update(next)
        }
        return api
      },
    }
    const result = await startStaffFixTurn(
      { client: client as never, requesterId: STAFF, workspaceId: WS, pieceId: PIECE, note: 'swap the photo' },
      { createTurn: vi.fn(async () => ({ id: TASK, conversationId: CONV })), dispatchTask: vi.fn() },
    )
    expect(result.started).toBe(true)
    expect(raced).toBe(true)
    const log = parseContentLog(tables.content_outputs[0].content_log)
    expect(log.map((entry) => entry.version)).toEqual([1, 2])
    expect(log[0].fixes?.[0]).toMatchObject({ taskId: TASK })
  })

  it('does not retry on any other error (the first turn may exist)', async () => {
    const OWN = '99999999-9999-4999-8999-999999999999'
    const tables: Record<string, Row[]> = {
      content_outputs: [piece({ run_id: 'run-1', content_log: [v1] })],
      runs: [{ id: 'run-1', conversation_id: OWN }],
      agent_conversations: [{ id: OWN, workspace_id: WS, started_by: STAFF }],
    }
    const createTurn = vi.fn(async () => { throw new Error('fetch failed: timeout') })
    const result = await startStaffFixTurn({ client: fakeClient(tables) as never, requesterId: STAFF, workspaceId: WS, pieceId: PIECE, note: 'x' }, { createTurn, dispatchTask: vi.fn() })
    expect(result).toEqual({ started: false, reason: 'error' })
    expect(createTurn).toHaveBeenCalledTimes(1)
  })

  it('a turn whose request never reached the log still hands the piece back', async () => {
    const tables: Record<string, Row[]> = {
      content_outputs: [piece({ content_log: [v1] })],
      agent_tasks: [{ id: TASK, workspace_id: WS, status: 'completed', created_at: '2026-11-10T00:00:00.000Z', input: { message: staffFixInstruction(PIECE, 'x') } }],
    }
    // No record on the log (it was lost): the end of the turn still hands the piece back.
    await settleStaffFixForTask(fakeClient(tables) as never, TASK)
    expect(tables.content_outputs[0].review_status).toBe('pending_review')
  })
})
