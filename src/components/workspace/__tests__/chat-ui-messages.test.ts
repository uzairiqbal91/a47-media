/**
 * ENG-214 — the projection that replaces the bespoke `UIMessageChunk` switch.
 *
 * These assertions are the CONTRACT `ToolCallMessage` reads: it derives its spinner/tick/cross from
 * a regex over `content` and from `metadata.done`, so the exact strings matter more than they look.
 */
import { describe, expect, it } from 'vitest'
import type { UIMessage } from 'ai'

import { uiMessagesToChatMessages, settleRunningToolParts, CONTENT_PRODUCING_TOOLS, supersededRunningToolCallIds } from '../chat-ui-messages'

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
      // `args` carries the tool's input so the group accordion can show WHAT the step is working
      // on. ENG-214 deliberately withheld it (it would have been a UI change inside a refactor);
      // ENG-212 needs it, and `toolStepDetail` picks one readable field rather than dumping it.
      expect(row.metadata).toEqual({
        toolName: 'research_topic',
        toolCallId: 'call-1',
        args: { topic: 'ai' },
      })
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
      args: { topic: 'ai' },
      done: true,
      success: true,
      result: output,
    })
  })

  // `output-available` means the call RETURNED, not that it worked. `agent-tool-adapters.ts`
  // turns a thrown `FatalError: EXECUTION_FAILED: …` into `{ success: false, error }` so the model
  // can recover from it — so a fatal generation error reaches this projection as an ordinary
  // result. Reading the state alone showed those steps with a green tick while the agent was
  // apologising for them one bubble later.
  it('reads the failure out of the envelope, not just the transport state', () => {
    const output = { success: false, error: 'House Lens not found or archived' }
    const [row] = uiMessagesToChatMessages([
      assistant([toolPart('output-available', { output })]),
    ])

    expect(row.content).toBe('research_topic: Failed')
    expect(row.metadata).toMatchObject({
      done: true,
      success: false,
      errorText: 'House Lens not found or archived',
      // Still carried: "Show raw" matters most when the step went wrong.
      result: output,
    })
  })

  it('falls back to a generic message when the failure envelope names no error', () => {
    const [row] = uiMessagesToChatMessages([
      assistant([toolPart('output-available', { output: { success: false } })]),
    ])

    expect(row.content).toBe('research_topic: Failed')
    expect(row.metadata).toMatchObject({ success: false, errorText: 'The tool reported a failure.' })
  })

  // Only an explicit `success: false` is a failure — an unwrapped result, or one whose own data
  // happens to carry the key, must not be reported as a crash.
  it('does not invent a failure for a result with no success flag', () => {
    for (const output of [{ sources: [] }, {}, null, 'ok', { success: true }]) {
      const [row] = uiMessagesToChatMessages([assistant([toolPart('output-available', { output })])])
      expect(row.content).toBe('research_topic: Done')
      expect(row.metadata).not.toHaveProperty('errorText')
    }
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

describe('settleRunningToolParts (ENG-245)', () => {
  it('marks every still-running tool failed when the turn died', () => {
    const messages: UIMessage[] = [
      assistant([
        toolPart('output-available', { output: { success: true } }),
        toolPart('input-available', {}, 'call-2'),
      ]),
    ]
    const next = settleRunningToolParts(messages, 'all-failed')
    const rows = uiMessagesToChatMessages(next)
    expect(rows.map((row) => row.content)).toEqual([
      'research_topic: Done',
      'research_topic: Failed',
    ])
  })

  it('marks only the oldest producing tool done when a feed row landed', () => {
    expect(CONTENT_PRODUCING_TOOLS.has('generate_full_pipeline')).toBe(true)
    const producing = {
      type: 'tool-generate_full_pipeline',
      toolCallId: 'gen-1',
      state: 'input-available',
      input: { modality: 'article' },
    } as UIMessage['parts'][number]
    const producing2 = {
      type: 'tool-generate_full_pipeline',
      toolCallId: 'gen-2',
      state: 'input-available',
      input: { modality: 'article' },
    } as UIMessage['parts'][number]
    const messages: UIMessage[] = [
      assistant([toolPart('input-available'), producing, producing2]),
    ]
    const next = settleRunningToolParts(messages, 'oldest-content-done')
    const rows = uiMessagesToChatMessages(next)
    expect(rows.map((row) => row.content)).toEqual([
      'Calling research_topic',
      'generate_full_pipeline: Done',
      'Calling generate_full_pipeline',
    ])
  })

  it('returns the same array when nothing was running', () => {
    const messages: UIMessage[] = [assistant([{ type: 'text', text: 'hi' }])]
    expect(settleRunningToolParts(messages, 'all-failed')).toBe(messages)
    expect(settleRunningToolParts(messages, 'oldest-content-done')).toBe(messages)
  })
})

describe('superseded running tools (ENG-245)', () => {
  it('closes the first spinner when the same tool is called again without a result', () => {
    const first = {
      type: 'tool-generate_full_pipeline',
      toolCallId: 'gen-1',
      state: 'input-available',
      input: { modality: 'article' },
    } as UIMessage['parts'][number]
    const second = {
      type: 'tool-generate_full_pipeline',
      toolCallId: 'gen-2',
      state: 'input-available',
      input: { modality: 'article' },
    } as UIMessage['parts'][number]
    const messages: UIMessage[] = [assistant([first, second])]

    expect([...supersededRunningToolCallIds(messages)]).toEqual(['gen-1'])

    const rows = uiMessagesToChatMessages(messages)
    expect(rows.map((row) => row.content)).toEqual([
      'generate_full_pipeline: Done',
      'Calling generate_full_pipeline',
    ])
    expect(rows[0].metadata).toMatchObject({ done: true, success: true })
  })

  it('does not close a different tool that is still running in parallel', () => {
    const research = toolPart('input-available', {}, 'research-1')
    const generate = {
      type: 'tool-generate_full_pipeline',
      toolCallId: 'gen-1',
      state: 'input-available',
      input: { modality: 'article' },
    } as UIMessage['parts'][number]
    const rows = uiMessagesToChatMessages([assistant([research, generate])])
    expect(rows.map((row) => row.content)).toEqual([
      'Calling research_topic',
      'Calling generate_full_pipeline',
    ])
  })

  it('closes the hung first call when the retry has already finished', () => {
    const first = {
      type: 'tool-generate_full_pipeline',
      toolCallId: 'gen-1',
      state: 'input-available',
      input: { modality: 'article' },
    } as UIMessage['parts'][number]
    const second = {
      type: 'tool-generate_full_pipeline',
      toolCallId: 'gen-2',
      state: 'output-available',
      input: { modality: 'article' },
      output: { success: true },
    } as UIMessage['parts'][number]
    const rows = uiMessagesToChatMessages([assistant([first, second])])
    expect(rows.map((row) => row.content)).toEqual([
      'generate_full_pipeline: Done',
      'generate_full_pipeline: Done',
    ])
  })
})
