import { createHmac } from 'node:crypto'

export function requireServerSecret(name: string): string {
  if (name.startsWith('NEXT_PUBLIC_')) throw new Error('wait-token secrets must remain server-only')
  const value = process.env[name]
  if (!value) throw new Error(`Missing required server secret: ${name}`)
  return value
}

export function deriveWaitToken(input: {
  taskId: string
  waitType: 'approval' | 'user_input'
  waitSequence: number
}): string {
  if (!Number.isInteger(input.waitSequence) || input.waitSequence < 1) {
    throw new Error('waitSequence must be a positive integer')
  }
  return createHmac('sha256', requireServerSecret('AGENT_WAIT_TOKEN_SECRET'))
    .update(`a47-agent-wait:v1:${input.waitType}:${input.taskId}:${input.waitSequence}`)
    .digest('base64url')
}
