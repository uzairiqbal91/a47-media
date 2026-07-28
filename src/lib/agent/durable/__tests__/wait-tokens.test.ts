import { describe, expect, it } from 'vitest'

import { deriveWaitToken } from '../wait-tokens'

const taskId = '11111111-1111-4111-8111-111111111111'
process.env.AGENT_WAIT_TOKEN_SECRET = 'test-only-wait-token-secret'

describe('deriveWaitToken', () => {
  it('is deterministic for one wait identity', () => {
    expect(deriveWaitToken({ taskId, waitType: 'approval', waitSequence: 2 }))
      .toBe(deriveWaitToken({ taskId, waitType: 'approval', waitSequence: 2 }))
  })

  it('domain-separates approval and user-input tokens', () => {
    expect(deriveWaitToken({ taskId, waitType: 'approval', waitSequence: 2 }))
      .not.toBe(deriveWaitToken({ taskId, waitType: 'user_input', waitSequence: 2 }))
  })
})
