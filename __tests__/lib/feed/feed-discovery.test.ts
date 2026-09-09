import { describe, expect, it } from 'vitest'

import { discoverFeedUrl, discoverFeedUrls } from '@/lib/feed/feed-discovery'

/**
 * ENG-559 — reading a page's own claim about where its feed lives.
 *
 * The cases below are the real shapes met while probing candidates on 2026-09-07: WordPress sites
 * advertising a comments feed beside the posts feed, relative hrefs, `&amp;` in a query string, and
 * attribute orders that differ per publication.
 */
const PAGE = 'https://example.com/news/uae'

describe('discoverFeedUrl', () => {
  it('finds the feed a page advertises and makes it absolute', () => {
    const html = `<head><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head>`
    expect(discoverFeedUrl(html, PAGE)).toBe('https://example.com/feed.xml')
  })

  it('resolves a relative href against the PAGE, not the origin', () => {
    const html = `<link rel="alternate" type="application/rss+xml" href="rss">`
    expect(discoverFeedUrl(html, PAGE)).toBe('https://example.com/news/rss')
  })

  it('decodes &amp; — a query string fetched literally is a different URL', () => {
    const html =
      `<link rel="alternate" type="application/rss+xml" href="/rss?outputType=xml&amp;section=uae">`
    expect(discoverFeedUrl(html, PAGE)).toBe('https://example.com/rss?outputType=xml&section=uae')
  })

  it('reads attributes in any order and either quote style', () => {
    const html = `<link href='/a.xml' type='application/atom+xml' rel='alternate' />`
    expect(discoverFeedUrl(html, PAGE)).toBe('https://example.com/a.xml')
  })

  it('accepts a rel list that contains alternate among others', () => {
    const html = `<link rel="ALTERNATE home" type="application/rss+xml" href="/f.xml">`
    expect(discoverFeedUrl(html, PAGE)).toBe('https://example.com/f.xml')
  })

  it('demotes a WordPress comments feed — it is never what anyone wants', () => {
    // Every WordPress page advertises both, comments feed often first.
    const html = `
      <link rel="alternate" type="application/rss+xml" title="Comments Feed" href="/comments/feed/">
      <link rel="alternate" type="application/rss+xml" title="Posts Feed" href="/feed/">`
    expect(discoverFeedUrl(html, PAGE)).toBe('https://example.com/feed/')
  })

  it('still offers a comments feed when it is the only one', () => {
    const html = `<link rel="alternate" type="application/rss+xml" href="/comments/feed/">`
    expect(discoverFeedUrl(html, PAGE)).toBe('https://example.com/comments/feed/')
  })

  it('ignores an alternate that is not a feed type — hreflang uses the same rel', () => {
    const html = `
      <link rel="alternate" hreflang="ar" href="https://example.com/ar/">
      <link rel="alternate" type="application/rss+xml" href="/feed/">`
    expect(discoverFeedUrl(html, PAGE)).toBe('https://example.com/feed/')
  })

  it('ignores an <a> link — only the head’s machine-readable claim counts', () => {
    const html = `<a rel="alternate" type="application/rss+xml" href="/not-really">RSS</a>`
    expect(discoverFeedUrl(html, PAGE)).toBeNull()
  })

  it('refuses a non-http scheme rather than handing it to fetch', () => {
    const html = `<link rel="alternate" type="application/rss+xml" href="javascript:alert(1)">`
    expect(discoverFeedUrl(html, PAGE)).toBeNull()
  })

  it('skips a malformed href instead of guessing', () => {
    const html = `<link rel="alternate" type="application/rss+xml" href="http://[bad">`
    expect(discoverFeedUrl(html, PAGE)).toBeNull()
  })

  it('IGNORES data-href — an attacker-chosen mirror must not win over the real href', () => {
    // Review finding: `attr()` had no left boundary, so `href` matched `data-href` and `exec`
    // returned the FIRST occurrence. The real feed was never read.
    const html =
      `<link data-href="https://attacker.example/x" rel="alternate" ` +
      `type="application/rss+xml" href="/real-feed">`
    expect(discoverFeedUrl(html, PAGE)).toBe('https://example.com/real-feed')
  })

  it('ignores xlink:href for the same reason', () => {
    const html = `<link xlink:href="https://other.example/x" rel="alternate" type="application/rss+xml" href="/f">`
    expect(discoverFeedUrl(html, PAGE)).toBe('https://example.com/f')
  })

  it('skips a COMMENTED-OUT legacy feed link', () => {
    // Common in migrated WordPress themes, and it won because the scan took the first match.
    const html = `
      <!-- <link rel="alternate" type="application/rss+xml" href="/old-feed.xml"> -->
      <link rel="alternate" type="application/rss+xml" href="/live-feed.xml">`
    expect(discoverFeedUrl(html, PAGE)).toBe('https://example.com/live-feed.xml')
  })

  it('does not read a link tag out of a <script> body', () => {
    const html = `
      <script>var s = '<link rel="alternate" type="application/rss+xml" href="/from-script">'</script>
      <link rel="alternate" type="application/rss+xml" href="/real">`
    expect(discoverFeedUrl(html, PAGE)).toBe('https://example.com/real')
  })

  it('decodes an entity ONCE — a doubly-decoded href is a different URL', () => {
    // `&amp;#38;` is a literal `&#38;` the page meant to show. Sequential passes decoded their own
    // output and turned it into `&`.
    const html = `<link rel="alternate" type="application/rss+xml" href="/rss?q=&amp;#38;x">`
    expect(discoverFeedUrl(html, PAGE)).toBe('https://example.com/rss?q=&#38;x')
  })

  it('decodes a HEX numeric reference, which was fetched literally before', () => {
    const html = `<link rel="alternate" type="application/rss+xml" href="/rss?a=1&#x26;b=2">`
    expect(discoverFeedUrl(html, PAGE)).toBe('https://example.com/rss?a=1&b=2')
  })

  it('returns null for a page that advertises nothing', () => {
    expect(discoverFeedUrl('<html><body>no feed here</body></html>', PAGE)).toBeNull()
  })

  it('de-duplicates the same feed advertised twice', () => {
    const html = `
      <link rel="alternate" type="application/rss+xml" href="/feed/">
      <link rel="alternate" type="application/atom+xml" href="/feed/">`
    expect(discoverFeedUrls(html, PAGE)).toHaveLength(1)
  })
})
