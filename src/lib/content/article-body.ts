/**
 * Shared resolver for a text content_output's article body.
 *
 * Text bodies live in the `content` JSONB column of `content_outputs` as a markdown string, in
 * one of these shapes:
 *   - bare string                                  → path []
 *   - `{ content: "…markdown…" }`                  → path ['content']
 *   - `{ body | full_text | conclusion: "…" }`     → path [key]
 *   - `{ content: { body | full_text | conclusion: "…" } }` → path ['content', key]
 *
 * Every surface that READS a text body (ContentDetailPanel, copy/DOCX export, the editor) and
 * the edit-text route that WRITES it must resolve through this one helper so they can never
 * disagree about which field is authoritative. Precedence matches
 * `appendFootnoteToTextContent` (the function that decides where the `Sources:` block lives):
 * the `content` wrapper wins over the root, and within a container `body` → `full_text` →
 * `conclusion`. The root keys are then checked as a fallback for legacy unwrapped rows.
 */
export interface ResolvedArticleBody {
  /** The markdown body string. */
  body: string
  /**
   * Key path from the content root to the body string. `[]` means the content value itself is
   * the body (a bare string) — a write replaces the whole column value.
   */
  path: string[]
}

const BODY_KEYS = ['body', 'full_text', 'conclusion'] as const

/**
 * Non-text content_outputs store a bare marker string in `content` as a format discriminator
 * (see `src/lib/automation/pipeline.ts` and `gate.ts:161`, which reads `content === 'CAROUSEL_FORMAT'`
 * to classify a row). These are NOT editable article bodies — resolving them as text would let the
 * edit-text write path overwrite a carousel/infographic row's own format signal with prose. Every
 * consumer of the resolver (display, export, edit-text) is protected by rejecting them here.
 */
const FORMAT_SENTINELS = new Set(['CAROUSEL_FORMAT', 'INFOGRAPHIC_FORMAT'])

/**
 * Is this `content` a bare format marker rather than real text?
 *
 * Exported because `resolveArticleBody` is not the only place that must not mistake the marker for
 * prose: `extractBestText` feeds the publish composer, the Copy button and the .txt download, and
 * without this check a graphic's post text pre-filled as the literal string `INFOGRAPHIC_FORMAT`.
 * One predicate, called — not a second copy of the list.
 */
export function isFormatSentinel(content: unknown): boolean {
  return typeof content === 'string' && FORMAT_SENTINELS.has(content.trim())
}

export function resolveArticleBody(content: unknown): ResolvedArticleBody | null {
  if (typeof content === 'string') {
    const body = content.trim()
    if (!body || isFormatSentinel(body)) return null
    return { body: content, path: [] }
  }
  if (!content || typeof content !== 'object' || Array.isArray(content)) return null

  const root = content as Record<string, unknown>
  const wrapper = root.content

  // `{ content: "…" }` — the wrapper itself is the body (see readableText's first branch).
  if (typeof wrapper === 'string' && wrapper.trim()) {
    return { body: wrapper, path: ['content'] }
  }

  // `{ content: { body | full_text | conclusion } }` — the generic text prompt's shape, and the
  // container appendFootnoteToTextContent targets first.
  if (wrapper && typeof wrapper === 'object' && !Array.isArray(wrapper)) {
    const inner = wrapper as Record<string, unknown>
    for (const key of BODY_KEYS) {
      const val = inner[key]
      if (typeof val === 'string' && val.trim()) return { body: val, path: ['content', key] }
    }
  }

  // Legacy unwrapped row: `{ body | full_text | conclusion }` at the root.
  for (const key of BODY_KEYS) {
    const val = root[key]
    if (typeof val === 'string' && val.trim()) return { body: val, path: [key] }
  }

  return null
}

/**
 * Matches a writer-emitted inline image DIRECTION — a bracketed art-direction note the model drops
 * into prose despite the prompt's ban, e.g. `[Image 1: Hero - Elliot Anderson in Manchester City
 * kit]`, `[Photo: the stadium]`, `[Graphic: £35m acquisition]`. These are NOT real images;
 * the actual in-body images are added later as markdown `![](url)` by `generateBodyImages`. Left in
 * place they render as literal `[Image N: …]` text to the reader.
 *
 * Guardrails so we never eat legitimate content. This deletes reader-visible prose, so it is tuned
 * for PRECISION over recall — a surviving placeholder is a cosmetic blemish, a deleted sentence is
 * content loss:
 *   - the bracket must open with an image keyword AND then be either the whole bracket
 *     (`[Image]`, `[Image 2]`) or followed by a colon (`[Image 1: …]`, `[Photo: …]`). A keyword that
 *     merely begins a phrase is ordinary prose and is kept — `[Hero mural]`, `[Visual storyteller]`
 *     and `[Figure showing a 12% rise]` all survive, where a bare keyword-prefix match ate them;
 *   - words that are ALSO ordinary nouns (`hero`, `figure`, `visual`, `picture`) only match in the
 *     explicit `keyword:` form. `[Figure 3]` and `[Hero]` are far more likely to be a real
 *     cross-reference or a pull-quote label than art direction, and deleting one loses prose;
 *   - ordinary bracketed asides like `[note]` or `[1]` citations never match;
 *   - a closing `]` immediately followed by `(` is a markdown link/image (`![](url)`,
 *     `[Photo credit](https://…)`) — the negative lookahead preserves those;
 *   - no `]` or newline inside, so it only ever spans a single bracketed marker.
 */
