import { marked } from 'marked'

/**
 * Client-side article → .docx export (ENG-31, R5/R6, KTD2).
 *
 * The article markdown is lexed with `marked` (GFM) and mapped to native Word structure —
 * headings, paragraphs, bold/italic/strike/code runs, ordered/bullet lists, hyperlinks, and GFM
 * tables — in default Word styling. Publishers restyle to their house style; the export exists
 * to get structured text out, not to look branded.
 *
 * The `docx` package is heavy, so it is dynamic-imported inside `buildArticleDocx` (mirroring
 * `downloadAsZip`'s jszip import) and never lands in the initial bundle. No API route: building
 * in the browser sidesteps the 4.5MB Vercel body cap.
 */

/** The `docx` module, injected so the model builder is testable without import gymnastics. */
type DocxModule = typeof import('docx')
type DocxParagraph = InstanceType<DocxModule['Paragraph']>
type DocxTable = InstanceType<DocxModule['Table']>
type DocxRun = InstanceType<DocxModule['TextRun'] | DocxModule['ExternalHyperlink']>

export const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

const DOCX_EXTENSION = '.docx'
const MAX_DOCX_FILENAME_CHARS = 240

/** `My Article: Q3!` → `my-article-q3.docx`; untitled/empty → `article.docx`. */
export function articleDocxFilename(title?: string): string {
  const slug = normaliseTitle(title)
    .slice(0, MAX_DOCX_FILENAME_CHARS - DOCX_EXTENSION.length)
    .replace(/-+$/g, '') || 'article'
  return `${slug}${DOCX_EXTENSION}`
}

