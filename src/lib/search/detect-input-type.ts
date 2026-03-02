export type InputType = 'url' | 'topic'

export function detectInputType(raw: string): { type: InputType; normalizedUrl?: string } {
  const input = raw.trim()
  if (input.length < 4) return { type: 'topic' }

  // Layer 1: Explicit protocol
  if (/^https?:\/\//i.test(input)) {
    try {
      const url = new URL(input)
      if (url.hostname.includes('.')) return { type: 'url', normalizedUrl: url.href }
    } catch { /* invalid URL — treat as topic */ }
  }

  // Layer 2: www. prefix
  if (/^www\./i.test(input)) {
    try {
      const url = new URL(`https://${input}`)
      return { type: 'url', normalizedUrl: url.href }
    } catch { /* fall through */ }
  }

  // Layer 3: Bare domain heuristic (e.g., "reuters.com/article/...")
  if (!input.includes(' ') && /^[^\s]+\.[a-z]{2,6}(\/|$)/i.test(input)) {
    try {
      const url = new URL(`https://${input}`)
      return { type: 'url', normalizedUrl: url.href }
    } catch { /* fall through */ }
  }

  // Layer 4: Default to topic
  return { type: 'topic' }
}
