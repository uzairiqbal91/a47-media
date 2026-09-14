/**
 * ENG-551 — the feeds the setup interview offers.
 *
 * These tests cannot reach the network: a suite that fetched eight third-party endpoints would fail
 * on someone else's outage and teach everyone to ignore it. The URLs were verified by hand with the
 * ingest User-Agent before they were written down (each entry carries its HTTP status and item count
 * in a comment), and this file pins what IS checkable offline — the properties whose violation is a
 * silent product failure rather than a dead link.
 */
import { describe, it, expect } from 'vitest'

import {
  ROUTINE_FEED_SUGGESTIONS,
  ROUTINE_FEEDS_NOT_AVAILABLE,
} from '@/lib/feed/routine-feed-suggestions'
import { FEED_TIERS, normalizeFeedJurisdiction } from '@/lib/feed/sources'
import { normalizeFeedUrl, sourceSlugForFeedUrl } from '@/lib/feed/source-slug'

describe('ROUTINE_FEED_SUGGESTIONS', () => {
  it('covers the three tiers a day is built from', () => {
    const tiers = new Set(ROUTINE_FEED_SUGGESTIONS.map((s) => s.tier))
    expect(tiers).toContain('tier1')
    expect(tiers).toContain('tier2')
    expect(tiers).toContain('global')
    for (const s of ROUTINE_FEED_SUGGESTIONS) {
      expect(FEED_TIERS).toContain(s.tier)
    }
  })

  it('offers the UAE papers of record the editorial team actually reads', () => {
    const hosts = ROUTINE_FEED_SUGGESTIONS.map((s) => new URL(s.feedUrl).hostname)
    // The two that were never ingested and are ~60% of the team's source links.
    expect(hosts.some((h) => h.endsWith('khaleejtimes.com'))).toBe(true)
    expect(hosts.some((h) => h.endsWith('gulfnews.com'))).toBe(true)
    expect(hosts.some((h) => h.endsWith('thenationalnews.com'))).toBe(true)
  })

  it('gives every entry a usable http(s) feed URL and a homepage', () => {
    for (const s of ROUTINE_FEED_SUGGESTIONS) {
      expect(normalizeFeedUrl(s.feedUrl), s.name).not.toBeNull()
      expect(normalizeFeedUrl(s.homepageUrl), s.name).not.toBeNull()
      expect(s.feedUrl).toMatch(/^https:\/\//)
    }
  })

  it('offers ONE feed per publication', () => {
    // Eleven Khaleej Times section feeds would surface one story under three slugs, so a "3 picks a
    // day" cap fills with a single story. Registrable-host uniqueness is the cheap proxy for that.
    const hosts = ROUTINE_FEED_SUGGESTIONS.map((s) =>
      new URL(s.feedUrl).hostname.replace(/^www\./, '').split('.').slice(-2).join('.'),
    )
    expect(new Set(hosts).size).toBe(hosts.length)
  })

  it('yields a distinct, stable slug for every suggestion', () => {
    // Two suggestions collapsing onto one slug would mean the second is unreadable forever:
    // feed_articles is unique on source_url and the second insert is swallowed.
    const slugs = ROUTINE_FEED_SUGGESTIONS.map((s) => sourceSlugForFeedUrl(s.feedUrl))
    expect(new Set(slugs).size).toBe(slugs.length)
  })

  it('tags the GLOBAL wires GLOBAL, so they never enter a UAE workspace\'s idea-card pool', () => {
    // feed-build selects candidates with a bare `.eq('jurisdiction', 'UAE')` for every UAE
    // workspace, REGULATED ONES INCLUDED. A wire tagged 'UAE' would put BBC World and Al Jazeera
    // stories into every workspace's pool, where a story with no UAE nexus and no relationship to
    // the client's regulator becomes a candidate the compliance pre-screen never expected.
    const globals = ROUTINE_FEED_SUGGESTIONS.filter((s) => s.tier === 'global')
    expect(globals.length).toBeGreaterThan(0)
    for (const s of globals) {
      expect(s.jurisdiction, s.name).toBe('GLOBAL')
      expect(s.jurisdiction, s.name).not.toBe('UAE')
    }
  })

  it('tags the UAE outlets UAE, so they still reach the existing feed-build pool', () => {
    // ENG-559 relaxed this. It used to read `tier !== 'global'` ⟹ `jurisdiction === 'UAE'`, which
    // conflated two different axes: `tier` is EDITORIAL STRENGTH (the G2 source gate) and
    // `jurisdiction` is a POOL BOUNDARY (feed-build's `.eq('jurisdiction','UAE')`). A Gulf-wide
    // business outlet is tier-1 on the first axis and must not be UAE on the second — AGBI is a
    // strong source AND would put Saudi and Qatari stories into every UAE workspace's pool.
    //
    // The dangerous direction is still asserted, here and above: nothing tagged UAE may be a
    // `global` wire, and every `global` wire is tagged GLOBAL. What is NOT machine-checkable is
    // whether a NEW regional feed was tagged UAE by mistake; that is a review question, and
    // pretending a test covers it would be worse than saying so.
    const uae = ROUTINE_FEED_SUGGESTIONS.filter((s) => s.jurisdiction === 'UAE')
    expect(uae.length).toBeGreaterThan(0)
    for (const s of uae) {
      expect(s.tier, s.name).not.toBe('global')
    }
  })

  it('keeps every UAE outlet IN the UAE pool — the silent direction', () => {
    // Review finding: relaxing the old implication dropped this half entirely. Tag Emirates Woman
    // or PropertyNews.ae GLOBAL by mistake and every test still passed, while feed-build's
    // `.eq('jurisdiction','UAE')` excluded them from every workspace's idea-card pool forever — a
    // feed the client ticked, sees listed as enabled, and never gets a story from. That failure is
    // SILENT; the regional-in-the-UAE-pool one is loud.
    const uaeOutlets = [
      'Khaleej Times — UAE',
      'Gulf News',
      'The National — UAE',
      "What's On Dubai",
      'Fintech News Middle East',
      'Emirates Woman',
      'PropertyNews.ae',
    ]
    for (const name of uaeOutlets) {
      const feed = ROUTINE_FEED_SUGGESTIONS.find((s) => s.name === name)
      expect(feed, `${name} is missing from the suggestions`).toBeDefined()
      expect(feed!.jurisdiction, name).toBe('UAE')
    }
  })

  it('pins every suggestion to one side or the other', () => {
    // Neither list may quietly grow a member nobody decided about. 13 until 2026-09-14, when AGBI
    // moved to the unavailable list (HTTP 405 since 09-11).
    expect(ROUTINE_FEED_SUGGESTIONS).toHaveLength(12)
  })

  it('keeps every regional feed OUT of the UAE pool', () => {
    // The explicit list is the point: a feed added here is a decision someone made about which
    // workspaces should see its stories, not a default that drifted.
    // AGBI left this list on 2026-09-14 (HTTP 405 since 09-11); see ROUTINE_FEEDS_NOT_AVAILABLE.
    const regional = ['Economy Middle East', 'Wamda', 'Arab News']
    for (const name of regional) {
      const feed = ROUTINE_FEED_SUGGESTIONS.find((s) => s.name === name)
      expect(feed, `${name} is missing from the suggestions`).toBeDefined()
      expect(feed!.jurisdiction, name).toBe('GLOBAL')
    }
  })

  it('gives every suggestion a jurisdiction that survives normalisation unchanged', () => {
    for (const s of ROUTINE_FEED_SUGGESTIONS) {
      expect(normalizeFeedJurisdiction(s.jurisdiction), s.name).toBe(s.jurisdiction)
    }
  })

  it('names each feed and explains it in plain English', () => {
    for (const s of ROUTINE_FEED_SUGGESTIONS) {
      expect(s.name.trim().length).toBeGreaterThan(0)
      // The note is what a client reads when choosing. A one-word placeholder is not a note.
      expect(s.note.trim().split(/\s+/).length).toBeGreaterThanOrEqual(6)
    }
  })
})

describe('ROUTINE_FEEDS_NOT_AVAILABLE', () => {
  it('records why each requested publication was omitted, rather than leaving a silent gap', () => {
    // "We forgot" and "we checked and it does not exist" are different answers, and the next person
    // will otherwise re-run the same dead ends.
    const names = ROUTINE_FEEDS_NOT_AVAILABLE.map((n) => n.name)
    expect(names.some((n) => /WAM/i.test(n))).toBe(true)
    expect(names.some((n) => /Lovin/i.test(n))).toBe(true)
    expect(names.some((n) => /Time Out/i.test(n))).toBe(true)
    expect(names.some((n) => /Reuters/i.test(n))).toBe(true)
    for (const entry of ROUTINE_FEEDS_NOT_AVAILABLE) {
      expect(entry.reason.trim().split(/\s+/).length, entry.name).toBeGreaterThanOrEqual(10)
    }
  })

  it('never lists a publication as both shipped and unavailable', () => {
    const shipped = ROUTINE_FEED_SUGGESTIONS.map((s) => s.name.toLowerCase())
    for (const gone of ROUTINE_FEEDS_NOT_AVAILABLE) {
      expect(shipped.some((n) => n.includes(gone.name.toLowerCase()))).toBe(false)
    }
  })
})
