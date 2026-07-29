import { describe, expect, it } from 'vitest'

import { parseCreateAgentTurnInput } from '../contracts'

const validInput = {
  workspaceId: '11111111-1111-4111-8111-111111111111',
  actorUserId: '22222222-2222-4222-8222-222222222222',
  conversationId: '33333333-3333-4333-8333-333333333333',
  clientRequestId: '44444444-4444-4444-8444-444444444444',
  instruction: '  inspect the workspace  ',
}

describe('parseCreateAgentTurnInput', () => {
  it('trims the instruction and accepts only server-persistable identifiers', () => {
    expect(parseCreateAgentTurnInput(validInput)).toEqual({
      ...validInput,
      instruction: 'inspect the workspace',
    })
  })

  it('keeps conversationId optional for atomic server-owned conversation creation', () => {
    const { conversationId: _conversationId, ...withoutConversation } = validInput

    expect(parseCreateAgentTurnInput(withoutConversation)).toEqual({
      ...withoutConversation,
      instruction: 'inspect the workspace',
    })
  })

  it('rejects client-forged fields and oversized instructions', () => {
    expect(() => parseCreateAgentTurnInput({ ...validInput, taskId: 'forged' })).toThrow()
    expect(() => parseCreateAgentTurnInput({ ...validInput, instruction: 'x'.repeat(10_001) }))
      .toThrow(/10,000/i)
  })
})
