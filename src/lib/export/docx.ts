import { marked } from 'marked'

import { storedPictureFetchUrl } from '@/lib/storage/mc-image-object'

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
 *
 * ─── Pictures ───
 *
 * A story carries its images in TWO places and the export must read both, because only one of them
 * is in the markdown: the in-body illustrations are `![](url)` tokens the body-image pass wrote,
 * while the HERO lives in its own `content_outputs.hero_image` column and never appears in the
 * text at all. Passing only the body to this module is what made the hero silently absent from
 * every download — it was never handed in, so no amount of markdown handling could have found it.
 *
 * Bytes are fetched and EMBEDDED (`ImageRun`), not linked: a .docx that references a URL shows
 * a broken frame the moment it leaves the network the URLs resolve on, which is the whole point of
 * downloading one. Fetching happens up front in {@link loadArticleImages} because `ImageRun` needs
 * the bytes synchronously while the document model is built.
 *
 * Every failure degrades instead of throwing — an unreachable, oversized or Word-unsupported image
 * falls back to its alt text as an italic `[Image: …]` line, so the document still describes what
 * was there.
 */

/** The `docx` module, injected so the model builder is testable without import gymnastics. */
type DocxModule = typeof import('docx')
type DocxParagraph = InstanceType<DocxModule['Paragraph']>
type DocxTable = InstanceType<DocxModule['Table']>
type DocxRun = InstanceType<
  DocxModule['TextRun'] | DocxModule['ExternalHyperlink'] | DocxModule['ImageRun']
>

/** Word reads these four; anything else (webp, avif, svg) has no `ImageRun` type and is skipped. */
const DOCX_IMAGE_TYPES = ['png', 'jpg', 'gif', 'bmp'] as const
type DocxImageType = (typeof DOCX_IMAGE_TYPES)[number]

/** An image whose bytes are in hand, ready to become an `ImageRun`. */
export interface LoadedArticleImage {
  type: DocxImageType
  data: ArrayBuffer
  /** Display size in pixels — already scaled to the page, not the image's intrinsic size. */
  width: number
  height: number
}

/** Fetched images keyed by the URL they came from. A URL absent from the map failed to load. */
export type ArticleImageMap = ReadonlyMap<string, LoadedArticleImage>

/**
 * Widest picture Word will be asked to place, in pixels at 96dpi.
 *
 * Letter and A4 both leave ~6.3in of text column under 1in margins; 600px ≈ 6.25in. A wider value
 * does not overflow (Word scales to the column) but it does inflate the stored size for no gain.
 */
const MAX_IMAGE_WIDTH_PX = 600

/** Refuse a download that would balloon: 12MB of image bytes is already an unusual article. */
const MAX_TOTAL_IMAGE_BYTES = 12 * 1024 * 1024

/** Longest wait for an image's intrinsic size before falling back to the default box. */
const MEASURE_TIMEOUT_MS = 5_000

/**
 * Sniff the format from the BYTES, never the `Content-Type` header.
 *
 * Supabase storage serves whatever mime was recorded at upload, and the pipeline has written
 * `image/png` onto rows whose bytes are JPEG. Word rejects a mislabelled part outright, so the
 * only trustworthy source is the magic number.
 */
export function sniffImageType(bytes: Uint8Array): DocxImageType | null {
  if (bytes.length < 4) return null
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'gif'
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return 'bmp'
  return null
}

/** Intrinsic size scaled into the text column, aspect ratio preserved. */
export function scaleToColumn(
  width: number,
  height: number,
  maxWidth = MAX_IMAGE_WIDTH_PX,
): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: maxWidth, height: Math.round(maxWidth * 0.5625) }
  if (width <= maxWidth) return { width: Math.round(width), height: Math.round(height) }
  return { width: maxWidth, height: Math.max(1, Math.round((height / width) * maxWidth)) }
}

