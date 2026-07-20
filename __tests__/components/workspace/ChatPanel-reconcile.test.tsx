/**
 * ChatPanel reconcile + Thinking-clear (#360.2 / #360.3 — U7 / U8).
 *
 * These are the two pure helpers the streaming loop uses:
 *  - reconcileMessages: end-of-turn merge by DB id (preserve the client-only "Content ready" note,
 *    drop transient status and error bubbles, never duplicate).
 *  - stripTrailingStatus: clear the trailing "Thinking…" status the moment output starts.
 */
import { describe, it, expect } from 'vitest'
import { reconcileMessages, stripTrailingStatus } from '@/components/workspace/ChatPanel'
import type { ChatMessageData } from '@/components/workspace/ChatMessage'

const msg = (over: Partial<ChatMessageData> & { id: string }): ChatMessageData => ({
  role: 'agent',
  messageType: 'text',
  content: '',
  ...over,
})

describe('reconcileMessages (U7)', () => {
  it('preserves the client-only "Content ready" (done-*) note across the reconcile', () => {
    const prev = [
      msg({ id: 'agent-abc', content: 'streamed reply' }),
      msg({ id: 'done-tool1', content: '✅ Content ready — it’s in the feed on the right.' }),
    ]
    const dbMessages = [
      msg({ id: 'db-user-1', role: 'user', content: 'hi' }),
      msg({ id: 'db-agent-1', content: 'persisted reply' }),
    ]
    const out = reconcileMessages(prev, dbMessages)
    expect(out.map((m) => m.id)).toEqual(['db-user-1', 'db-agent-1', 'done-tool1'])
    expect(out.find((m) => m.id === 'done-tool1')?.content).toContain('Content ready')
  })

  it('does not duplicate a DB message (dedupe by id)', () => {
    const prev: ChatMessageData[] = []
    const dbMessages = [
      msg({ id: 'db-1', content: 'a' }),
      msg({ id: 'db-1', content: 'a-dup' }), // a duplicated row must collapse to one
      msg({ id: 'db-2', content: 'b' }),
    ]
    const out = reconcileMessages(prev, dbMessages)
    expect(out.map((m) => m.id)).toEqual(['db-1', 'db-2'])
  })

  it('drops transient status-* and err-* bubbles at reconcile', () => {
    const prev = [
      msg({ id: 'status-1', role: 'system', messageType: 'status', content: 'Thinking…' }),
      msg({ id: 'err-1', role: 'system', messageType: 'error', content: 'blip' }),
      msg({ id: 'agent-x', content: 'streamed' }),
    ]
    const dbMessages = [msg({ id: 'db-agent-1', content: 'persisted' })]
    const out = reconcileMessages(prev, dbMessages)
    expect(out.map((m) => m.id)).toEqual(['db-agent-1'])
  })

  it('drops the streamed client bubbles (superseded by their DB rows)', () => {
    const prev = [
      msg({ id: 'user-uuid', role: 'user', content: 'hi' }),
      msg({ id: 'tool-t1', messageType: 'tool_call', content: 'Calling x' }),
      msg({ id: 'agent-uuid', content: 'streamed' }),
    ]
    const dbMessages = [
      msg({ id: 'db-user', role: 'user', content: 'hi' }),
      msg({ id: 'db-tool', messageType: 'tool_call', content: 'Calling x' }),
      msg({ id: 'db-agent', content: 'streamed' }),
    ]
    const out = reconcileMessages(prev, dbMessages)
    expect(out.map((m) => m.id)).toEqual(['db-user', 'db-tool', 'db-agent'])
  })
})

describe('stripTrailingStatus (U8)', () => {
  it('removes the trailing "Thinking…" status message when the first token lands', () => {
    const before = [
      msg({ id: 'user-1', role: 'user', content: 'hi' }),
      msg({ id: 'status-1', role: 'system', messageType: 'status', content: 'Thinking…' }),
    ]
    const after = stripTrailingStatus(before)
    expect(after.map((m) => m.id)).toEqual(['user-1'])
  })

  it('removes multiple trailing status bubbles but keeps earlier content', () => {
    const before = [
      msg({ id: 'agent-1', content: 'reply' }),
      msg({ id: 'status-1', role: 'system', messageType: 'status', content: 'Thinking…' }),
      msg({ id: 'status-2', role: 'system', messageType: 'status', content: 'Working…' }),
    ]
    expect(stripTrailingStatus(before).map((m) => m.id)).toEqual(['agent-1'])
  })

  it('returns the SAME array reference when there is no trailing status (no needless re-render)', () => {
    const before = [msg({ id: 'agent-1', content: 'reply' })]
    expect(stripTrailingStatus(before)).toBe(before)
  })

  it('does not strip a status bubble that is not at the tail', () => {
    const before = [
      msg({ id: 'status-1', role: 'system', messageType: 'status', content: 'Thinking…' }),
      msg({ id: 'agent-1', content: 'reply' }),
    ]
    expect(stripTrailingStatus(before).map((m) => m.id)).toEqual(['status-1', 'agent-1'])
  })
})
