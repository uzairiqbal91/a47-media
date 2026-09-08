import { describe, it, expect } from 'vitest'
import { markdownToHtml } from './wordpress-client'

/**
 * The in-body image pipeline threads `![](url)` images through a text article (one per ~200 words).
 * When published to WordPress the markdown is converted by `markdownToHtml`, which previously had no
 * image rule — so a body image rendered as its literal URL text instead of a picture. These tests
 * lock in that a standalone image line becomes a real <figure><img>, and that images embedded in a
 * paragraph still become <img> (and never get mistaken for a link).
 */
describe('markdownToHtml image handling', () => {
  it('renders a standalone body image (empty alt) as a figure/img block, not literal text', () => {
    const html = markdownToHtml('Some intro paragraph.\n\n![](https://cdn.example.com/run/body-1.png)\n\nMore prose.')
    expect(html).toContain('<img src="https://cdn.example.com/run/body-1.png"')
    expect(html).toContain('<figure')
    // The raw markdown/URL must NOT survive as visible text.
    expect(html).not.toContain('![](')
    expect(html).not.toMatch(/<p>[^<]*https:\/\/cdn\.example\.com\/run\/body-1\.png/)
  })

  it('renders an image with alt text', () => {
    const html = markdownToHtml('![A skyline at dusk](https://cdn.example.com/x.jpg)')
    expect(html).toContain('src="https://cdn.example.com/x.jpg"')
    expect(html).toContain('alt="A skyline at dusk"')
  })

  it('handles an inline image inside a paragraph without turning it into a link', () => {
    const html = markdownToHtml('Look here ![shot](https://cdn.example.com/y.png) mid-sentence.')
    expect(html).toContain('<img src="https://cdn.example.com/y.png" alt="shot"')
    // The link rule must not have fired on the image (no stray anchor or leading "!").
    expect(html).not.toContain('<a href="https://cdn.example.com/y.png"')
    expect(html).not.toContain('!<a')
  })

  it('still renders ordinary links (regression: link rule intact)', () => {
    const html = markdownToHtml('Read the [Fed minutes](https://fed.example.com/m) today.')
    expect(html).toContain('<a href="https://fed.example.com/m"')
    expect(html).toContain('>Fed minutes</a>')
  })
})

/**
 * Citations. The stored markdown carries plain-text `⁽¹⁾` markers and a plain-text `Sources:` list,
 * and it has to STAY that way — the publish route dedupes the footnote by exact string and the claim
 * check hashes the body it judged. So the linking happens here, on the way to HTML: the published
 * post gets real anchors from claim to outlet, which is what a crawler reads as a citation.
 */
describe('markdownToHtml citations', () => {
  const FOOTNOTE = '\n\n---\nSources:\n1. Reuters — https://reuters.com/a\n2. Financial Times — https://ft.com/b'

  it('turns in-text markers into anchors pointing at the cited source', () => {
    const html = markdownToHtml(`Revenue rose.⁽¹⁾ Costs fell.⁽²⁾${FOOTNOTE}`)
    expect(html).toContain('<a href="https://reuters.com/a" target="_blank" rel="noopener noreferrer">⁽¹⁾</a>')
    expect(html).toContain('<a href="https://ft.com/b" target="_blank" rel="noopener noreferrer">⁽²⁾</a>')
  })

  it('renders the sources footnote as a real ordered list of links, not loose paragraphs', () => {
    const html = markdownToHtml(`Revenue rose.⁽¹⁾${FOOTNOTE}`)
    expect(html).toContain('<ol>')
    expect(html).toContain('<li><a href="https://reuters.com/a"')
    expect(html).toContain('<li><a href="https://ft.com/b"')
    // The URL used to sit in a <p> as unlinked text, and the rule above it rendered as "---".
    expect(html).not.toMatch(/<p>1\. Reuters/)
    expect(html).toContain('<hr />')
    expect(html).not.toContain('<p>---</p>')
  })

  it('leaves an ordinary numbered list numbered from where it starts', () => {
    const html = markdownToHtml('3. third\n4. fourth')
    expect(html).toContain('<ol start="3">')
    expect(html).toContain('<li>third</li>')
  })

  it('closes an ordered list before the paragraph that follows it', () => {
    const html = markdownToHtml('1. one\n\nAfter the list.')
    expect(html).toContain('</ol>')
    expect(html.indexOf('</ol>')).toBeLessThan(html.indexOf('<p>After the list.</p>'))
  })
})
