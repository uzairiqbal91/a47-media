/**
 * How a caption becomes an X thread.
 *
 * Lives here, not in `src/app/api/x/post/route.ts`, for two reasons. The hard one: Next 16 fails the
 * BUILD on any non-handler export from a `route.ts`, and `tsc` does not catch it — so a helper the
 * request handler and its tests both need cannot live there. The other: ENG-185 needs the request
 * handler to compute the same segmentation the background poster will, so the compliance chokepoint
 * can be handed the segment that actually carries the image.
 */

/**
 * Split long text into 280-char tweet segments, preferring to break on whitespace.
 *
 * Note the ordering, which is load-bearing for compliance: blank lines are honoured FIRST, before
 * any length test. `composeDisclosedCaption` joins a graphic's caption to its mandated disclaimer
 * with exactly `\n\n`, so a compliant caption well under 280 characters still becomes two tweets —
 * and `body.media` rides only the first one.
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
