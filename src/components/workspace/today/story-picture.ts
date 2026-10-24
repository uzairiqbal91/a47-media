/**
 * ENG-1486 (Today, layout A) — which page a story's thumbnail comes from: its FIRST source, the one
 * the card lists first. One rule for the route that finds the pictures and the card that shows them,
 * so the two can never look up different pages.
 *
 * `sources` is jsonb and a row may predate any schema, so it is read defensively: anything that is
 * not an http(s) link means "no picture", which renders as a card without a thumbnail.
 */
export function storyPictureSource(sources: unknown): string | null {
  if (!Array.isArray(sources)) return null
  const url = (sources[0] as { url?: unknown } | undefined)?.url
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null
}

/** The picture for a story from the route's answer, or null when there is none (yet). */
export function storyPicture(sources: unknown, pictures: Record<string, string | null>): string | null {
  const page = storyPictureSource(sources)
  return page ? pictures[page] ?? null : null
}