function normaliseTitle(title?: string): string {
  return (title ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

interface RunFlags {
  bold?: boolean
  italics?: boolean
  strike?: boolean
  /** Inside a hyperlink — pick up Word's built-in Hyperlink character style (blue + underline). */
  hyperlink?: boolean
}

interface InlineToken {
  type: string
  text?: string
  href?: string
  tokens?: InlineToken[]
}

/** marked inline tokens → docx runs, carrying nested emphasis flags down the recursion. */
function inlineRuns(docx: DocxModule, tokens: InlineToken[] | undefined, flags: RunFlags = {}): DocxRun[] {
  const { TextRun, ExternalHyperlink } = docx
  const textRun = (text: string, extra: RunFlags & { font?: string } = flags) =>
    new TextRun({
      text,
      bold: extra.bold,
      italics: extra.italics,
      strike: extra.strike,
      font: extra.font,
      style: extra.hyperlink ? 'Hyperlink' : undefined,
    })

  const runs: DocxRun[] = []
  for (const t of tokens ?? []) {
    switch (t.type) {
      case 'strong':
        runs.push(...inlineRuns(docx, t.tokens, { ...flags, bold: true }))
        break
      case 'em':
        runs.push(...inlineRuns(docx, t.tokens, { ...flags, italics: true }))
        break
      case 'del':
        runs.push(...inlineRuns(docx, t.tokens, { ...flags, strike: true }))
        break
      case 'codespan':
        runs.push(textRun(t.text ?? '', { ...flags, font: 'Consolas' }))
        break
      case 'link': {
        // A hyperlink's children must be plain TextRuns: docx silently drops an ExternalHyperlink
        // nested inside another ExternalHyperlink's children, so a link-inside-link (marked emits a
        // nested `link` token) would lose the inner link's text entirely. Flatten any nested link
        // to hyperlink-styled text runs instead of recursing into inlineRuns (which would build a
        // nested ExternalHyperlink). Word can't render a link-within-a-link anyway; keeping the text
        // visible under the outer link is the faithful degradation.
        const inner = t.tokens?.length
          ? flattenToTextRuns(docx, t.tokens, { ...flags, hyperlink: true })
          : [textRun(t.text ?? t.href ?? '', { ...flags, hyperlink: true })]
        runs.push(new ExternalHyperlink({ link: t.href ?? '', children: inner }))
        break
      }
      case 'br':
        runs.push(new TextRun({ break: 1 }))
        break
      case 'image':
        // No fetch/embed in v1 — keep the alt text visible so nothing silently vanishes.
        runs.push(textRun(`[Image: ${t.text || t.href || 'untitled'}]`, { italics: true }))
        break
      case 'escape':
        runs.push(textRun(t.text ?? ''))
        break
      case 'text':
      default:
        if (t.tokens?.length) runs.push(...inlineRuns(docx, t.tokens, flags))
        else runs.push(textRun(t.text ?? ''))
        break
    }
  }
  return runs
}

/**
 * Flatten inline tokens to plain TextRuns only — used for a hyperlink's children, where a nested
 * ExternalHyperlink would be silently dropped by docx. A nested `link` is rendered as its text (or
 * href) carrying the hyperlink style, so no content vanishes even for a link-inside-link.
 */
function flattenToTextRuns(
  docx: DocxModule,
  tokens: InlineToken[] | undefined,
  flags: RunFlags = {},
): InstanceType<DocxModule['TextRun']>[] {
  const { TextRun } = docx
  const runs: InstanceType<DocxModule['TextRun']>[] = []
  for (const t of tokens ?? []) {
    switch (t.type) {
      case 'strong':
        runs.push(...flattenToTextRuns(docx, t.tokens, { ...flags, bold: true }))
        break
      case 'em':
        runs.push(...flattenToTextRuns(docx, t.tokens, { ...flags, italics: true }))
        break
      case 'del':
        runs.push(...flattenToTextRuns(docx, t.tokens, { ...flags, strike: true }))
        break
      case 'codespan':
        runs.push(new TextRun({ text: t.text ?? '', font: 'Consolas', style: flags.hyperlink ? 'Hyperlink' : undefined, bold: flags.bold, italics: flags.italics, strike: flags.strike }))
        break
      case 'link':
        // Nested link: keep its (possibly nested) text under the outer hyperlink style.
        if (t.tokens?.length) runs.push(...flattenToTextRuns(docx, t.tokens, flags))
        else runs.push(new TextRun({ text: t.text ?? t.href ?? '', style: flags.hyperlink ? 'Hyperlink' : undefined }))
        break
      default:
        if (t.tokens?.length) runs.push(...flattenToTextRuns(docx, t.tokens, flags))
        else runs.push(new TextRun({ text: t.text ?? '', style: flags.hyperlink ? 'Hyperlink' : undefined, bold: flags.bold, italics: flags.italics, strike: flags.strike }))
        break
    }
  }
  return runs
}

type BlockToken = {
  type: string
  depth?: number
  tokens?: BlockToken[] | InlineToken[]
  text?: string
  ordered?: boolean
  items?: BlockToken[]
  header?: { text: string; tokens?: InlineToken[] }[]
  rows?: { text: string; tokens?: InlineToken[] }[][]
  task?: boolean
  checked?: boolean
}

const ORDERED_NUMBERING_REFERENCE = 'article-ordered'

interface BlockContext {
  listLevel?: number
  /** Left indent in twips — applied to blockquote content. */
  indent?: number
}

function blockChildren(docx: DocxModule, tokens: BlockToken[], ctx: BlockContext = {}): (DocxParagraph | DocxTable)[] {
  const { Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType } = docx
  const indent = ctx.indent ? { left: ctx.indent } : undefined
  const out: (DocxParagraph | DocxTable)[] = []

  for (const token of tokens) {
    switch (token.type) {
      case 'heading': {
        const levels = [
          HeadingLevel.HEADING_1,
          HeadingLevel.HEADING_2,
          HeadingLevel.HEADING_3,
          HeadingLevel.HEADING_4,
          HeadingLevel.HEADING_5,
          HeadingLevel.HEADING_6,
        ]
        out.push(
          new Paragraph({
            heading: levels[Math.min(Math.max((token.depth ?? 1) - 1, 0), 5)],
            children: inlineRuns(docx, token.tokens as InlineToken[]),
            indent,
          }),
        )
        break
      }
      case 'paragraph':
      case 'text':
        // `text` is the bare-text block inside list items and blockquotes.
        out.push(
          new Paragraph({
            children: inlineRuns(
              docx,
              (token.tokens as InlineToken[] | undefined) ?? [{ type: 'text', text: token.text }],
            ),
            indent,
          }),
        )
        break
      case 'list': {
        const level = Math.min(ctx.listLevel ?? 0, 8)
        for (const item of token.items ?? []) {
          const itemBlocks = (item.tokens ?? []) as BlockToken[]
          // marked nests a list item's content as block tokens: the item's own text/paragraph
          // line(s) plus optional nested lists. A LOOSE item (blank line between children) carries
          // more than one text/paragraph block — take the first as the marked line and emit every
          // remaining one as an indented continuation paragraph, so nothing is dropped.
          const textBlocks = itemBlocks.filter((b) => b.type === 'text' || b.type === 'paragraph')
          const [firstBlock, ...restBlocks] = textBlocks
          const prefix = item.task ? (item.checked ? '☑ ' : '☐ ') : ''
          out.push(
            new Paragraph({
              children: [
                ...(prefix ? [new TextRun({ text: prefix })] : []),
                ...inlineRuns(
                  docx,
                  (firstBlock?.tokens as InlineToken[] | undefined) ?? [
                    { type: 'text', text: firstBlock?.text ?? '' },
                  ],
                ),
              ],
              indent,
              ...(token.ordered
                ? { numbering: { reference: ORDERED_NUMBERING_REFERENCE, level } }
                : { bullet: { level } }),
            }),
          )
          // Continuation paragraphs of a loose item: indent under the marker, no marker of their own.
          for (const cont of restBlocks) {
            out.push(
              new Paragraph({
                children: inlineRuns(
                  docx,
                  (cont.tokens as InlineToken[] | undefined) ?? [{ type: 'text', text: cont.text ?? '' }],
                ),
                indent: { left: (ctx.indent ?? 0) + 720 * (level + 1) },
              }),
            )
          }
          for (const nested of itemBlocks.filter((b) => b.type === 'list')) {
            out.push(...blockChildren(docx, [nested], { ...ctx, listLevel: (ctx.listLevel ?? 0) + 1 }))
          }
        }
        break
      }
      case 'table': {
        const cellParagraphs = (cell: { text: string; tokens?: InlineToken[] }, bold = false) => [
          new Paragraph({
            children: inlineRuns(docx, cell.tokens ?? [{ type: 'text', text: cell.text }], bold ? { bold: true } : {}),
          }),
        ]
        out.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                tableHeader: true,
                children: (token.header ?? []).map(
                  (cell) => new TableCell({ children: cellParagraphs(cell, true) }),
                ),
              }),
              ...(token.rows ?? []).map(
                (row) =>
                  new TableRow({
                    children: row.map((cell) => new TableCell({ children: cellParagraphs(cell) })),
                  }),
              ),
            ],
          }),
        )
        break
      }
      case 'blockquote':
        out.push(...blockChildren(docx, (token.tokens ?? []) as BlockToken[], { ...ctx, indent: (ctx.indent ?? 0) + 360 }))
        break
      case 'code':
        for (const line of (token.text ?? '').split('\n')) {
          out.push(new Paragraph({ children: [new TextRun({ text: line, font: 'Consolas' })], indent }))
        }
        break
      case 'hr':
        out.push(
          new Paragraph({
            border: { bottom: { color: 'auto', space: 1, style: 'single', size: 6 } },
            children: [],
          }),
        )
        break
      case 'space':
      case 'html':
      case 'def':
        // Whitespace-only tokens carry no content; raw HTML has no Word mapping (dropped, like
        // react-markdown's default — article bodies are AI markdown, not HTML).
        break
      default:
        if (typeof token.text === 'string' && token.text.trim()) {
          out.push(new Paragraph({ children: [new TextRun({ text: token.text })], indent }))
        }
        break
    }
  }
  return out
}

