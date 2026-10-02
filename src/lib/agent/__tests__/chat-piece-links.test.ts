/**
 * ENG-1002 — pinning each piece to the chat reply that made it.
 */
import { describe, expect, it } from 'vitest'

import { anchorPieceLinks, type AnchorMessage, type PieceRecord } from '@/lib/agent/chat-piece-links'

const msg = (id: string, role: string, at: string, taskId: string | null, type = 'text'): AnchorMessage => ({
  id, role, message_type: type, task_id: taskId, created_at: at,
})

// Two turns. Turn 1 (task t1) made a piece; turn 2 (task t2) has a tool row but no text reply yet.
const messages: AnchorMessage[] = [
  msg('u1', 'user', '2026-10-01T10:00:00Z', 't1'),
  msg('tool1', 'agent', '2026-10-01T10:01:00Z', 't1', 'tool_call'),
  msg('a1', 'agent', '2026-10-01T10:02:00Z', 't1'),
  msg('a1b', 'agent', '2026-10-01T10:03:00Z', 't1'),
  msg('u2', 'user', '2026-10-01T11:00:00Z', 't2'),
  msg('tool2', 'agent', '2026-10-01T11:01:00Z', 't2', 'tool_call'),
]

const piece = (over: Partial<PieceRecord>): PieceRecord => ({
  contentOutputId: 'co-1', kind: 'made', formatName: 'Instagram Carousel', taskId: 't1', at: '2026-10-01T10:01:30Z', ...over,
})

describe('ENG-1002 — anchorPieceLinks', () => {
  it('a piece goes under its turn’s LAST reply', () => {
    expect(anchorPieceLinks(messages, [piece({})])).toEqual({
      a1b: [{ contentOutputId: 'co-1', kind: 'made', formatName: 'Instagram Carousel' }],
    })
  })

  it('a turn with no text reply yet carries it under the request', () => {
    expect(Object.keys(anchorPieceLinks(messages, [piece({ taskId: 't2', at: '2026-10-01T11:01:30Z' })]))).toEqual(['u2'])
  })

  it('a piece older than the task stamp goes to the turn its run started in', () => {
    expect(Object.keys(anchorPieceLinks(messages, [piece({ taskId: null, at: '2026-10-01T10:30:00Z' })]))).toEqual(['a1b'])
    expect(Object.keys(anchorPieceLinks(messages, [piece({ taskId: null, at: '2026-10-01T11:30:00Z' })]))).toEqual(['u2'])
  })

  it('a stamped piece whose turn is outside the window is dropped — time would pin it to the NEXT reply', () => {
    // Its run started after turn 1's messages: by time it would land under turn 2, which did not make it.
    expect(anchorPieceLinks(messages, [piece({ taskId: 't-gone', at: '2026-10-01T11:30:00Z' })])).toEqual({})
  })

  it('a piece from before the loaded window is left out, never pinned to the wrong reply', () => {
    expect(anchorPieceLinks(messages, [piece({ taskId: null, at: '2026-09-30T10:00:00Z' })])).toEqual({})
  })

  it('several pieces of one turn all show, in the order they were made; a turn that made and then changed one shows "made" once', () => {
    const out = anchorPieceLinks(messages, [
      piece({ contentOutputId: 'co-2', at: '2026-10-01T10:02:30Z' }),
      piece({ contentOutputId: 'co-1', kind: 'changed', at: '2026-10-01T10:02:40Z' }),
      piece({ contentOutputId: 'co-1', at: '2026-10-01T10:01:30Z' }),
    ])
    expect(out.a1b.map((link) => [link.contentOutputId, link.kind])).toEqual([['co-1', 'made'], ['co-2', 'made']])
  })

  it('a version made by a later turn shows under THAT turn as "changed"', () => {
    const out = anchorPieceLinks(messages, [
      piece({}),
      piece({ kind: 'changed', taskId: 't2', at: '2026-10-01T11:02:00Z' }),
    ])
    expect(out.a1b[0].kind).toBe('made')
    expect(out.u2).toEqual([{ contentOutputId: 'co-1', kind: 'changed', formatName: 'Instagram Carousel' }])
  })
})
