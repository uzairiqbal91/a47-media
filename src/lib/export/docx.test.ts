import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { articleDocxFilename, buildArticleDocumentChildren } from './docx'

/**
 * U3 (ENG-31, R5/R6): markdown → native Word structure. The strongest assertion is on the
 * packed artifact itself: unzip the .docx and check word/document.xml for heading styles,
 * numbering references, bold runs, hyperlinks, and a table — that's what Word actually renders.
 */

async function packAndUnzip(markdown: string, title?: string) {
  const docx = await import('docx')
  const children = buildArticleDocumentChildren(markdown, docx, title)
  const doc = new docx.Document({
    numbering: {
      config: [
        {
          reference: 'article-ordered',
          levels: [{ level: 0, format: docx.LevelFormat.DECIMAL, text: '%1.', alignment: docx.AlignmentType.START }],
        },
      ],
    },
    sections: [{ children }],
  })
  const buf = await docx.Packer.toBuffer(doc)
  const zip = await JSZip.loadAsync(buf)
  const documentXml = await zip.file('word/document.xml')!.async('string')
  const numberingXml = (await zip.file('word/numbering.xml')?.async('string')) ?? ''
  const relsXml = (await zip.file('word/_rels/document.xml.rels')?.async('string')) ?? ''
  return { documentXml, numberingXml, relsXml }
}

const FIXTURE = `## Quarterly recap

Markets moved **sharply** higher; see the [Fed minutes](https://fed.example.com/minutes).

- First bullet
- Second bullet

1. Step one
2. Step two

| Region | Change |
| ------ | ------ |
| US | +1.2% |`

describe('buildArticleDocumentChildren (U3)', () => {
  it('AE5: produces heading, bullet + numbered list items, a bold run, a hyperlink, and a table', async () => {
    const { documentXml, numberingXml, relsXml } = await packAndUnzip(FIXTURE)

    // H2 as a native Word heading style.
    expect(documentXml).toContain('w:val="Heading2"')
    // Bold run.
    expect(documentXml).toMatch(/<w:b\/>/)
    // Hyperlink, with the URL in the document relationships.
    expect(documentXml).toContain('<w:hyperlink')
    expect(relsXml).toContain('https://fed.example.com/minutes')
    // GFM table as a native Word table.
    expect(documentXml).toContain('<w:tbl>')
    // Both list kinds are numbered constructs; formats prove bullet AND decimal.
    expect(documentXml).toContain('<w:numPr>')
    expect(numberingXml).toContain('w:val="bullet"')
    expect(numberingXml).toContain('w:val="decimal"')
    // Content survives.
    expect(documentXml).toContain('Quarterly recap')
    expect(documentXml).toContain('Step two')
    expect(documentXml).toContain('+1.2%')
  })

  it('an empty/whitespace body produces a valid (empty-bodied) docx without throwing', async () => {
    const { documentXml } = await packAndUnzip('   \n  ')
    expect(documentXml).toContain('<w:document')
  })

  it('puts a native H1 title before the Word body', async () => {
    const { documentXml } = await packAndUnzip('## First body heading\n\nBody.', 'My Article')

    expect(documentXml).toContain('My Article')
    expect(documentXml.indexOf('My Article')).toBeLessThan(documentXml.indexOf('First body heading'))
    expect(documentXml).toContain('Heading1')
  })

  it('preserves the text of a link nested inside another link (no silent content loss)', async () => {
    // docx drops an ExternalHyperlink nested in another hyperlink's children — the inner link's
    // text must survive by being flattened to a hyperlink-styled run under the outer link.
    const md = 'Read the [full report (see [methodology](https://example.com/method)) here](https://example.com/report) for details.'
    const { documentXml, relsXml } = await packAndUnzip(md)
    expect(documentXml).toContain('methodology')
    expect(documentXml).toContain('full report')
    // The outer link's href is registered as a real hyperlink relationship.
    expect(relsXml).toContain('https://example.com/report')
  })

  it('keeps every paragraph of a loose list item (2nd+ paragraphs are not dropped)', async () => {
    const md = [
      '- First item first paragraph.',
      '',
      '  First item SECOND paragraph.',
      '',
      '- Second item.',
    ].join('\n')
    const { documentXml } = await packAndUnzip(md)
    expect(documentXml).toContain('First item first paragraph.')
    expect(documentXml).toContain('First item SECOND paragraph.')
    expect(documentXml).toContain('Second item.')
  })
})

describe('articleDocxFilename', () => {
  it('derives a sanitized slug from the title', () => {
    expect(articleDocxFilename('Q3 Report: Markets!')).toBe('q3-report-markets.docx')
  })

  it('falls back to article.docx when untitled or unsalvageable', () => {
    expect(articleDocxFilename()).toBe('article.docx')
    expect(articleDocxFilename('   ')).toBe('article.docx')
    expect(articleDocxFilename('!!!')).toBe('article.docx')
  })

  it('keeps the complete filename, including .docx, within 240 characters', () => {
    expect(articleDocxFilename('a'.repeat(100))).toHaveLength(105)
    expect(articleDocxFilename('a'.repeat(300))).toHaveLength(240)
    expect(articleDocxFilename('a'.repeat(235))).toBe(`${'a'.repeat(235)}.docx`)
  })

  it('does not leave a trailing hyphen when a long normalized title is cut', () => {
    expect(articleDocxFilename('long title '.repeat(40))).not.toMatch(/-\.docx$/)
  })
})
