/**
 * The base64 payload of a `data:image/...;base64,` URI, or null when it is not one.
 *
 * Parsed by prefix and index, never by a greedy regexp: generated assets and placed photos can be
 * several MB, and this keeps a malformed value inside the caller's per-slide recovery.
 */
export function dataImagePayload(value: string): string | null {
  if (!value.startsWith('data:image/')) return null
  const separator = value.indexOf(',')
  if (separator < 0 || !/;base64$/i.test(value.slice(0, separator))) return null
  // Buffer's base64 decoder accepts ASCII whitespace, so avoid scanning/copying a potentially
  // multi-megabyte payload merely to normalize line wrapping.
  const payload = value.slice(separator + 1)
  return payload.length > 0 ? payload : null
}
