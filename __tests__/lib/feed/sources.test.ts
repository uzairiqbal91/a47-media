/**
 * ENG-305 — the curated source list and the jurisdiction vocabulary bridge.
 *
 * `feed_articles` held zero rows for two months because all eight hand-written RSS
 * URLs had rotted and nothing checked. These tests cannot reach the network (that
 * would make the suite fail on someone else's outage), so they pin the two things
 * that ARE checkable offline: the list's shape, and the mapping between the two
 * jurisdiction vocabularies that silently disagreed.
 */
import { describe, it, expect } from 'vitest'
import {
  UAE_BASELINE_SOURCES,
  getSourcesForWorkspace,
  feedJurisdictionTag,
  parseFeed,
} from '@/lib/feed/sources'

describe('UAE_BASELINE_SOURCES', () => {
  it('contains only sources verified live on 2026-08-29', () => {
    expect(UAE_BASELINE_SOURCES.map((s) => s.id).sort()).toEqual([
      'agbi',
      'arab-news-business',
      'meed-uae',
      'the-national-business',
    ])
  })

  it('carries no URL from the dead original eight', () => {
    // Each of these answered 404/403/405 or served HTML for two months. Re-adding one
    // silently costs a quarter of the feed, so name them rather than trusting memory.
    const dead = [
      'gulfnews.com/rss',
      'khaleejtimes.com/rss',
      'thenationalnews.com/business/rss',
      'arabianbusiness.com/feed',
      'zawya.com/en/rss',
      'gulfbusiness.com/feed',
      'meed.com/feed',
      'wam.ae/en/feeds/business',
    ]
    for (const source of UAE_BASELINE_SOURCES) {
      for (const url of dead) {
        expect(source.url).not.toContain(url)
      }
    }
  })

  it('gives every source an https URL, a stable id, and a 0..1 credibility', () => {
    const ids = new Set<string>()
    for (const s of UAE_BASELINE_SOURCES) {
      expect(s.url.startsWith('https://')).toBe(true)
      expect(s.jurisdiction).toBe('UAE')
      expect(s.credibility).toBeGreaterThan(0)
      expect(s.credibility).toBeLessThanOrEqual(1)
      // `source_url` is the idempotency key but `id` is what a row is attributed to;
      // a duplicate id would silently merge two outlets' credibility priors.
      expect(ids.has(s.id)).toBe(false)
      ids.add(s.id)
    }
  })

  it('returns the baseline for any jurisdiction, including an unconfigured one', () => {
    expect(getSourcesForWorkspace('UAE')).toEqual(UAE_BASELINE_SOURCES)
    expect(getSourcesForWorkspace('')).toEqual(UAE_BASELINE_SOURCES)
  })
})

describe('feedJurisdictionTag', () => {
  it('maps every AE regulator code onto the UAE article tag', () => {
    // compliance_workspace_config holds 'AE-CMA' on production; feed_articles rows
    // hold 'UAE'. Comparing the two directly matched nothing — the ENG-305 build bug.
    expect(feedJurisdictionTag('AE-CMA')).toBe('UAE')
    expect(feedJurisdictionTag('AE-DFSA')).toBe('UAE')
    expect(feedJurisdictionTag('AE-FSRA')).toBe('UAE')
    expect(feedJurisdictionTag('UAE')).toBe('UAE')
  })

  it('is case- and whitespace-insensitive', () => {
    expect(feedJurisdictionTag('  ae-cma  ')).toBe('UAE')
    expect(feedJurisdictionTag('uae')).toBe('UAE')
  })

  it('defaults an empty jurisdiction to the baseline tag rather than matching nothing', () => {
    expect(feedJurisdictionTag('')).toBe('UAE')
  })

  it('passes a non-UAE jurisdiction through untouched', () => {
    // A future MY-BNM workspace must not be silently handed UAE articles.
    expect(feedJurisdictionTag('MY-BNM')).toBe('MY-BNM')
    expect(feedJurisdictionTag('SA-CMA')).toBe('SA-CMA')
  })
})

describe('parseFeed against the shapes the live sources actually serve', () => {
  it('parses an RSS item that carries no pubDate (the MEED shape)', () => {
    // MEED serves no <pubDate> on any item, so publishedAt is null for that whole
    // source — which is why the build windows on created_at instead.
    const items = parseFeed(
      `<?xml version="1.0"?><rss version="2.0"><channel>
         <item><title>EGA restoration reaches 25%</title>
         <link>https://www.meed.com/ega-al-taweelah</link>
         <description>Progress update.</description></item>
       </channel></rss>`,
    )
    expect(items).toHaveLength(1)
    expect(items[0].publishedAt).toBeNull()
    expect(items[0].link).toBe('https://www.meed.com/ega-al-taweelah')
  })

  it('returns nothing for an HTML page (the shape three dead sources served with HTTP 200)', () => {
    const items = parseFeed(
      '<!DOCTYPE html><html><body><div class="article">Not a feed</div></body></html>',
    )
    expect(items).toEqual([])
  })
})
