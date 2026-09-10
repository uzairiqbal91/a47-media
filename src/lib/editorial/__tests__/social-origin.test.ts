/**
 * ENG-601 (ENG-594 U7) — social becomes where a story starts; news becomes the proof.
 *
 * The load-bearing assertion in this file is the LAST one: a social-origin candidate contributes no
 * source, so it is displayed and cannot be made. That is checked against the real
 * `sourcesForCandidate`, not asserted about it — the guarantee is structural or it is nothing.
 */
import { describe, expect, it } from 'vitest'

import { agreementLine, applySocialOrigin } from '../social-origin'
import { sourcesForCandidate } from '../morning-validate'
import { clusterByStory } from '../story-clusters'
import type { AccountPost } from '@/lib/ingest/instagram-account-posts'
import type { MorningCandidate } from '../morning-pack'

const post = (account: string, caption: string, over: Partial<AccountPost> = {}): AccountPost => ({
  account,
  ownerConfirmed: true,
  caption,
  postUrl: `https://www.instagram.com/p/${account.replace('@', '')}`,
  postedAt: '2026-09-10T04:00:00.000Z',
  postType: 'Sidecar',
  engagement: 300,
  likes: 300,
  comments: 0,
  views: null,
  ...over,
})

const article = (id: string, title: string, summary = ''): MorningCandidate => ({
  id,
  title,
  summary,
  publisher: 'Khaleej Times',
  url: `https://www.khaleejtimes.com/${id}`,
  tier: 'tier1',
  publishedAt: '2026-09-10T02:00:00.000Z',
  feedArticleId: '11111111-1111-4111-8111-111111111111',
})

/* Real story, real wording — two accounts on the Wizz Air return. */
const WIZZ_POSTS = [
  post('@timeoutdubai',
    'This low-cost airline is making a comeback. Wizz Air is set to return to both Dubai and Abu Dhabi '
    + 'connecting to Budapest, Bucharest, Katowice, Krakow and Cluj from October',
    { postedAt: '2026-09-10T06:00:00.000Z', engagement: 9678 }),
  post('@socialkandura',
    'Wizz Air is coming back to the UAE! The airline is set to connect Dubai and Abu Dhabi with '
    + 'Budapest, Bucharest, Katowice, Krakow and Cluj later this year',
    { postedAt: '2026-09-10T03:00:00.000Z', engagement: 210 }),
]

const WIZZ_ARTICLE = article('c1',
  'Wizz Air to return to Dubai and Abu Dhabi in October',
  'The budget airline will connect Dubai and Abu Dhabi with Budapest, Bucharest, Katowice, Krakow '
  + 'and Cluj, resuming routes it suspended last year')

describe('applySocialOrigin', () => {
  it('lets a news article be the PROOF of a story social found', () => {
    const clusters = clusterByStory(WIZZ_POSTS)
    const { candidates, unverifiedCount } = applySocialOrigin(clusters, [WIZZ_ARTICLE])

    expect(unverifiedCount).toBe(0)
    expect(candidates).toHaveLength(1)
    const [c] = candidates
    // The ARTICLE survives — its url, its publisher, its citability. Social decided it mattered.
    expect(c.origin).toBe('feed')
    expect(c.url).toContain('khaleejtimes.com')
    expect(c.agreement?.accounts).toHaveLength(2)
    expect(c.agreement?.firstBy).toBe('@socialkandura')
    expect(c.agreement?.topEngagement).toBe(9678)
  })

  it('keeps a story nobody has reported, instead of dropping it', () => {
    /**
     * The point of the unit. Dropping it means a client cannot tell "nothing happened" from
     * "nothing checked out" — and a story breaking on social before the press writes it up is the
     * most valuable thing this feature can surface.
     */
    const clusters = clusterByStory(WIZZ_POSTS)
    const unrelated = article('c1', 'Petrol prices to rise in October', 'The fuel committee said')
    const { candidates, unverifiedCount } = applySocialOrigin(clusters, [unrelated])

    expect(unverifiedCount).toBe(1)
    const social = candidates.find((c) => c.origin === 'social')!
    expect(social.id).toBe('s1')
    expect(social.publisher).toBe('2 watched accounts')
    expect(social.tier).toBe('social')
    // The feed article is untouched and still has no agreement attached to it.
    expect(candidates.find((c) => c.id === 'c1')?.agreement).toBeUndefined()
  })

  it('⚠ a social-origin candidate CONTRIBUTES NO SOURCE, so it cannot be made', () => {
    /**
     * The structural guarantee, checked against the REAL `sourcesForCandidate` rather than asserted
     * about it. `instagram.com` and `tiktok.com` are on `SOCIAL_HOST_SUFFIXES`, so the permalink is
     * refused as a citation however it reaches the validator.
     *
     * This is why "shown but unmakeable" needed no new gate: a sourceless item was already in that
     * state. If this test ever fails, a watched post has become citable and the epic's central
     * safety property is gone.
     */
    const clusters = clusterByStory(WIZZ_POSTS)
    const { candidates } = applySocialOrigin(clusters, [])
    const social = candidates.find((c) => c.origin === 'social')!

    expect(social.url).toContain('instagram.com')
    expect(sourcesForCandidate(social)).toEqual([])
  })

  it('carries the permalink but never a feed article id', () => {
    const clusters = clusterByStory(WIZZ_POSTS)
    const social = applySocialOrigin(clusters, []).candidates.find((c) => c.origin === 'social')!
    // A uuid here would be written into `feed_article_id` and point at ingestion that never happened.
    expect(social.feedArticleId).toBeNull()
  })

  it('refuses a permalink that is not a real web address', () => {
    const odd = clusterByStory([
      post('@a', 'Wizz Air returns to Dubai and Abu Dhabi connecting Budapest, Bucharest, Katowice, '
        + 'Krakow and Cluj', { postUrl: 'javascript:alert(1)' }),
      post('@b', 'Wizz Air is set to return to Dubai and Abu Dhabi with Budapest, Bucharest, '
        + 'Katowice, Krakow and Cluj', { postUrl: 'javascript:alert(1)' }),
    ])
    const social = applySocialOrigin(odd, []).candidates.find((c) => c.origin === 'social')!
    expect(social.url).toBe('')
    expect(sourcesForCandidate(social)).toEqual([])
  })

  it('does not let two groups claim the same article', () => {
    const clusters = clusterByStory(WIZZ_POSTS)
    const { candidates } = applySocialOrigin([...clusters, ...clusters], [WIZZ_ARTICLE])
    // One annotation, and the second group becomes its own unverified candidate rather than
    // overwriting the first's evidence.
    expect(candidates.filter((c) => c.id === 'c1')).toHaveLength(1)
  })

  it('handles a morning with no social and no feeds', () => {
    expect(applySocialOrigin([], [])).toEqual({ candidates: [], unverifiedCount: 0 })
  })
})

