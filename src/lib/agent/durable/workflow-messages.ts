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
