/**
 * Flatten a markdown string to plain text for social posting, copy, and export.
 *
 * Why: the generic text prompt (`GENERATE_CONTENT`) emits a markdown `body`
 * — `## Heading`, `**bold**` — for any text format not mapped in
 * `TEXT_FORMAT_PROMPTS`. The UI renders that as rich text (see `RichText`),
 * but LinkedIn, X and a .txt download have no markdown renderer: they would
 * publish the literal `##` and `**` characters.
 *
 * So the two consumers need OPPOSITE transforms of the same stored string —
 * markdown→HTML for the screen, markdown→plaintext here. Keep the markdown in
 * the DB as the portable source of truth; convert at the edge.
 *
 * This is a deliberately small, dependency-free flattener, not a spec-complete
 * CommonMark parser: it covers the constructs the content prompts actually
 * emit. Anything it doesn't recognise passes through untouched, which is the
 * safe direction — worst case a stray character survives, never lost prose.
 */
export function markdownToPlainText(md: string): string {
  if (!md) return ''

  let out = md

  // Fenced code blocks → keep the inner text, drop the fences.
  out = out.replace(/```[^\n]*\n([\s\S]*?)```/g, (_m, code: string) => code)

  // Images ![alt](url) → alt. MUST precede links: the syntaxes overlap and the
  // link rule would otherwise leave a dangling "!".
  out = out.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')

  // Links [text](url) → "text (url)". Keeping the URL matters for social: the
  // href is invisible in plain text, so dropping it would lose the click.
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')

  // ATX headings: strip the leading #s, keep the heading text as its own line.
  out = out.replace(/^[ \t]*#{1,6}[ \t]+/gm, '')

  // Blockquote markers.
  out = out.replace(/^[ \t]*>[ \t]?/gm, '')

  // Horizontal rules → blank. MUST precede the list rule, or "- - -" would
  // first be eaten as a bullet.
  out = out.replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, '')

  // Unordered list markers → a real bullet. Requires trailing space, so a bare
  // "---" is not mistaken for a list item.
  out = out.replace(/^[ \t]*[-*+][ \t]+/gm, '• ')

  // Emphasis. Longest delimiter first, else "**x**" would be half-eaten by the
  // single-* rule and leak a stray asterisk.
  out = out.replace(/(\*\*\*)(\S[\s\S]*?\S|\S)\1/g, '$2')
  out = out.replace(/(\*\*)(\S[\s\S]*?\S|\S)\1/g, '$2')
  out = out.replace(/\*(\S[\s\S]*?\S|\S)\*/g, '$1')

  // Underscore emphasis is gated on non-word neighbours so identifiers like
  // `snake_case_name` survive — a naked /_(.+?)_/ would mangle them to
  // "snakecasename". Lookahead only (no lookbehind: it's ES2018 and this ships
  // to the browser).
  out = out.replace(/(^|[^A-Za-z0-9])___(\S[\s\S]*?\S|\S)___(?=[^A-Za-z0-9]|$)/g, '$1$2')
  out = out.replace(/(^|[^A-Za-z0-9])__(\S[\s\S]*?\S|\S)__(?=[^A-Za-z0-9]|$)/g, '$1$2')
  out = out.replace(/(^|[^A-Za-z0-9])_(\S[\s\S]*?\S|\S)_(?=[^A-Za-z0-9]|$)/g, '$1$2')

  // Strikethrough + inline code.
  out = out.replace(/~~(\S[\s\S]*?\S|\S)~~/g, '$1')
  out = out.replace(/`([^`]+)`/g, '$1')

  // Collapse the blank runs left behind by stripped rules/headings.
  out = out.replace(/[ \t]+$/gm, '')
  out = out.replace(/\n{3,}/g, '\n\n')

  return out.trim()
}
