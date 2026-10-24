import { describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { createTextArticleExtensions, serializeTextArticleMarkdown } from './text-article-editor'
import { formatSourceFootnote, normalizeSources } from '@/lib/content/sources'
import type { Source } from '@/lib/content/sources'

/**
 * The U5 round-trip spike, made permanent: the editor must round-trip a realistic article body —
 * headings, emphasis, links, bullet/ordered lists, a GFM table, and the trailing `Sources:`
 * citation block — without silent loss (R9, AE1, AE3). The citation guard (U4) backstops this,
 * but the editor must not rely on it for ordinary edits.
 *
 * Equivalence, not string equality: incidental re-serialization (emphasis delimiters, list
 * markers, autolink form) is allowed per AE3; content loss is not.
 */

const SOURCES: Source[] = [
  {
    url: 'https://www.reuters.com/markets/us/fed-minutes-2026-07-21/',
    source_name: 'Reuters',
  },
  {
    url: 'https://www.bloomberg.com/news/articles/2026-07-21/fed',
    source_name: 'Bloomberg',
  },
]

const ARTICLE = `## Markets rally on rate hopes

Stocks climbed **sharply** on Tuesday as investors parsed the [Fed minutes](https://fed.example.com/minutes) and *repriced* the path.

- First point stays
- Second point stays

1. Step one
2. Step two

| Region | Change | Note |
| ------ | ------ | ---- |
| US | +1.2% | Led by tech |
| EU | -0.4% | Energy drag |

> A quotable analyst line.

Closing words with \`inline code\`.`

const ARTICLE_WITH_SOURCES = ARTICLE + formatSourceFootnote(SOURCES)

function roundTrip(markdown: string): string {
  const editor = new Editor({
    extensions: createTextArticleExtensions(),
    content: markdown,
    contentType: 'markdown',
  })
  try {
    return serializeTextArticleMarkdown(editor)
  } finally {
    editor.destroy()
  }
}

/** URLs appearing anywhere in a body — the same extraction the citation guard relies on. */
function urlSet(markdown: string): Set<string> {
  const urls = new Set<string>()
  const re = /https?:\/\/[^\s)\]]+/g
  let m: RegExpExecArray | null
  while ((m = re.exec(markdown))) urls.add(m[0].replace(/[.,;]+$/, ''))
  return urls
}

describe('text-article editor markdown round-trip (U5 spike)', () => {
  it('parses the fixture into the expected node types', () => {
    const editor = new Editor({
      extensions: createTextArticleExtensions(),
      content: ARTICLE_WITH_SOURCES,
      contentType: 'markdown',
    })
    const json = editor.getJSON()
    const types = new Set<string>()
    const walk = (n: { type?: string; content?: unknown[] }) => {
      if (n.type) types.add(n.type)
      ;(n.content as { type?: string; content?: unknown[] }[] | undefined)?.forEach(walk)
    }
    walk(json)
    editor.destroy()

    expect(types.has('heading')).toBe(true)
    expect(types.has('bulletList')).toBe(true)
    expect(types.has('orderedList')).toBe(true)
    expect(types.has('table')).toBe(true)
    expect(types.has('tableRow')).toBe(true)
    expect(types.has('tableHeader')).toBe(true)
    expect(types.has('blockquote')).toBe(true)
    expect(types.has('horizontalRule')).toBe(true)
  })

  it('round-trips headings, emphasis, links, lists, and the GFM table without content loss', () => {
    const out = roundTrip(ARTICLE)

    // Structure survives as markdown.
    expect(out).toMatch(/^#{1,6} Markets rally on rate hopes/m)
    expect(out).toContain('**sharply**')
    expect(out).toContain('(https://fed.example.com/minutes)')
    expect(out).toMatch(/First point stays/)
    expect(out).toMatch(/1[.)]\s+Step one/)
    // GFM table survives as pipe rows.
    expect(out).toMatch(/\|\s*Region\s*\|\s*Change\s*\|\s*Note\s*\|/)
    expect(out).toMatch(/\|\s*US\s*\|\s*\+1\.2%\s*\|\s*Led by tech\s*\|/)
    expect(out).toContain('A quotable analyst line.')
    expect(out).toContain('`inline code`')
  })

  it('reaches a stable fixpoint: serializing the serialized output is a no-op', () => {
    const once = roundTrip(ARTICLE_WITH_SOURCES)
    const twice = roundTrip(once)
    expect(twice).toBe(once)
  })

  it('preserves the trailing Sources: block and its full normalized URL set (R9, AE1)', () => {
    const out = roundTrip(ARTICLE_WITH_SOURCES)

    expect(out).toContain('Sources:')
    const expected = new Set(normalizeSources(SOURCES).map((s) => s.url))
    const got = urlSet(out)
    for (const url of expected) expect(got.has(url)).toBe(true)
    // …and the rest of the URLs in the body (the inline Fed link) survive too.
    expect(got.has('https://fed.example.com/minutes')).toBe(true)
  })

  it('round-trips in-body images without dropping them (body-images)', () => {
    // The generation pipeline threads `![](url)` images through the article (one per ~200 words).
    // StarterKit has no image node, so without the Image extension these vanish on the first edit.
    const withImage = `## Section one

![](https://cdn.example.com/hero/body-1.png)

Body copy that follows the image and keeps flowing.`
    const out = roundTrip(withImage)
    expect(out).toContain('https://cdn.example.com/hero/body-1.png')
    expect(out).toMatch(/!\[[^\]]*\]\(https:\/\/cdn\.example\.com\/hero\/body-1\.png\)/)
  })

  it('ENG-588 — keeps a signed picture link byte for byte, so the save path can restore the stored link', () => {
    const signed = 'https://proj.supabase.co/storage/v1/object/sign/hero-images/run-1/body-0.png?token=eyJhbGciOiJIUzI1NiJ9.eyJ1cmwiOiJoZXJvLWltYWdlcy9ydW4tMSJ9.ab_c-D'
    const out = roundTrip(`## Section one\n\n![](${signed})\n\nBody copy that follows.`)
    expect(out).toContain(`](${signed})`)
  })

  it('survives an unrelated prose edit with table and sources intact (AE1 shape)', () => {
    const edited = ARTICLE_WITH_SOURCES.replace('Stocks climbed', 'Stocks soared')
    const out = roundTrip(edited)

    expect(out).toContain('Stocks soared')
    expect(out).toMatch(/\|\s*US\s*\|/)
    expect(out).toContain('Sources:')
    for (const s of normalizeSources(SOURCES)) expect(out).toContain(s.url)
  })
})