const INLINE_IMAGE_PLACEHOLDER = new RegExp(
  [
    // Unambiguous art-direction words: bare, numbered, or with a colon.
    String.raw`!?\[\s*(?:image|img|photo|graphic|illustration|infographic)s?\b\s*\d*\s*(?::[^\]\n]*)?\](?!\()`,
    // Words that double as ordinary nouns: ONLY the explicit `keyword:` form.
    String.raw`!?\[\s*(?:pic|picture|hero|visual|figure|caption)s?\b\s*\d*\s*:[^\]\n]*\](?!\()`,
  ].join('|'),
  'gi',
)

/**
 * Strip writer-emitted inline image placeholders (`[Image N: …]`, `[Photo: …]`, `[Graphic: …]`) from
 * a markdown body, collapsing the blank lines a removed standalone marker leaves behind. Preserves
 * real markdown image embeds (`![](url)`) and links. Idempotent and safe on any string.
 */
export function stripInlineImagePlaceholders(body: string): string {
  if (!body) return body
  return body
    .replace(INLINE_IMAGE_PLACEHOLDER, '')
    // Trim trailing whitespace a mid-line removal leaves, then collapse the 3+ newlines a removed
    // standalone-line marker creates back down to a single paragraph break.
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** A Markdown heading line: "## Spot". */
const MARKDOWN_HEADING_LINE = /^[ \t]{0,3}#{1,6}[ \t]+(.*?)[ \t#]*$/

/**
 * ENG-1651 — a line that is only a bold label: "**The Spot**", "__Spot__", "**Spot:**". A short label
 * (at most eight words) that ends no sentence; a bold sentence ("**Not a flight perk.**") is prose.
 */
const BOLD_LABEL_LINE = /^[ \t]{0,3}(\*\*|__)(?=\S)([^*_\n]*?\S)\1[ \t]*:?[ \t]*$/

/**
 * ENG-1651 — the words of a heading line (a Markdown heading or a bold label line), or null for any
 * other line. PURE.
 */
export function headingLineText(line: string): string | null {
  const heading = MARKDOWN_HEADING_LINE.exec(line)
  if (heading) return heading[1]
  const label = BOLD_LABEL_LINE.exec(line)
  if (!label) return null
  const text = label[2].replace(/:$/, '').trim()
  if (/[.!?…]["”’)]*$/u.test(text) || text.split(/\s+/).length > 8) return null
  return text
}

/**
 * ENG-1651 — a read-aloud script with its heading lines taken out (prod 25 Oct, e992a91d: "**The
 * Spot**", "**The Explain**" in a script read aloud). A structure the operator names orders what is
 * said; it is never said as a label. Only lines that are WHOLLY a heading go; the blank lines they
 * leave collapse to one paragraph break. Idempotent and safe on any string.
 */
export function stripHeadingLines(body: string): string {
  if (!body) return body
  const kept = body.split('\n').filter((line) => headingLineText(line) === null)
  if (kept.length === body.split('\n').length) return body
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * Return a copy of `content` with `newBody` written back to the same location
 * `resolveArticleBody` resolved — never a sibling field. For a bare-string body (`path: []`)
 * the new body string IS the new content value.
 */
export function replaceArticleBody(content: unknown, resolved: ResolvedArticleBody, newBody: string): unknown {
  if (resolved.path.length === 0) return newBody

  const clone = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(clone)
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = clone(v)
      return out
    }
    return value
  }

  const next = clone(content) as Record<string, unknown>
  let cursor: Record<string, unknown> = next
  for (let i = 0; i < resolved.path.length - 1; i++) {
    cursor = cursor[resolved.path[i]] as Record<string, unknown>
  }
  cursor[resolved.path[resolved.path.length - 1]] = newBody
  return next
}
