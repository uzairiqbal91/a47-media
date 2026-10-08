/**
 * ENG-214 — the projection that replaces the bespoke `UIMessageChunk` switch.
 *
 * These assertions are the CONTRACT `ToolCallMessage` reads: it derives its spinner/tick/cross from
 * a regex over `content` and from `metadata.done`, so the exact strings matter more than they look.
 */
import { describe, expect, it } from 'vitest'
import type { UIMessage } from 'ai'

import {
  uiMessagesToChatMessages,
  settleRunningToolParts,
  supersededRunningToolCallIds,
  retainUnpersistedStreamedMessages,
  OPERATOR_STEP_FAILURE_TEXT,
} from '../chat-ui-messages'
import type { ChatMessageData } from '../ChatMessage'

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

function pipelinePart(
  toolCallId: string,
  state: string,
  extra: Record<string, unknown> = {},
): UIMessage['parts'][number] {
  return {
    type: 'tool-generate_full_pipeline',
    toolCallId,
    state,
    input: { modality: 'article' },
    ...extra,
  } as UIMessage['parts'][number]
}

describe('uiMessagesToChatMessages', () => {
  it('collapses a user turn to a single bubble', () => {
    const rows = uiMessagesToChatMessages([
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Hello ' }, { type: 'text', text: 'there' }] },
    ])

    expect(rows).toEqual([
      { id: 'user-u1', role: 'user', messageType: 'text', content: 'Hello there', isOwn: true },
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
      // ENG-1020: the step line never shows the tool's own error text — it is written for the model.
      errorText: OPERATOR_STEP_FAILURE_TEXT,
      // Still carried: "Show raw" matters most when the step went wrong.
      result: output,
    })
  })

  it('reads a json-wrapped failure and an error-text result the same way', () => {
    const wrapped = uiMessagesToChatMessages([
      assistant([toolPart('output-available', {
        output: { type: 'json', value: { success: false, error: 'The usage was refunded.' } },
      })]),
    ])
    const thrown = uiMessagesToChatMessages([
      assistant([toolPart('output-available', {
        output: { type: 'error-text', value: 'Instagram lookup failed.' },
      }, 'call-2')]),
    ])
    expect(wrapped[0].content).toBe('research_topic: Failed')
    expect(wrapped[0].metadata).toMatchObject({ success: false, errorText: OPERATOR_STEP_FAILURE_TEXT })
    expect(thrown[0].content).toBe('research_topic: Failed')
    expect(thrown[0].metadata).toMatchObject({ success: false, errorText: OPERATOR_STEP_FAILURE_TEXT })
  })

  it('falls back to a generic message when the failure envelope names no error', () => {
    const [row] = uiMessagesToChatMessages([
      assistant([toolPart('output-available', { output: { success: false } })]),
    ])

    expect(row.content).toBe('research_topic: Failed')
    expect(row.metadata).toMatchObject({ success: false, errorText: OPERATOR_STEP_FAILURE_TEXT })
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

  it('renders a failed tool as "<tool>: Failed" with a plain status, not the raw error', () => {
    const [row] = uiMessagesToChatMessages([
      assistant([toolPart('output-error', { errorText: 'upstream 502' })]),
    ])

    expect(row.content).toBe('research_topic: Failed')
    expect(row.metadata).toMatchObject({
      done: true,
      success: false,
      errorText: OPERATOR_STEP_FAILURE_TEXT,
      // Still reachable under "Show details".
      result: { error: 'upstream 502' },
    })
  })

  // ENG-1020, staging task 6c64cd08: the first generate call failed with a notice written for the
  // model ("…nothing was saved… Do NOT tell the operator…"), the model retried and saved the piece.
  it('never puts model-directed failure text on the step line', () => {
    const modelNote = 'Generation did not complete and nothing was saved. The pipeline reported: No article_id '
      + 'was supplied. Call research_topic first. Do NOT tell the operator this is a backend fault.'
    const rows = uiMessagesToChatMessages([
      assistant([
        toolPart('output-available', { output: { success: false, error: modelNote } }),
        toolPart('output-error', { errorText: modelNote }, 'call-2'),
      ]),
    ])
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      const shown = String(row.metadata?.errorText)
      expect(shown).toBe(OPERATOR_STEP_FAILURE_TEXT)
      expect(shown).not.toMatch(/nothing was saved|Do NOT|operator/i)
    }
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

describe('settleRunningToolParts', () => {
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
    const messages: UIMessage[] = [
      assistant([
        toolPart('input-available'),
        pipelinePart('gen-1', 'input-available'),
        pipelinePart('gen-2', 'input-available'),
      ]),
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

describe('superseded running tools', () => {
  it('closes the first spinner when the same tool is called again without a result', () => {
    const messages: UIMessage[] = [
      assistant([
        pipelinePart('gen-1', 'input-available'),
        pipelinePart('gen-2', 'input-available'),
      ]),
    ]

    expect([...supersededRunningToolCallIds(messages)]).toEqual(['gen-1'])

    const rows = uiMessagesToChatMessages(messages)
    expect(rows.map((row) => row.content)).toEqual([
      'generate_full_pipeline: Failed',
      'Calling generate_full_pipeline',
    ])
    expect(rows[0].metadata).toMatchObject({ done: true, success: false })
  })

  it('does not close a different tool that is still running in parallel', () => {
    const rows = uiMessagesToChatMessages([
      assistant([
        toolPart('input-available', {}, 'research-1'),
        pipelinePart('gen-1', 'input-available'),
      ]),
    ])
    expect(rows.map((row) => row.content)).toEqual([
      'Calling research_topic',
      'Calling generate_full_pipeline',
    ])
  })

  it('closes the hung first call when the retry has already finished', () => {
    const rows = uiMessagesToChatMessages([
      assistant([
        pipelinePart('gen-1', 'input-available'),
        pipelinePart('gen-2', 'output-available', { output: { success: true } }),
      ]),
    ])
    expect(rows.map((row) => row.content)).toEqual([
      'generate_full_pipeline: Failed',
      'generate_full_pipeline: Done',
    ])
  })
})

/**
 * ENG-491 - the end-of-turn reconcile must not delete a message the server has not saved YET.
 *
 * Reported as "the chat shrinks while I watch, and reloading brings everything back". The reload
 * bringing it back IS the diagnosis: the rows were persisted, and the live panel threw away its own
 * copy a moment before they landed.
 */
describe('retainUnpersistedStreamedMessages', () => {
  const text = (value: string) => ({ type: 'text', text: value }) as UIMessage['parts'][number]
  const userMessage = (parts: UIMessage['parts'], id = 'u1'): UIMessage =>
    ({ id, role: 'user', parts })
  const persisted = (
    role: 'agent' | 'user',
    content: string,
  ): ChatMessageData => ({ id: `${role}-${content}`, role, messageType: 'text', content })

  it('drops a streamed message once the DB has its text', () => {
    const kept = retainUnpersistedStreamedMessages(
      [assistant([text('Here is your carousel.')])],
      [persisted('agent', 'Here is your carousel.')],
    )
    expect(kept).toEqual([])
  })

  it('KEEPS the tail the refetch raced, so the failure notice and the retry stay on screen', () => {
    const kept = retainUnpersistedStreamedMessages(
      [
        assistant([text('Researching the topic now.')], 'm1'),
        assistant([text('Generation did not complete and nothing was saved.')], 'm2'),
        assistant([text('Let me retry that carousel generation:')], 'm3'),
      ],
      // The refetch landed while only the first step had been written.
      [persisted('agent', 'Researching the topic now.')],
    )
    expect(kept.map((message) => message.id)).toEqual(['m2', 'm3'])
  })

  it('keeps an assistant message whose parts are only PARTLY persisted', () => {
    const kept = retainUnpersistedStreamedMessages(
      [assistant([text('Working on it.'), text('And here is the result.')], 'm1')],
      [persisted('agent', 'Working on it.')],
    )
    expect(kept.map((message) => message.id)).toEqual(['m1'])
  })

  it('keeps a user message the server has not written back', () => {
    const kept = retainUnpersistedStreamedMessages(
      [userMessage([text('make me a '), text('carousel')])],
      [persisted('agent', 'On it.')],
    )
    expect(kept.map((message) => message.id)).toEqual(['u1'])
  })

  it('matches a user message on the JOIN of its parts, the way the projection emits it', () => {
    const kept = retainUnpersistedStreamedMessages(
      [userMessage([text('make me a '), text('carousel')])],
      [persisted('user', 'make me a carousel')],
    )
    expect(kept).toEqual([])
  })

  it('drops a tool-only message, because a chip is not worth a spinner that never settles', () => {
    const kept = retainUnpersistedStreamedMessages(
      [assistant([toolPart('output-available', { output: { success: true } })])],
      [],
    )
    expect(kept).toEqual([])
  })

  it('does not let persisted AGENT text satisfy an identical USER message', () => {
    const kept = retainUnpersistedStreamedMessages(
      [userMessage([text('summarise this')])],
      [persisted('agent', 'summarise this')],
    )
    expect(kept.map((message) => message.id)).toEqual(['u1'])
  })

  it('ignores whitespace the two sides disagree about', () => {
    const kept = retainUnpersistedStreamedMessages(
      [assistant([text('  Done.\n')])],
      [persisted('agent', 'Done.')],
    )
    expect(kept).toEqual([])
  })
})