async function measure(blob: Blob): Promise<{ width: number; height: number }> {
  // `createImageBitmap` is the only measurement path that does not need a DOM node; the object-URL
  // + `Image` fallback exists for browsers (and jsdom) without it.
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob)
      const size = { width: bitmap.width, height: bitmap.height }
      bitmap.close?.()
      return size
    } catch {
      /* fall through to the Image path */
    }
  }
  if (typeof Image !== 'function' || typeof URL?.createObjectURL !== 'function') {
    return { width: 0, height: 0 }
  }
  const url = URL.createObjectURL(blob)
  try {
    return await new Promise<{ width: number; height: number }>((resolve) => {
      // BOUNDED. `Image` fires neither `onload` nor `onerror` in environments that do not decode
      // (jsdom is one, and a browser can stall on a wedged blob too) — an unbounded wait there does
      // not fail the download, it HANGS it, with the button stuck on "Preparing…" forever. Timing
      // out costs only the intrinsic size, which `scaleToColumn` already has a fallback for.
      const timer = setTimeout(() => resolve({ width: 0, height: 0 }), MEASURE_TIMEOUT_MS)
      const done = (size: { width: number; height: number }) => {
        clearTimeout(timer)
        resolve(size)
      }
      const img = new Image()
      img.onload = () => done({ width: img.naturalWidth, height: img.naturalHeight })
      img.onerror = () => done({ width: 0, height: 0 })
      img.src = url
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Fetch and measure every image the document wants, in parallel.
 *
 * NEVER throws and never rejects a single bad URL onto the whole export: a URL that 404s, blocks
 * CORS, or carries a format Word cannot hold is simply missing from the returned map, and the
 * builder falls back to its alt text. Total bytes are capped so one enormous asset cannot produce
 * a download the browser refuses to hand over.
 */
export async function loadArticleImages(
  urls: readonly string[],
  fetchImpl: typeof fetch = fetch,
): Promise<ArticleImageMap> {
  const unique = Array.from(new Set(urls.filter((u) => /^https?:\/\//i.test(u))))
  const loaded = new Map<string, LoadedArticleImage>()
  let totalBytes = 0

  const results = await Promise.all(
    unique.map(async (url) => {
      try {
        // ENG-588 step 2 — a stored A47 / hero-images picture goes through the server, which checks
        // the viewer may see its piece and redirects to a short-lived signed link (those buckets are
        // going private; `fetch` follows the redirect).
        const res = await fetchImpl(storedPictureFetchUrl(url))
        if (!res.ok) return null
        const buffer = await res.arrayBuffer()
        const type = sniffImageType(new Uint8Array(buffer.slice(0, 8)))
        if (!type) return null
        const size = await measure(new Blob([buffer], { type: `image/${type}` }))
        return { url, type, data: buffer, ...scaleToColumn(size.width, size.height) }
      } catch {
        return null
      }
    }),
  )

  for (const result of results) {
    if (!result) continue
    if (totalBytes + result.data.byteLength > MAX_TOTAL_IMAGE_BYTES) continue
    totalBytes += result.data.byteLength
    const { url, ...image } = result
    loaded.set(url, image)
  }
  return loaded
}

/**
 * Every `![alt](src)` URL in the body, in document order — what {@link loadArticleImages} needs.
 *
 * The walk must mirror every container `blockChildren` renders, or an image the document WILL show
 * gets no bytes fetched and silently degrades to its placeholder. `marked` hangs a table's cells off
 * `header`/`rows` rather than `tokens`, which is exactly the branch a `tokens`-only walk misses.
 */
export function articleImageUrls(markdown: string): string[] {
  const urls: string[] = []
  type Node = { type?: string; href?: string; tokens?: unknown; items?: unknown; header?: unknown; rows?: unknown }
  const walk = (tokens: readonly Node[] | undefined) => {
    for (const token of tokens ?? []) {
      if (token?.type === 'image' && typeof token.href === 'string') urls.push(token.href)
      if (Array.isArray(token?.tokens)) walk(token.tokens as Node[])
      if (Array.isArray(token?.items)) walk(token.items as Node[])
      if (Array.isArray(token?.header)) walk(token.header as Node[])
      for (const row of Array.isArray(token?.rows) ? (token.rows as Node[][]) : []) {
        if (Array.isArray(row)) walk(row)
      }
    }
  }
  walk(marked.lexer(markdown, { gfm: true }) as never)
  return urls
}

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

const NO_IMAGES: ArticleImageMap = new Map()

/**
 * An embedded picture, or the honest text stand-in when its bytes are not in hand.
 *
 * The stand-in prefers ALT TEXT and falls back to a bare `[Image]`. It must never print the href:
 * the body-image pass writes `![](url)` with empty alt, so href-as-label put a 120-character
 * Supabase URL in the middle of a client's Word document.
 */
function imageRun(docx: DocxModule, token: InlineToken, images: ArticleImageMap): DocxRun {
  const loaded = token.href ? images.get(token.href) : undefined
  const alt = token.text?.trim()
  if (!loaded) {
    return new docx.TextRun({ text: alt ? `[Image: ${alt}]` : '[Image]', italics: true })
  }
  return new docx.ImageRun({
    type: loaded.type,
    data: loaded.data,
    transformation: { width: loaded.width, height: loaded.height },
    ...(alt ? { altText: { name: alt, title: alt, description: alt } } : {}),
  })
}

/** marked inline tokens → docx runs, carrying nested emphasis flags down the recursion. */
function inlineRuns(
  docx: DocxModule,
  tokens: InlineToken[] | undefined,
  flags: RunFlags = {},
  images: ArticleImageMap = NO_IMAGES,
): DocxRun[] {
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
        runs.push(...inlineRuns(docx, t.tokens, { ...flags, bold: true }, images))
        break
      case 'em':
        runs.push(...inlineRuns(docx, t.tokens, { ...flags, italics: true }, images))
        break
      case 'del':
        runs.push(...inlineRuns(docx, t.tokens, { ...flags, strike: true }, images))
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
        runs.push(imageRun(docx, t, images))
        break
      case 'escape':
        runs.push(textRun(t.text ?? ''))
        break
      case 'text':
      default:
        if (t.tokens?.length) runs.push(...inlineRuns(docx, t.tokens, flags, images))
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
  /** Fetched picture bytes; absent means every image degrades to its alt-text stand-in. */
  images?: ArticleImageMap
}

function blockChildren(docx: DocxModule, tokens: BlockToken[], ctx: BlockContext = {}): (DocxParagraph | DocxTable)[] {
  const { Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType } = docx
  const indent = ctx.indent ? { left: ctx.indent } : undefined
  const images = ctx.images ?? NO_IMAGES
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
            children: inlineRuns(docx, token.tokens as InlineToken[], {}, images),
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
              {},
              images,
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
                  {},
                  images,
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
                  {},
                  images,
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
            children: inlineRuns(docx, cell.tokens ?? [{ type: 'text', text: cell.text }], bold ? { bold: true } : {}, images),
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
  options: { images?: ArticleImageMap; heroImageUrl?: string } = {},
): (DocxParagraph | DocxTable)[] {
  const images = options.images ?? NO_IMAGES
  const tokens = marked.lexer(markdown, { gfm: true }) as BlockToken[]
  const children = blockChildren(docx, tokens, { images })
  const cleanTitle = title?.trim()

  // Hero UNDER the title, matching the on-screen order (`ContentDetailPanel` renders the hero
  // above the body, below the heading). Unshifted after the title so the two stay in that order.
  const hero = options.heroImageUrl ? images.get(options.heroImageUrl) : undefined
  if (hero) {
    children.unshift(
      new docx.Paragraph({
        children: [
          new docx.ImageRun({
            type: hero.type,
            data: hero.data,
            transformation: { width: hero.width, height: hero.height },
            ...(cleanTitle
              ? { altText: { name: cleanTitle, title: cleanTitle, description: cleanTitle } }
              : {}),
          }),
        ],
      }),
    )
  }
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

/**
 * Build a .docx Blob for an article in the browser.
 *
 * `heroImageUrl` is REQUIRED to get the hero into the file — it is not in the markdown and cannot
 * be discovered from it. Callers that render a hero on screen must pass the same URL here, or the
 * download will not match what the operator is looking at.
 */
export async function buildArticleDocx(
  markdown: string,
  title?: string,
  options: { heroImageUrl?: string } = {},
): Promise<Blob> {
  const docx = await import('docx')
  const images = await loadArticleImages([
    ...(options.heroImageUrl ? [options.heroImageUrl] : []),
    ...articleImageUrls(markdown),
  ])
  const children = buildArticleDocumentChildren(markdown, docx, title, {
    images,
    heroImageUrl: options.heroImageUrl,
  })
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
