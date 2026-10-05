/**
 * ENG-610 (U3) — step 2 recommends what to read. The inputs are the four production workspaces the
 * epic's test bed uses, as their lens and brand book read on 2026-09-14; the expectations are what
 * the ticket's done-when asks for on each.
 */
import { describe, expect, it } from 'vitest'

import {
  ALL_FEED_SUGGESTIONS,
  AVAILABLE_MAX,
  RECOMMENDED_MAX,
  RECOMMENDED_MIN,
  readBeat,
  recommendFeeds,
  knownPublisherTier,
} from '@/lib/feed/recommend-feeds'
import { KNOWN_PUBLISHERS } from '@/lib/feed/known-publishers'
import { ROUTINE_FEED_SUGGESTIONS } from '@/lib/feed/routine-feed-suggestions'

const FINTECH_FUTURES = {
  region: 'UK' as const,
  beat: 'Payments; Banking licences; Buy-now-pay-later; Stablecoins; Regulatory frameworks · Readers: Mid-career product and strategy professionals at banks and fintechs',
  primaryBeats: ['fintech and digital banking'],
  tier1Publications: [] as string[],
}

const THR = {
  region: 'US' as const,
  beat: 'Film & TV Business; Box Office; Casting & Production; Industry Controversies · Readers: Entertainment industry professionals and dedicated fans',
  primaryBeats: ['streaming wars'],
  tier1Publications: ['Wall Street Journal', 'New York Times', 'Bloomberg', 'Reuters', 'Associated Press', 'Washington Post', 'Variety', 'Deadline Hollywood', 'Financial Times', 'BBC', 'The Guardian', 'The Economist', 'Screen International', 'Box Office Mojo', 'IMDb Pro'],
}

const A47_NEWS = {
  region: 'UAE' as const,
  beat: 'UAE expat life; Money (remittances, gold); Cultural events (cricket, football); Daily logistics (visa, commute, rent) · Readers: South Asian and multi-national expats in UAE',
  primaryBeats: [],
  tier1Publications: ['Gulf News', 'Khaleej Times', 'The National', 'WAM', 'Arab News', 'Bloomberg Middle East', 'Reuters', 'Associated Press', 'Agence France-Presse', 'Bloomberg'],
}

const MYCO = {
  region: 'PK' as const,
  beat: 'Cricket; Football (Soccer); Pakistani Athletes; Combat Sports · Readers: Pakistani sports fans aged 16-60',
  primaryBeats: [],
  tier1Publications: ['Dawn', 'The Express Tribune', 'Geo News', 'ARY News', 'Cricinfo Pakistan', 'Cricinfo', 'Cricbuzz', 'BBC Sport', 'Sky Sports', 'The Guardian (sport)', 'ESPN'],
}

const names = (input: Parameters<typeof recommendFeeds>[0]) =>
  recommendFeeds(input).filter((f) => f.recommended).map((f) => f.name)

describe('recommendFeeds — the four test-bed brands', () => {
  it('⚠ Fintech Futures opens with the fintech and finance papers ticked, and no Gulf daily', () => {
    const ticked = names(FINTECH_FUTURES)
    expect(ticked).toEqual(expect.arrayContaining(['Finextra', 'Financial Times', 'BBC News (Business)', 'The Guardian (UK news)']))
    expect(ticked).not.toEqual(expect.arrayContaining(['Khaleej Times — UAE']))
    expect(ticked.some((name) => /Gulf News|Khaleej|The National — UAE|Arab News/.test(name))).toBe(false)
    expect(ticked.length).toBeGreaterThanOrEqual(RECOMMENDED_MIN)
    expect(ticked.length).toBeLessThanOrEqual(RECOMMENDED_MAX)
  })

  it('⚠ adding "football and the Premier League" as a beat brings The Guardian’s Premier League feed', () => {
    expect(names(FINTECH_FUTURES)).not.toContain('The Guardian (Premier League)')
    expect(names({ ...FINTECH_FUTURES, primaryBeats: [...FINTECH_FUTURES.primaryBeats, 'football and the Premier League'] })).toContain('The Guardian (Premier League)')
  })

  it('⚠ THR reads the Hollywood trades on its first card without anyone typing a URL', () => {
    const ticked = names(THR)
    expect(ticked).toEqual(expect.arrayContaining(['Variety', 'Deadline', 'The Hollywood Reporter']))
    // The brand book's names carry their reason; "Deadline Hollywood" found Deadline, and
    // "Screen International" did NOT find The National.
    const out = recommendFeeds(THR)
    expect(out.find((f) => f.name === 'Variety')?.why).toBe('brand_book')
    expect(out.find((f) => f.name === 'The National — UAE')?.recommended ?? false).toBe(false)
    // A book that names fifteen papers still leaves room for the beat and the region.
    expect(out.filter((f) => f.recommended && f.why === 'brand_book').length).toBeLessThanOrEqual(6)
    expect(out.filter((f) => f.recommended && f.why === 'region').length).toBeGreaterThan(0)
  })

  it('⚠ A47 News keeps the UAE dailies first and ticked — exactly what it has always seen', () => {
    const out = recommendFeeds(A47_NEWS)
    const ticked = out.filter((f) => f.recommended)
    expect(ticked.slice(0, 4).map((f) => f.name)).toEqual(['Khaleej Times — UAE', 'Gulf News', 'The National — UAE', 'Arab News'])
    // Its lifestyle beat brings the tier-2 group, as the old regex did; the wires stay a tap away.
    expect(ticked.map((f) => f.name)).toContain("What's On Dubai")
    expect(out.find((f) => f.name === 'Al Jazeera English')?.recommended).toBe(false)
  })

  it('Myco Sports gets cricket and football, its brand book’s Dawn, and no Dubai', () => {
    const out = recommendFeeds(MYCO)
    const ticked = out.filter((f) => f.recommended).map((f) => f.name)
    expect(ticked).toEqual(expect.arrayContaining(['Dawn', 'ESPNcricinfo', 'The Guardian (Sport)', 'BBC News (Football)']))
    expect(out.find((f) => f.name === 'ESPNcricinfo')?.reason).toBe('Covers cricket — your beat.')
    expect(ticked.some((name) => /Khaleej|Gulf News/.test(name))).toBe(false)
  })

  it('the UAE set appears only for a UAE brand', () => {
    for (const input of [FINTECH_FUTURES, THR, MYCO]) {
      const shown = recommendFeeds(input).map((f) => f.name)
      expect(shown.some((name) => /Khaleej Times|Gulf News|Emirates Woman|PropertyNews/.test(name)), input.region).toBe(false)
    }
  })
})

