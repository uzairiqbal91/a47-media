/**
 * ENG-120 (plan 2026-07-25-002, U10) — snippet handling for chat search.
 *
 * Lives here rather than in the route because Next 16 rejects any non-handler export from a
 * `route.ts` at build time (tsc alone does not catch it), and the client needs the segment type.
 */

/**
 * `ts_headline` wraps matches in the sentinels the RPC asks it for — but it does NOT escape the
 * message text around them, and chat content is user-authored. Handing that string to the browser as
 * HTML would be a stored-XSS hole (any chat message could carry a `<script>`), so the snippet is
 * split into plain-text segments server-side and the client renders them as React children, which
 * escapes. A user who literally types `<mark>` into a chat gets a spurious highlight — cosmetic, not
 * a hole.
 */
export const MARK_OPEN = '<mark>'
export const MARK_CLOSE = '</mark>'

export interface SearchSnippetSegment {
  text: string
  match: boolean
}

/** Split a `ts_headline` snippet into plain-text segments, flagging the matched runs. */
export function splitSnippet(raw: string): SearchSnippetSegment[] {
  const segments: SearchSnippetSegment[] = []
  let rest = raw
  while (rest.length > 0) {
    const open = rest.indexOf(MARK_OPEN)
    if (open === -1) break
    const close = rest.indexOf(MARK_CLOSE, open + MARK_OPEN.length)
    if (close === -1) break
    if (open > 0) segments.push({ text: rest.slice(0, open), match: false })
    segments.push({ text: rest.slice(open + MARK_OPEN.length, close), match: true })
    rest = rest.slice(close + MARK_CLOSE.length)
  }
  if (rest.length > 0) segments.push({ text: rest, match: false })
  return segments
}

/**
 * The same snippet with the sentinels removed — what a plain-text consumer wants.
 *
 * DERIVED from `splitSnippet` rather than stripping independently, so the two can never disagree
 * about the visible text. They did: a naive strip removes every sentinel wherever it appears, while
 * the segmenter only consumes a `</mark>` that FOLLOWS a `<mark>`. On `a</mark>b<mark>c</mark>` the
 * strip produced `abc` while the segments rendered `a</mark>bc` — the same row showing two different
 * strings depending on which path the UI took.
 */
export function stripSnippetMarks(raw: string): string {
  return splitSnippet(raw).map((seg) => seg.text).join('')
}

/** One chat-search result as the route returns it. Shared with the chat switcher's result list. */
export interface ChatSearchResult {
  conversationId: string
  title: string
  /** Null on a title-only match (KTD8) — open the chat, do not attempt a jump. */
  messageId: string | null
  snippet: string
  snippetSegments: SearchSnippetSegment[]
  senderName: string | null
  createdAt: string
  archived: boolean
}
