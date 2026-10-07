/**
 * ENG-600 (ENG-594 U6) — grouping by story, and agreement outranking one big post.
 *
 * The captions below are REAL, taken verbatim from A47 News's watched accounts over the week of
 * 2026-09-10. Two of them are the pair that set the thresholds: an unrelated flight-delay story and
 * a police road warning that share `traffic` and `warned` and must NOT group.
 */
import { describe, expect, it } from 'vitest'

import {
  buildWordWeights,
  clusterByStory,
  rankClusters,
  sameStory,
  storyTokens,
  STORY_MIN_OVERLAP_RATIO,
  STORY_MIN_SHARED_WORDS,
} from '../story-clusters'
import type { AccountPost } from '@/lib/ingest/instagram-account-posts'

const post = (account: string, caption: string, over: Partial<AccountPost> = {}): AccountPost => ({
  account,
  ownerConfirmed: true,
  caption,
  postUrl: `https://instagram.com/p/${account}-${caption.slice(0, 8)}`,
  postedAt: '2026-09-10T04:00:00.000Z',
  postType: 'Sidecar',
  engagement: 200,
  likes: 200,
  comments: 0,
  views: null,
  ...over,
})

/* Real captions, trimmed only for length. */
const WIZZ_A = post('@timeoutdubai',
  'This low-cost airline is making a comeback. Wizz Air is set to return to both Dubai and Abu Dhabi '
  + 'connecting to Budapest, Bucharest, Katowice, Krakow and Cluj from October')
const WIZZ_B = post('@socialkandura',
  'Wizz Air is coming back to the UAE! The airline is set to connect Dubai and Abu Dhabi with '
  + 'Budapest, Bucharest, Katowice, Krakow and Cluj later this year')
const WIZZ_C = post('@whatsondubai',
  'Wizz Air is returning to Dubai and Abu Dhabi from October 25, connecting Budapest, Bucharest, '
  + 'Katowice, Krakow and Cluj once again')

const METRO_A = post('@socialkandura',
  'Onpassive Metro Station is getting a new name. RTA has awarded the naming rights and the station '
  + 'will become Garmin Metro Station, with maps and transport signage changing from November')
const METRO_B = post('@arabianbusiness',
  'Dubai Metro is getting a new station name. ONPASSIVE Metro Station will become Garmin Metro '
  + 'Station under a naming rights agreement, with maps and transport updates from November')

/* The measured FALSE pair — different stories, sharing only common words. */
const DELAYS = post('@lovindubai',
  'Several UAE and Qatar airline operators have warned of UK flight delays after air traffic '
  + 'control problems at Heathrow')
const ROADS = post('@lovinabudhabi',
  'Police also warned about the dangers of stopping or gathering on the road, which causes traffic '
  + 'and puts drivers at risk')

describe('storyTokens', () => {
  it('keeps names and drops filler', () => {
    const t = storyTokens('Wizz Air is set to return to Dubai after this news today')
    expect(t.has('wizz')).toBe(true)
    expect(t.has('dubai')).toBe(true)
    // Stop words and short tokens carry no story.
    for (const noise of ['this', 'after', 'news', 'today', 'is', 'to']) expect(t.has(noise)).toBe(false)
  })

  it('does not empty a non-Latin caption', () => {
    // `[^a-z0-9]` would erase this entirely; a client covering Arabic media would cluster nothing.
    expect(storyTokens('الاقتصاد الإماراتي ينمو').size).toBeGreaterThan(0)
  })
})