describe('recommendFeeds — shape', () => {
  it('every recommended feed carries a reason, and the screen never lists more than a dozen extras', () => {
    for (const input of [FINTECH_FUTURES, THR, A47_NEWS, MYCO]) {
      const out = recommendFeeds(input)
      for (const feed of out.filter((f) => f.recommended)) expect(feed.reason.length, feed.name).toBeGreaterThan(10)
      expect(out.filter((f) => !f.recommended).length).toBeLessThanOrEqual(AVAILABLE_MAX)
      expect(new Set(out.map((f) => f.feedUrl)).size).toBe(out.length)
    }
  })

  it('⚠ every URL the screen can show is in the allowlist the save path reads', () => {
    const allowed = new Set(ALL_FEED_SUGGESTIONS.map((s) => s.feedUrl))
    for (const input of [FINTECH_FUTURES, THR, A47_NEWS, MYCO]) {
      for (const feed of recommendFeeds(input)) expect(allowed.has(feed.feedUrl), feed.name).toBe(true)
    }
    // And the hand-written UAE entries kept their own words, tiers and pool tags.
    for (const shipped of ROUTINE_FEED_SUGGESTIONS) {
      expect(ALL_FEED_SUGGESTIONS.find((s) => s.feedUrl === shipped.feedUrl)).toEqual(shipped)
    }
  })

  it('a wire is tier "global" and a UAE feed alone carries the UAE pool tag', () => {
    const bbcWorld = ALL_FEED_SUGGESTIONS.find((s) => s.name === 'BBC News — World')!
    expect(bbcWorld.tier).toBe('global')
    const ft = ALL_FEED_SUGGESTIONS.find((s) => s.name === 'Financial Times')!
    expect(ft.tier).toBe('tier1')
    expect(ft.jurisdiction).toBe('GLOBAL')
    const whatsOn = ALL_FEED_SUGGESTIONS.find((s) => s.name === "What's On Dubai")!
    expect(whatsOn.tier).toBe('tier2')
    expect(whatsOn.jurisdiction).toBe('UAE')
  })
})

describe('knownPublisherTier — what a catalogue outlet counts as when it confirms a watch-list story (ENG-643)', () => {
  it('is the best tier its feeds would be saved with; a publisher with no live feed is still tier-1', () => {
    const byName = (name: string) => KNOWN_PUBLISHERS.find((publisher) => publisher.name === name)!
    expect(knownPublisherTier(byName('Reuters'))).toBe('tier1')
    expect(knownPublisherTier(byName('Bloomberg'))).toBe('tier1')
    // Frozen feeds since January 2025, listed so the catalogue can say why — still a tier-1 outlet.
    expect(byName('The Wall Street Journal').feeds).toHaveLength(0)
    expect(knownPublisherTier(byName('The Wall Street Journal'))).toBe('tier1')
  })
})

describe('readBeat', () => {
  it('reads the words a client would use, and "digital banking" is banking, not technology', () => {
    const beat = readBeat(null, ['fintech and digital banking'])
    expect(beat.topics.has('fintech')).toBe(true)
    expect(beat.topics.has('tech')).toBe(false)
    expect(readBeat('streaming wars', []).topics.has('entertainment')).toBe(true)
    expect(readBeat(null, ['football and the Premier League']).topics.has('football')).toBe(true)
    expect(readBeat(null, []).topics.size).toBe(0)
  })
})

describe('recommendFeeds — a Malaysian brand (berita ks, 6 Oct 2026)', () => {
  // berita ks's region is MY and its beat is Malaysian politics. With Malay Mail the catalogue's only
  // Malaysian outlet, its September setup was offered world wires; its 5 Oct morning had nothing local.
  const BERITA_KS = {
    region: 'MY' as const,
    beat: 'Malaysian government; Federal-state politics; Policy and parliament · Readers: General Malaysian public',
    primaryBeats: ['Malaysian politics'],
    tier1Publications: [] as string[],
  }

  it('opens with Malaysian outlets ticked, Malay-language dailies among them', () => {
    const ticked = names(BERITA_KS)
    const malaysian = ['Malaysiakini', 'Free Malaysia Today', 'New Straits Times', 'Berita Harian', 'Utusan Malaysia', 'Sinar Harian', 'Astro Awani', 'Malay Mail']
    const hits = ticked.filter((name) => malaysian.some((m) => name.startsWith(m)))
    expect(hits.length).toBeGreaterThanOrEqual(4)
    expect(ticked.some((name) => /Berita Harian|Utusan|Sinar Harian|Astro Awani/.test(name))).toBe(true)
  })

  it('never offers a Gulf daily to a Malaysian brand', () => {
    expect(names(BERITA_KS).some((name) => /Gulf News|Khaleej|The National — UAE/.test(name))).toBe(false)
  })
})
