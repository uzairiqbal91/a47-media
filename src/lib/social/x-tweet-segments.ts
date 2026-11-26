/**
 * How a caption becomes an X thread.
 *
 * It models how X splits a long caption into a thread, so the disclaimer check can tell which tweet
 * a graphic's disclaimer would land in.
 */

/**
 * Split long text into 280-char tweet segments, preferring to break on whitespace.
 *
 * Note the ordering, which is load-bearing for compliance: blank lines are honoured FIRST, before
 * any length test — and `body.media` rides only the FIRST segment, so whatever is not in it is a
 * reply to the picture rather than a caption on it.
 *
 * `composeDisclosedCaption` used to join a graphic's caption to its disclaimer with `\n\n`, which
 * made every gate-authored caption split here; that separator is now a single `\n`. The split still
 * happens whenever the operator's or the pipeline's own body text contains a blank line
 * (`resolveGraphicCaption` joins hook and body with `\n\n`), and whenever the caption exceeds 280
 * characters. Both put the disclaimer in tweet 2.
 */
export function splitIntoTweetSegments(text: string, maxLen = 280): string[] {
  const cleaned = text.trim()
  if (!cleaned) return []

  // If the user already separated tweets with blank lines, respect that first.
  const paragraphs = cleaned.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  const segments: string[] = []

  const pushChunked = (chunk: string) => {
    let remaining = chunk
    while (remaining.length > maxLen) {
      let sliceEnd = maxLen
      const lastSpace = remaining.lastIndexOf(' ', maxLen)
      if (lastSpace > maxLen * 0.6) {
        sliceEnd = lastSpace
      }
      segments.push(remaining.slice(0, sliceEnd).trim())
      remaining = remaining.slice(sliceEnd).trim()
    }
    if (remaining.length) segments.push(remaining)
  }

  if (paragraphs.length > 1) {
    for (const p of paragraphs) pushChunked(p)
  } else {
    pushChunked(cleaned)
  }

  return segments
}