/**
 * Build the Word document children for a markdown body. Exported for tests: asserting on the
 * packed document.xml proves the model is real Word structure (heading styles, numPr, w:tbl).
 */
export function buildArticleDocumentChildren(
  markdown: string,
  docx: DocxModule,
  title?: string,
): (DocxParagraph | DocxTable)[] {
  const tokens = marked.lexer(markdown, { gfm: true }) as BlockToken[]
  const children = blockChildren(docx, tokens)
  const cleanTitle = title?.trim()
  if (cleanTitle) {
    children.unshift(
      new docx.Paragraph({
        heading: docx.HeadingLevel.HEADING_1,
        children: [new docx.TextRun({ text: cleanTitle })],
      }),
    )
  }
  // Word opens an empty-bodied document fine, but the docx model wants at least one child.
  return children.length > 0 ? children : [new docx.Paragraph({})]
}

/** Build a .docx Blob for an article markdown body in the browser. */
export async function buildArticleDocx(markdown: string, title?: string): Promise<Blob> {
  const docx = await import('docx')
  const children = buildArticleDocumentChildren(markdown, docx, title)
  const doc = new docx.Document({
    numbering: {
      config: [
        {
          reference: ORDERED_NUMBERING_REFERENCE,
          levels: Array.from({ length: 9 }, (_, level) => ({
            level,
            format: docx.LevelFormat.DECIMAL,
            text: `%${level + 1}.`,
            alignment: docx.AlignmentType.START,
            style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
          })),
        },
      ],
    },
    sections: [{ children }],
  })
  return docx.Packer.toBlob(doc)
}
