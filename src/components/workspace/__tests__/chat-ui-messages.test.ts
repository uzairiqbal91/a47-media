/**
 * ENG-214 — the projection that replaces the bespoke `UIMessageChunk` switch.
 *
 * These assertions are the CONTRACT `ToolCallMessage` reads: it derives its spinner/tick/cross from
 * a regex over `content` and from `metadata.done`, so the exact strings matter more than they look.
 */
import { describe, expect, it } from 'vitest'
import type { UIMessage } from 'ai'

import { uiMessagesToChatMessages } from '../chat-ui-messages'

function assistant(parts: UIMessage['parts'], id = 'm1'): UIMessage {
  return { id, role: 'assistant', parts }
}

function toolPart(
  state: string,
  extra: Record<string, unknown> = {},
  toolCallId = 'call-1',
): UIMessage['parts'][number] {
  return {
    type: 'tool-research_topic',
    toolCallId,
    state,
    input: { topic: 'ai' },
    ...extra,
  } as UIMessage['parts'][number]
}

describe('uiMessagesToChatMessages', () => {
  it('collapses a user turn to a single bubble', () => {
    const rows = uiMessagesToChatMessages([
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Hello ' }, { type: 'text', text: 'there' }] },
    ])

    expect(rows).toEqual([
      { id: 'user-u1', role: 'user', messageType: 'text', content: 'Hello there' },
    ])
  })

  it('emits one row per assistant part, keyed stably by part index', () => {
    const rows = uiMessagesToChatMessages([
      assistant([
        { type: 'text', text: 'Looking into it.' },
        toolPart('input-available'),
        { type: 'text', text: 'Here you go.' },
      ]),
    ])

    expect(rows.map((row) => row.id)).toEqual(['agent-m1-0', 'tool-call-1', 'agent-m1-2'])
    expect(rows[0]).toMatchObject({ role: 'agent', messageType: 'text', content: 'Looking into it.' })
    expect(rows[2]).toMatchObject({ content: 'Here you go.' })
  })

  it('renders a running tool as "Calling <tool>" with no done flag', () => {
    for (const state of ['input-streaming', 'input-available', 'approval-requested', 'approval-responded']) {
      const [row] = uiMessagesToChatMessages([assistant([toolPart(state)])])
      expect(row.content).toBe('Calling research_topic')
      expect(row.metadata).toEqual({ toolName: 'research_topic', toolCallId: 'call-1' })
    }
  })

  it('renders a completed tool as "<tool>: Done" and carries the result through', () => {
    const output = { sources: [{ url: 'https://reuters.com/a', title: 'A' }] }
    const [row] = uiMessagesToChatMessages([
      assistant([toolPart('output-available', { output })]),
    ])

    expect(row.content).toBe('research_topic: Done')
    expect(row.metadata).toEqual({
      toolName: 'research_topic',
      toolCallId: 'call-1',
      done: true,
      success: true,
      result: output,
    })
  })

  it('renders a failed tool as "<tool>: Failed" with its error text', () => {
    const [row] = uiMessagesToChatMessages([
      assistant([toolPart('output-error', { errorText: 'upstream 502' })]),
    ])

    expect(row.content).toBe('research_topic: Failed')
    expect(row.metadata).toMatchObject({ done: true, success: false, errorText: 'upstream 502' })
  })

  it('treats a denied approval as finished-and-unsuccessful, not as a crash', () => {
    const [row] = uiMessagesToChatMessages([assistant([toolPart('output-denied')])])

    // The suffix drives the cross icon, so it must stay "Failed"; `denied` distinguishes the cause.
    expect(row.content).toBe('research_topic: Failed')
    expect(row.metadata).toMatchObject({ done: true, success: false, denied: true })
    expect(row.metadata).not.toHaveProperty('errorText')
  })

  it('names dynamic tools from the part, not the type tag', () => {
    const [row] = uiMessagesToChatMessages([
      assistant([{
        type: 'dynamic-tool',
        toolName: 'generate_video',
        toolCallId: 'call-9',
        state: 'input-available',
        input: {},
      } as UIMessage['parts'][number]]),
    ])

    expect(row.content).toBe('Calling generate_video')
    expect(row.metadata).toMatchObject({ toolName: 'generate_video', toolCallId: 'call-9' })
  })

  it('never renders an empty bubble for a text part that has not streamed yet', () => {
    // `text-start` arrives before the first delta; the old parser created no row until content came.
    expect(uiMessagesToChatMessages([assistant([{ type: 'text', text: '' }])])).toEqual([])
    expect(uiMessagesToChatMessages([{ id: 'u2', role: 'user', parts: [] }])).toEqual([])
  })

  it('ignores part kinds the panel has no row for', () => {
    const rows = uiMessagesToChatMessages([
      assistant([
        { type: 'step-start' },
        { type: 'reasoning', text: 'thinking' },
        { type: 'text', text: 'Done.' },
      ] as UIMessage['parts']),
    ])

    expect(rows).toHaveLength(1)
    expect(rows[0].content).toBe('Done.')
  })

  it('keeps turns in order across several messages', () => {
    const rows = uiMessagesToChatMessages([
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'go' }] },
      assistant([toolPart('output-available', { output: {} }), { type: 'text', text: 'ok' }], 'a1'),
      { id: 'u2', role: 'user', parts: [{ type: 'text', text: 'again' }] },
    ])

    expect(rows.map((row) => row.id)).toEqual(['user-u1', 'tool-call-1', 'agent-a1-1', 'user-u2'])
  })
})
