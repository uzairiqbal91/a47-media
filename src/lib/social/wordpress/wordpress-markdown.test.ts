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
