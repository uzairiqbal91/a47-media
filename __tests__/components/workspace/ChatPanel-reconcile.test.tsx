/**
 * ChatPanel reconcile (#360.2 — U7).
 *
 * End-of-turn merge by DB id: preserve the client-only "Content ready" note, drop transient status
 * and error bubbles, never duplicate.
 *
 * ENG-214 removed the companion `stripTrailingStatus` suite along with the helper: `useChat` owns
 * the live turn now, and nothing on the client creates a trailing `status-*` bubble to strip.
 */
import { describe, it, expect } from 'vitest'
import { HEADLESS_DIRECTIVE } from '@/lib/automation/agent-runner'
import { mapDbMessage, reconcileMessages } from '@/components/workspace/ChatPanel'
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

describe('mapDbMessage (ENG-492)', () => {
  it('strips the leaked automation block and marks the bubble as automation', () => {
    const mapped = mapDbMessage({
      id: 'm-auto',
      role: 'user',
      message_type: 'text',
      content: `Write a carousel.\n\n${HEADLESS_DIRECTIVE}`,
      metadata: null,
      senderName: 'Hana',
    })
    expect(mapped.content).toBe('Write a carousel.')
    expect(mapped.fromAutomation).toBe(true)
    expect(mapped.content).not.toMatch(/complete_task|research_topic|no human is watching/)
  })

  it('leaves a human-typed user bubble unmarked', () => {
    const mapped = mapDbMessage({
      id: 'm-human',
      role: 'user',
      message_type: 'text',
      content: 'Write a carousel.',
      metadata: null,
      senderName: 'Hana',
    })
    expect(mapped).toMatchObject({
      content: 'Write a carousel.',
      fromAutomation: false,
      senderName: 'Hana',
    })
  })
})