describe('sameStory', () => {
  const weights = buildWordWeights([WIZZ_A, WIZZ_B, WIZZ_C, METRO_A, METRO_B, DELAYS, ROADS].map((p) => p.caption))

  it('groups two accounts covering one story', () => {
    // Carried by the names — bucharest, katowice, krakow, budapest — exactly as measured.
    expect(sameStory(WIZZ_A, WIZZ_B, weights)).toBe(true)
    expect(sameStory(METRO_A, METRO_B, weights)).toBe(true)
  })

  it('does NOT group two unrelated stories that share common words', () => {
    /**
     * The pair that set the thresholds. Both say "warned" and "traffic"; one is about UK flight
     * delays and the other about people standing in a road. A rule counting shared words alone
     * would join them and tell a client two accounts were covering one story.
     */
    expect(sameStory(DELAYS, ROADS, weights)).toBe(false)
  })

  it('refuses a shared sign-off, at the proportions real captions have', () => {
    /**
     * Two posts ending with the same promotional sign-off share words while sharing no story. The
     * weighting refuses them — but only once the corpus shows that sign-off is common, and only at
     * realistic proportions.
     *
     * ⚠ A caption that is MOSTLY the shared text is a different case and is deliberately NOT
     * refused: if two-thirds of both posts is the same words, they are near-identical, and no
     * amount of weighting should call that unrelated. Measured over A47's real week, genuine
     * captions carry far more unique content than boilerplate, and the rule produced ZERO false
     * groups at morning corpus sizes.
     */
    const signOff = 'link in bio'
    const a = post('@a',
      'Rain and thunderstorms are forecast across the northern emirates on Thursday with reduced '
      + `visibility on the Sharjah road, the met office said. ${signOff}`)
    const b = post('@b',
      'A new contemporary art gallery has opened in Alserkal Avenue showing work by twelve regional '
      + `painters, with entry free until December. ${signOff}`)
    const rest = ['Petrol prices move', 'A ferry launches', 'School terms shift', 'Traffic reroutes']
      .map((c, i) => post(`@r${i}`, `${c} this week across the country. ${signOff}`))
    const w = buildWordWeights([a, b, ...rest].map((p) => p.caption))

    expect(sameStory(a, b, w)).toBe(false)
  })

  it('⚠ a SHORT caption can match itself — it could not, and five leads proved it', () => {
    /**
     * Found in production data, 2026-09-11. `watched_story_leads` held FIVE rows for one story:
     *
     *   HARRY STYLES STADIUM TOUR 2027
     *
     * Five story tokens against a floor of six, so `sameStory(post, THE SAME POST)` was false and
     * `recordLeads` wrote a new lead every morning. A caption too short to reach the threshold
     * could not match itself, and the same hole sat under `clusterByStory`, `dismissedFilter` and
     * `resolveLeads`.
     */
    const short = post('@variety', 'HARRY STYLES STADIUM TOUR 2027')
    expect(storyTokens(short.caption).size).toBeLessThan(STORY_MIN_SHARED_WORDS)

    const w = buildWordWeights([short.caption, short.caption])
    expect(sameStory(short, short, w)).toBe(true)
  })

  it('⚠ but two DIFFERENT short captions still do not match', () => {
    // The floor scaling must not become a licence for any two brief posts to group. The ratio test
    // is what still separates them, and it is doing the work here.
    const a = post('@a', 'HARRY STYLES STADIUM TOUR 2027')
    const b = post('@b', 'TAYLOR SWIFT EUROPEAN ARENA DATES 2028')
    const w = buildWordWeights([a.caption, b.caption])
    expect(sameStory(a, b, w)).toBe(false)
  })

  it('a short caption still does not match a long unrelated one', () => {
    const short = post('@a', 'HARRY STYLES STADIUM TOUR 2027')
    const w = buildWordWeights([short.caption, DELAYS.caption])
    expect(sameStory(short, DELAYS, w)).toBe(false)
  })

  it('holds the measured thresholds', () => {
    // Measured against A47's real week: this pair keeps 11/11 verified same-story pairs at every
    // corpus size from 226 posts down to 48, with zero false groups at production sizes.
    //
    // ⚠ The ratio is here instead of a raw weight because a raw weight is corpus-size dependent —
    // the first version used one and would have clustered NOTHING on a real morning while the
    // measurement said it worked. See the docblock.
    expect(STORY_MIN_OVERLAP_RATIO).toBe(0.30)
    expect(STORY_MIN_SHARED_WORDS).toBe(6)
  })
})

