import { describe, expect, it } from 'vitest'

import { parseWorkflowChatRequest } from '../chat-request'

describe('parseWorkflowChatRequest', () => {
  it('extracts and trims the latest AI SDK user message', () => {
    expect(parseWorkflowChatRequest({
      conversation_id: '11111111-1111-4111-8111-111111111111',
      messages: [
        { role: 'assistant', parts: [{ type: 'text', text: 'older' }] },
        { role: 'user', parts: [{ type: 'text', text: '  run the probe  ' }] },
      ],
    })).toEqual({
      conversationId: '11111111-1111-4111-8111-111111111111',
      instruction: 'run the probe',
    })
  })

  it('rejects an empty or oversized latest user message', () => {
    expect(() => parseWorkflowChatRequest({
      messages: [{ role: 'user', parts: [{ type: 'text', text: '   ' }] }],
    })).toThrow('Instruction is required')

    expect(() => parseWorkflowChatRequest({
      messages: [{ role: 'user', parts: [{ type: 'text', text: 'x'.repeat(10_001) }] }],
    })).toThrow('Instruction is too long')
  })

  it('does not accept a client-asserted actor or task identity', () => {
    const result = parseWorkflowChatRequest({
      actorUserId: 'attacker',
      taskId: 'forged',
      messages: [{ role: 'user', parts: [{ type: 'text', text: 'hello' }] }],
    })
    expect(result).toEqual({ conversationId: undefined, instruction: 'hello' })
  })
})
