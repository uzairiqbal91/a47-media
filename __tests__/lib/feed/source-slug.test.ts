/**
 * ENG-551 — the feed slug is the join between a global article table and one workspace.
 *
 * `feed_articles` is global and unique on `source_url`; a workspace's candidates are the rows whose
 * `source` matches one of its enabled `source_slug`s. So the property under test is not "the slug
 * looks nice", it is:
 *
 *   THE SAME FEED URL YIELDS THE SAME SLUG, EVERYWHERE, ALWAYS.
 *
 * The failure this prevents is silent and total: two workspaces adding one feed under two slugs
 * means one fetch, one set of rows under the first slug, and a second workspace whose morning run
 * reports an empty day beside a feed list that says "Khaleej Times — ok: 40 items".
 */
import { describe, it, expect } from 'vitest'

import {
  SOURCE_SLUG_MAX_CHARS,
  normalizeFeedUrl,
  sourceSlugForFeedUrl,
} from '@/lib/feed/source-slug'
import { ROUTINE_FEED_SUGGESTIONS } from '@/lib/feed/routine-feed-suggestions'

describe('sourceSlugForFeedUrl — the shape of a slug', () => {
  it('reads as host-then-path, the way the docblock promises', () => {
    expect(sourceSlugForFeedUrl('https://www.khaleejtimes.com/rss')).toBe('khaleejtimes-com-rss')
    expect(sourceSlugForFeedUrl('https://gulfnews.com/stories.rss')).toBe('gulfnews-com-stories-rss')
    expect(sourceSlugForFeedUrl('https://whatson.ae/feed/')).toBe('whatson-ae-feed')
  })

  it('only ever emits lowercase [a-z0-9-] within the cap', () => {
    const urls = [
      'https://www.khaleejtimes.com/api/v1/collections/uae.rss',
      'https://WWW.Example.COM/Feed_2?utm_source=x&outputType=xml',
      'http://a.b/%20weird%20path/',
      ...ROUTINE_FEED_SUGGESTIONS.map((s) => s.feedUrl),
    ]
    for (const url of urls) {
      const slug = sourceSlugForFeedUrl(url)
      expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      expect(slug.length).toBeLessThanOrEqual(SOURCE_SLUG_MAX_CHARS)
    }
  })
})

describe('sourceSlugForFeedUrl — determinism across the ways one URL gets typed', () => {
  it('ignores a trailing slash', () => {
    expect(sourceSlugForFeedUrl('https://whatson.ae/feed')).toBe(
      sourceSlugForFeedUrl('https://whatson.ae/feed/'),
    )
    expect(sourceSlugForFeedUrl('https://whatson.ae/feed///')).toBe(
      sourceSlugForFeedUrl('https://whatson.ae/feed'),
    )
  })

  it('ignores host case and a leading www.', () => {
    expect(sourceSlugForFeedUrl('https://WWW.KhaleejTimes.COM/rss')).toBe('khaleejtimes-com-rss')
    expect(sourceSlugForFeedUrl('https://khaleejtimes.com/rss')).toBe('khaleejtimes-com-rss')
  })

  it('ignores a fragment and a default port', () => {
    expect(sourceSlugForFeedUrl('https://whatson.ae:443/feed#latest')).toBe(
      sourceSlugForFeedUrl('https://whatson.ae/feed'),
    )
  })

  it('strips tracking parameters, so two people pasting the same feed agree', () => {
    const clean = sourceSlugForFeedUrl('https://gulfnews.com/stories.rss')
    expect(
      sourceSlugForFeedUrl(
        'https://gulfnews.com/stories.rss?utm_source=newsletter&utm_medium=email&fbclid=abc123',
      ),
    ).toBe(clean)
    expect(sourceSlugForFeedUrl('https://gulfnews.com/stories.rss?ref=twitter')).toBe(clean)
  })

  it('does NOT strip a parameter that selects a different document', () => {
    // `?outputType=xml` is how The National asks for the feed rather than the HTML page. Folding it
    // away would merge two genuinely different endpoints into one slug.
    const withParam = sourceSlugForFeedUrl(
      'https://www.thenationalnews.com/arc/outboundfeeds/rss/category/news/uae/?outputType=xml',
    )
    const withoutParam = sourceSlugForFeedUrl(
      'https://www.thenationalnews.com/arc/outboundfeeds/rss/category/news/uae/',
    )
    expect(withParam).not.toBe(withoutParam)
  })

  it('does not depend on the order query parameters were typed in', () => {
    expect(sourceSlugForFeedUrl('https://x.test/f?a=1&b=2')).toBe(
      sourceSlugForFeedUrl('https://x.test/f?b=2&a=1'),
    )
  })

  it('is stable across repeated calls and carries nothing workspace-specific', () => {
    const url = 'https://www.thenationalnews.com/arc/outboundfeeds/rss/category/news/uae/?outputType=xml'
    const first = sourceSlugForFeedUrl(url)
    for (let i = 0; i < 5; i++) expect(sourceSlugForFeedUrl(url)).toBe(first)
  })
})

describe('sourceSlugForFeedUrl — where the readable form stops being enough', () => {
  it('distinguishes two feeds whose readable form is identical', () => {
    // Uppercase path, underscore, and a query are each a case where the readable slug loses
    // information. None of them may collapse onto its lookalike.
    const slugs = [
      sourceSlugForFeedUrl('https://x.test/feed'),
      sourceSlugForFeedUrl('https://x.test/Feed'),
      sourceSlugForFeedUrl('https://x.test/feed?type=rss'),
      sourceSlugForFeedUrl('https://x.test/feed?type=atom'),
    ]
    expect(new Set(slugs).size).toBe(slugs.length)
  })

  it('keeps a very long path inside the cap without colliding with its prefix-sharing sibling', () => {
    const long = 'https://publisher.test/' + Array.from({ length: 12 }, (_, i) => `segment${i}`).join('/')
    const sibling = `${long}/extra`
    const a = sourceSlugForFeedUrl(long)
    const b = sourceSlugForFeedUrl(sibling)
    expect(a.length).toBeLessThanOrEqual(SOURCE_SLUG_MAX_CHARS)
    expect(b.length).toBeLessThanOrEqual(SOURCE_SLUG_MAX_CHARS)
    expect(a).not.toBe(b)
  })

  it('refuses anything that is not an http(s) URL rather than inventing a slug for it', () => {
    for (const bad of ['', '   ', 'not a url', 'ftp://x.test/feed', 'javascript:alert(1)', 'file:///etc/passwd']) {
      expect(() => sourceSlugForFeedUrl(bad)).toThrow()
    }
  })
})

describe('normalizeFeedUrl', () => {
  it('is the dedupe key: the same feed typed four ways normalises to one string', () => {
    const forms = [
      'https://www.gulfnews.com/stories.rss',
      'https://gulfnews.com/stories.rss/',
      'https://GulfNews.com:443/stories.rss#top',
      'https://gulfnews.com/stories.rss?utm_campaign=x',
    ]
    expect(new Set(forms.map((f) => normalizeFeedUrl(f))).size).toBe(1)
  })

  it('returns null — never a fallback string — for input that is not an http(s) URL', () => {
    expect(normalizeFeedUrl('nope')).toBeNull()
    expect(normalizeFeedUrl('ftp://x.test/f')).toBeNull()
    expect(normalizeFeedUrl('')).toBeNull()
  })

  it('keeps http and https apart, because they are not guaranteed to be one document', () => {
    expect(normalizeFeedUrl('http://x.test/f')).not.toBe(normalizeFeedUrl('https://x.test/f'))
  })
})