describe('clusterByStory', () => {
  it('makes three accounts on one story a single candidate', () => {
    const clusters = clusterByStory([WIZZ_A, WIZZ_B, WIZZ_C])
    expect(clusters).toHaveLength(1)
    expect(clusters[0].accounts).toHaveLength(3)
    expect(clusters[0].posts).toHaveLength(3)
  })

  it('ENG-1133 — records the watched feed a collab came through, separately from its owner', () => {
    const collab = { ...WIZZ_A, account: '@lovinabudhabi', foundThrough: '@lovindubai' }
    const [cluster] = clusterByStory([collab, { ...WIZZ_B, foundThrough: '@socialkandura' }])
    expect(cluster.accounts).toEqual(expect.arrayContaining(['@lovinabudhabi', '@socialkandura']))
    expect(cluster.foundThrough).toEqual(expect.arrayContaining(['@lovindubai', '@socialkandura']))
    expect(cluster.foundThrough).not.toContain('@lovinabudhabi')
    // A post with no record of where it was found counts as found through its owner.
    expect(clusterByStory([WIZZ_C])[0].foundThrough).toEqual([WIZZ_C.account.toLowerCase()])
  })

  it('keeps unrelated stories apart', () => {
    const clusters = clusterByStory([WIZZ_A, WIZZ_B, METRO_A, METRO_B, DELAYS, ROADS])
    expect(clusters.filter((c) => c.accounts.length > 1)).toHaveLength(2)
    // The false pair stayed as two separate one-account clusters.
    expect(clusters.filter((c) => c.accounts.length === 1)).toHaveLength(2)
  })

  it('⚠ counts one account ONCE however many times it posts', () => {
    /**
     * The rule that stops the loudest account manufacturing agreement on its own. Five posts from
     * one account about one thing is one account's opinion, not five accounts agreeing.
     */
    const spam = [1, 2, 3, 4, 5].map((n) =>
      post('@socialkandura',
        `Onpassive Metro Station is getting a new name. RTA has awarded naming rights and the `
        + `station becomes Garmin Metro Station, maps and transport signage change from November (${n})`),
    )
    const clusters = clusterByStory(spam)
    expect(clusters).toHaveLength(1)
    expect(clusters[0].posts).toHaveLength(5)
    expect(clusters[0].accounts).toEqual(['@socialkandura'])
  })

  it('ranks agreement ABOVE raw numbers', () => {
    /**
     * Andre's brief in one assertion. A single post with 50,000 engagement must lose to two
     * accounts agreeing on something smaller — otherwise the watch list is ten separate popularity
     * contests and this unit bought nothing.
     */
    const viral = post('@timeoutdubai', 'A completely unrelated viral moment nobody else covered at all', {
      engagement: 50_000,
    })
    const clusters = clusterByStory([viral, WIZZ_A, WIZZ_B])
    expect(clusters[0].accounts).toHaveLength(2)
    expect(clusters[1].accounts).toEqual(['@timeoutdubai'])
    expect(clusters[1].topEngagement).toBe(50_000)
  })

  it('carries the evidence a card has to show', () => {
    const early = post('@whatsondubai',
      'Wizz Air is returning to Dubai and Abu Dhabi from October 25, connecting Budapest, Bucharest, '
      + 'Katowice, Krakow and Cluj once again',
      { postedAt: '2026-09-10T01:00:00.000Z', engagement: 90 })
    const later = post('@timeoutdubai',
      'This low-cost airline is making a comeback. Wizz Air is set to return to both Dubai and Abu '
      + 'Dhabi connecting to Budapest, Bucharest, Katowice, Krakow and Cluj from October',
      { postedAt: '2026-09-10T06:00:00.000Z', engagement: 4_100 })
    const [cluster] = clusterByStory([later, early])

    expect(cluster.accounts).toHaveLength(2)
    expect(cluster.topEngagement).toBe(4_100)
    // Who said it FIRST, not who did best — a different fact, and the one worth showing.
    expect(cluster.firstPostedAt).toBe('2026-09-10T01:00:00.000Z')
    expect(cluster.lead.account).toBe('@timeoutdubai')
  })

  it('never lets an unreported engagement lead a group', () => {
    const unknown = post('@a', 'Wizz Air returns to Dubai and Abu Dhabi connecting Budapest, Bucharest, '
      + 'Katowice, Krakow and Cluj', { engagement: null })
    const known = post('@b', 'Wizz Air is set to return to Dubai and Abu Dhabi connecting Budapest, '
      + 'Bucharest, Katowice, Krakow and Cluj', { engagement: 0 })
    const [cluster] = clusterByStory([unknown, known])
    // A genuine zero beats "we do not know", the same direction the trending bar takes.
    expect(cluster.lead.account).toBe('@b')
    expect(cluster.topEngagement).toBe(0)
  })

  it('handles an empty morning without throwing', () => {
    expect(clusterByStory([])).toEqual([])
  })
})

describe('rankClusters', () => {
  it('breaks a tie on accounts with engagement', () => {
    const mk = (accounts: string[], top: number | null): never =>
      ({ accounts, topEngagement: top, posts: [], lead: post('@x', 'x'), firstPostedAt: null }) as never
    expect(rankClusters(mk(['@a'], 10), mk(['@b'], 90))).toBeGreaterThan(0)
    expect(rankClusters(mk(['@a', '@b'], 1), mk(['@c'], 90_000))).toBeLessThan(0)
    // A reported zero outranks an unreported count.
    expect(rankClusters(mk(['@a'], 0), mk(['@b'], null))).toBeLessThan(0)
  })
})
