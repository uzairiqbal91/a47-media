import type { ModelMessage } from 'ai'

export interface AgentHistoryRow {
  role: string
  message_type: string
  content: string
}

export function historyToModelMessages(rows: AgentHistoryRow[]): ModelMessage[] {
  const messages: ModelMessage[] = []
  for (const row of rows) {
    if (row.role === 'user' && row.message_type === 'text') {
      messages.push({ role: 'user', content: row.content })
    } else if (row.role === 'agent' && row.message_type === 'text') {
      messages.push({ role: 'assistant', content: row.content })
    }
  }
  return messages
}

export function assistantTextFromModelMessages(
  messages: ModelMessage[],
  inputMessageCount: number,
): string[] {
  const texts: string[] = []
  for (const message of messages.slice(inputMessageCount)) {
    if (message.role !== 'assistant') continue
    if (typeof message.content === 'string') {
      if (message.content) texts.push(message.content)
      continue
    }
    const text = message.content
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join('')
    if (text) texts.push(text)
  }
  return texts
}

export function workflowAssistantEventKey(taskId: string, outputIndex: number): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId)) {
    throw new Error('taskId must be a UUID')
  }
  if (!Number.isInteger(outputIndex) || outputIndex < 0 || outputIndex > 100) {
    throw new Error('outputIndex is invalid')
  }
  return `${taskId}:assistant:${outputIndex}`
}

export function workflowStepEventKey(taskId: string, stepNumber: number): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId)) {
    throw new Error('taskId must be a UUID')
  }
  if (!Number.isInteger(stepNumber) || stepNumber < 0 || stepNumber > 15) {
    throw new Error('stepNumber is invalid')
  }
  return `${taskId}:step:${stepNumber}:end`
}

export function workflowToolResultEventKey(
  taskId: string,
  stepNumber: number,
  toolCallId: string,
): string {
  if (!toolCallId.trim() || toolCallId.length > 200) throw new Error('toolCallId is invalid')
  return `${workflowStepEventKey(taskId, stepNumber)}:tool:${toolCallId}`
}

/**
 * Chat-row key for one tool call. Distinct from `workflowToolResultEventKey`, which is the
 * telemetry row: the two stores share no uniqueness, but mixing the strings would make a replay
 * look like a collision across logs.
 *
 * Bound to 200 characters because `upsertTaskMessage` refuses a longer `eventKey`. A production
 * Anthropic id is ~32 characters; anything that would overflow is rejected rather than silently
 * truncated into a colliding key.
 */
export function workflowToolCallMessageEventKey(taskId: string, toolCallId: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId)) {
    throw new Error('taskId must be a UUID')
  }
  if (!toolCallId.trim() || toolCallId.length > 200) throw new Error('toolCallId is invalid')
  const key = `${taskId}:tool-call:${toolCallId}`
  if (key.length > 200) throw new Error('toolCallId is invalid')
  return key
}

export function workflowInterviewEventKey(taskId: string, waitSequence: number): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId)) {
    throw new Error('taskId must be a UUID')
  }
  if (!Number.isInteger(waitSequence) || waitSequence < 1 || waitSequence > 1000) {
    throw new Error('waitSequence is invalid')
  }
  return `${taskId}:interview:${waitSequence}`
}

/**
 * ENG-1580 (review) — the model's closing reply: the LAST message of the run, when it is the assistant's
 * and asks for no tool. A run cut off by the step limit or the failure guard ends on a tool call or its
 * result, and its last words were narration ("Let me make the reel now"), not a reason. Null then.
 */
export function finalAssistantReply(messages: ModelMessage[], inputMessageCount: number): string | null {
  const last = messages.slice(inputMessageCount).at(-1)
  if (!last || last.role !== 'assistant') return null
  if (typeof last.content === 'string') return last.content.trim() || null
  if (last.content.some((part) => part.type === 'tool-call')) return null
  const text = last.content.filter((part) => part.type === 'text').map((part) => part.text).join('').trim()
  return text || null
}
