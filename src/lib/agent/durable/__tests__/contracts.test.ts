import { describe, expect, it } from 'vitest'
import { parseDurableAgentTurnInput } from '../contracts'

const validInput = {
  workspaceId: '11111111-1111-4111-8111-111111111111',
  actorUserId: '22222222-2222-4222-8222-222222222222',
  conversationId: '33333333-3333-4333-8333-333333333333',
  taskId: '44444444-4444-4444-8444-444444444444',
  instruction: '  inspect the workspace  ',
}

describe('parseDurableAgentTurnInput', () => {
  it('trims the instruction and returns only serializable identifiers', () => {
    expect(parseDurableAgentTurnInput(validInput)).toEqual({
      ...validInput,
      instruction: 'inspect the workspace',
    })
  })

  it('rejects instructions over 10,000 characters', () => {
    expect(() =>
      parseDurableAgentTurnInput({ ...validInput, instruction: 'x'.repeat(10_001) }),
    ).toThrow(/10,000/i)
  })

  it('rejects runtime objects at the serialization boundary', () => {
    expect(() =>
      parseDurableAgentTurnInput({ ...validInput, serviceClient: {} }),
    ).toThrow()
  })
})
