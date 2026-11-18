/**
 * ENG-2189: a tool's text reply, with its structured data when it has some.
 *
 * Some MCP clients (Claude) show `structuredContent` instead of the text when both are present, so a
 * reply that only lives in the text is never seen: set_up_brand_voice's draft reached the chat as
 * `{"versionId": …}` alone. The structured copy therefore carries the reply too.
 */
export function textToolResult(text: string, structuredContent?: Record<string, unknown>) {
  const content = [{ type: 'text' as const, text }]
  if (!structuredContent) return { content }
  return { content, structuredContent: withReply(structuredContent, text) }
}

/** ENG-2196: a tool's own structured copy with its text reply added, for results built outside textToolResult. */
export function withReply<T extends object>(structuredContent: T, text: string): T & { reply: string } {
  return { ...structuredContent, reply: text }
}
