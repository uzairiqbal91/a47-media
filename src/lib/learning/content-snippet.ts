/**
 * Short preview of content_outputs.content for learning signals and prompt history.
 */
export function contentOutputSnippet(content: unknown, maxLen = 120): string {
  if (!content) return ''
  let text = ''
  if (typeof content === 'object' && content !== null && 'content' in content) {
    const inner = (content as { content: unknown }).content
    text = typeof inner === 'string' ? inner : JSON.stringify(inner)
  } else if (typeof content === 'string') {
    text = content
  } else {
    text = JSON.stringify(content)
  }
  return text.replace(/\s+/g, ' ').trim().slice(0, maxLen)
}
