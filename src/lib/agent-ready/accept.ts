// ENG-2298: HTTP content negotiation for agents (RFC 9110 §12.5.1). A request gets Markdown only when it
// names text/markdown and ranks it at least as high as text/html. `*/*` alone never picks Markdown, so a
// browser or a crawler that sends no Accept header keeps getting the page.

type MediaRange = { type: string; q: number }

function parseAccept(header: string): MediaRange[] {
  return header
    .split(',')
    .map((part) => {
      const [type, ...params] = part.trim().split(';')
      let q = 1
      for (const param of params) {
        const [key, value] = param.trim().split('=')
        if (key?.trim().toLowerCase() === 'q') {
          const parsed = Number(value)
          q = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), 1) : 0
        }
      }
      return { type: type.trim().toLowerCase(), q }
    })
    .filter((range) => range.type.length > 0)
}

function qualityOf(ranges: MediaRange[], exact: string): number {
  const [major] = exact.split('/')
  let best = -1
  let specificity = -1
  for (const range of ranges) {
    const level = range.type === exact ? 2 : range.type === `${major}/*` ? 1 : range.type === '*/*' ? 0 : -1
    if (level > specificity) {
      specificity = level
      best = range.q
    }
  }
  return best
}

/** True when the Accept header asks for Markdown first (ties with HTML go to Markdown, which was named). */
export function prefersMarkdown(accept: string | null | undefined): boolean {
  if (!accept) return false
  const ranges = parseAccept(accept)
  const markdown = ranges.find((range) => range.type === 'text/markdown')
  if (!markdown || markdown.q <= 0) return false
  return markdown.q >= qualityOf(ranges, 'text/html')
}