describe('agreementLine', () => {
  it('leads with how many accounts agreed', () => {
    const line = agreementLine({
      accounts: ['@timeoutdubai', '@socialkandura', '@whatsondubai'],
      firstBy: '@whatsondubai',
      topEngagement: 9678,
      postUrl: 'https://www.instagram.com/p/x',
    })!
    expect(line.startsWith('3 watched accounts posted this')).toBe(true)
    expect(line).toContain('first by @whatsondubai')
    expect(line).toContain('9678')
  })

  it('does not make one account sound corroborated', () => {
    const line = agreementLine({
      accounts: ['@timeoutdubai'], firstBy: '@timeoutdubai', topEngagement: 40,
      postUrl: 'https://www.instagram.com/p/x',
    })!
    expect(line).not.toMatch(/watched accounts/)
    expect(line).toContain('@timeoutdubai posted this')
  })

  it('says nothing when nothing backs the candidate', () => {
    expect(agreementLine(undefined)).toBeNull()
  })

  it('omits a traction claim nobody reported', () => {
    const line = agreementLine({
      accounts: ['@a', '@b'], firstBy: '@a', topEngagement: null,
      postUrl: 'https://www.instagram.com/p/x',
    })!
    expect(line).not.toMatch(/likes and comments/)
  })
})

describe('an unverified pick reaches the card marked, and unmakeable (ENG-601)', () => {
  /**
   * Andre's call: show it, mark it plainly, switch Make off. Both halves are asserted here against
   * the real validator, because both are the point of the unit.
   */
  it('flags the pick and says plainly that nobody has reported it', async () => {
    const { validateMorningPlan } = await import('../morning-validate')
    const clusters = clusterByStory(WIZZ_POSTS)
    const { candidates } = applySocialOrigin(clusters, [])
    const social = candidates.find((c) => c.origin === 'social')!

    const validated = validateMorningPlan(
      { candidates, footage: [], leads: [] } as never,
      {
        picks: [{
          candidate_id: social.id,
          headline: 'Wizz Air is returning to the UAE',
          angle: null, bucket: 'daily_brief', format: 'carousel', slide_count: 2,
          reason: 'Two watched accounts posted it this morning',
          scores: { p1: 1, p2: 1, p3: 1, p4: 1, p5: 1, p6: 1, p7: 1 },
          risk_flag: false, risk_note: null,
        }],
        backups: [], rejected: [], parked: [], thin_day: false,
      } as never,
      { slot_times: ['09:00:00'] },
    )

    const [item] = validated.picks
    // SHOWN, and marked — a risk flag is what puts an item in front of a person rather than letting
    // the deadline pass it through.
    expect(item.risk_flag).toBe(true)
    expect(item.risk_note).toMatch(/[Nn]obody has reported this yet/)
    // UNMAKEABLE — no source, structurally, because the permalink is on a social host.
    expect(item.sources).toEqual([])
  })

  it('leaves an ordinary sourced pick alone', () => {
    // The unverified path must not leak onto a normal story, or every pick reads as doubtful.
    const clusters = clusterByStory(WIZZ_POSTS)
    const { candidates } = applySocialOrigin(clusters, [WIZZ_ARTICLE])
    const backed = candidates.find((c) => c.id === 'c1')!
    expect(backed.origin).toBe('feed')
    expect(sourcesForCandidate(backed)).toHaveLength(1)
    expect(sourcesForCandidate(backed)[0].url).toContain('khaleejtimes.com')
  })
})
