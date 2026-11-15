import { describe, expect, it } from 'vitest'

import {
  AGENT_BUSY_CODE,
  AGENT_BUSY_NOTICE,
  CONNECTION_LOST_NOTICE,
  chatSendErrorNotice,
} from '../chat-send-errors'

/**
 * ENG-540. The exact string `WorkflowChatTransport` throws on a non-2xx send
 * (@ai-sdk/workflow 1.0.44, `dist/index.js`): status and body, both flattened into one message.
 */
function sdkSendFailure(status: number, body: unknown): Error {
  return new Error(`Failed to fetch chat: ${status} ${JSON.stringify(body)}`)
}

describe('chatSendErrorNotice', () => {
  it('reads a refused send as the agent being busy, not as a lost connection', () => {
    // The reported bug: this said "Connection to agent lost. Please try again." while the
    // connection was fine and retrying was the one thing that could not work.
    const result = chatSendErrorNotice(sdkSendFailure(429, {
      error: 'The agent is still finishing the previous message in this conversation.',
      code: AGENT_BUSY_CODE,
    }))

    expect(result.agentBusy).toBe(true)
    expect(result.notice).toBe(AGENT_BUSY_NOTICE)
    expect(result.notice).not.toMatch(/connection/i)
  })

  it('still recognises the refusal when the status prefix is not the SDK wording', () => {
    // The prefix belongs to a dependency and an upgrade may reword it. The code is ours.
    const result = chatSendErrorNotice(new Error(`{"code":"${AGENT_BUSY_CODE}"}`))

    expect(result.agentBusy).toBe(true)
  })

  it('still recognises the refusal when the body carries no code of ours', () => {
    // A 429 from something in front of the route — an edge limiter — shapes no body we control.
    const result = chatSendErrorNotice(sdkSendFailure(429, { error: 'Too Many Requests' }))

    expect(result.agentBusy).toBe(true)
  })

  it('keeps the connection wording for a failure it cannot identify', () => {
    // The honest fallback. Do not tell an operator to wait for a turn that may not exist.
    const result = chatSendErrorNotice(new Error('NetworkError when attempting to fetch resource'))

    expect(result.agentBusy).toBe(false)
    expect(result.notice).toBe(CONNECTION_LOST_NOTICE)
  })

  it('does not read a 429 elsewhere in the message as a refusal', () => {
    // `\b429\b` alone would match this. The status must be the one the SDK reported.
    const result = chatSendErrorNotice(sdkSendFailure(500, {
      error: 'upstream write failed after 429 retries',
    }))

    expect(result.agentBusy).toBe(false)
    expect(result.notice).toBe(CONNECTION_LOST_NOTICE)
  })

  it('ENG-2107: a customer brand out of usage tells staff, with no Run on A47 offer', () => {
    const result = chatSendErrorNotice(sdkSendFailure(402, { error: 'x', code: 'customer_brand_out_of_usage' }))
    expect(result.outOfUsage).toBe('customer')
    expect(result.notice).toContain("A47 does not cover a customer's own brand")
  })

  it('survives a thrown value that is not an Error', () => {
    expect(chatSendErrorNotice(undefined).notice).toBe(CONNECTION_LOST_NOTICE)
    expect(chatSendErrorNotice('Failed to fetch chat: 429 {}').agentBusy).toBe(true)
  })
})
