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
    const { candidates, unreported } = applySocialOrigin(clusters, [WIZZ_ARTICLE])

    expect(unreported).toEqual([])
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
    const { candidates, unreported } = applySocialOrigin(clusters, [unrelated])

    expect(unreported).toHaveLength(1)
    expect(unreported[0].accounts).toHaveLength(2)
    expect(unreported[0].firstBy).toBe('@socialkandura')
    expect(unreported[0].postUrl).toContain('instagram.com')
    // The feed article is untouched and still has no agreement attached to it.
    expect(candidates.find((c) => c.id === 'c1')?.agreement).toBeUndefined()
  })

  it('⚠⚠ an unreported story NEVER BECOMES A CANDIDATE — the whole of ENG-606', () => {
    /**
     * The property the unit exists for, and the one that was inverted before it.
     *
     * U7 made these candidates so the model could propose them. Gate G2 refused every single one,
     * three production runs running — THR's card recorded 8 passed-over items, all G2, all social,
     * three of them Deadline exclusives, and the client was told "Nothing worth posting today".
     * Stating an exception on G2 instead broke the morning outright (PR #876, reverted as #877).
     *
     * If this test fails, an unreported story is being handed to the editorial model again and the
     * whole failure is back.
     */
    const clusters = clusterByStory(WIZZ_POSTS)
    const unrelated = article('c1', 'Petrol prices to rise in October', 'The fuel committee said')
    const { candidates, unreported } = applySocialOrigin(clusters, [unrelated])

    expect(unreported).toHaveLength(1)
    expect(candidates).toHaveLength(1)
    expect(candidates[0].id).toBe('c1')
    // No candidate carries a social origin any more, and none can be built from a caption.
    expect(candidates.every((c) => c.origin === 'feed')).toBe(true)
    for (const candidate of candidates) expect(candidate.tier).not.toBe('social')
  })

  it('⚠ a story that IS reported never also appears as unreported — one card, one mention', () => {
    // The two piles are the same split, so a story cannot be in both. Without this a client sees
    // the same headline as a makeable piece and as a "nobody has reported this".
    const clusters = clusterByStory(WIZZ_POSTS)
    const { candidates, unreported } = applySocialOrigin(clusters, [WIZZ_ARTICLE])

    expect(candidates[0].agreement).toBeDefined()
    expect(unreported).toEqual([])
  })

  it('refuses a permalink that is not a real web address', () => {
    const odd = clusterByStory([
      post('@a', 'Wizz Air returns to Dubai and Abu Dhabi connecting Budapest, Bucharest, Katowice, '
        + 'Krakow and Cluj', { postUrl: 'javascript:alert(1)' }),
      post('@b', 'Wizz Air is set to return to Dubai and Abu Dhabi with Budapest, Bucharest, '
        + 'Katowice, Krakow and Cluj', { postUrl: 'javascript:alert(1)' }),
    ])
    const { unreported } = applySocialOrigin(odd, [])
    // It reaches an `href`. `javascript:` must not survive to the card.
    expect(unreported[0].postUrl).toBe('')
  })

  it('⚠ nothing on the pack can be cited, because nothing social is on it', () => {
    /**
     * The epic's central safety property, restated for the new shape and checked against the REAL
     * `sourcesForCandidate`. Previously a social candidate existed and was proven uncitable; now no
     * such candidate exists at all, so the guarantee is structural twice over.
     */
    const clusters = clusterByStory(WIZZ_POSTS)
    const { candidates } = applySocialOrigin(clusters, [])

    expect(candidates).toEqual([])
    for (const candidate of candidates) expect(sourcesForCandidate(candidate)).toEqual([])
  })

  it('does not let two groups claim the same article', () => {
    const clusters = clusterByStory(WIZZ_POSTS)
    const { candidates, unreported } = applySocialOrigin([...clusters, ...clusters], [WIZZ_ARTICLE])
    // One annotation, and the second group is DROPPED rather than overwriting the first's evidence.
    // Not carried over to `unreported` either: it matched an article, so "nobody has reported this"
    // would be false about it. (The comment here used to say it became its own unverified
    // candidate, which the code has never done.)
    expect(candidates.filter((c) => c.id === 'c1')).toHaveLength(1)
    expect(unreported).toEqual([])
  })

  it('handles a morning with no social and no feeds', () => {
    expect(applySocialOrigin([], [])).toEqual({ candidates: [], unreported: [] })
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

describe('⚠ an unreported story cannot reach the pick pipeline at all (ENG-606)', () => {
  /**
   * This block replaces U7b's. It used to assert that a picked social candidate was flagged and
   * carried "nobody has reported this yet" in its risk note — every line of which was unreachable
   * in production, because gate G2 refused every social candidate before it could be picked.
   *
   * The capability is gone rather than fixed, so what is asserted now is its absence.
   */
  it('offers the model no social candidate to pick, whatever the watch list found', () => {
    const clusters = clusterByStory(WIZZ_POSTS)
    const { candidates, unreported } = applySocialOrigin(clusters, [])

    // Two accounts agreed on a real story, and it is reported — as a story, not as a candidate.
    expect(unreported).toHaveLength(1)
    expect(candidates).toEqual([])
  })

  it('leaves an ordinary sourced pick alone', () => {
    // The annotated half is untouched by ENG-606 and is where the value of U7 actually landed.
    const clusters = clusterByStory(WIZZ_POSTS)
    const { candidates } = applySocialOrigin(clusters, [WIZZ_ARTICLE])
    const backed = candidates.find((c) => c.id === 'c1')!
    expect(backed.origin).toBe('feed')
    expect(backed.agreement?.accounts).toHaveLength(2)
    expect(sourcesForCandidate(backed)).toHaveLength(1)
    expect(sourcesForCandidate(backed)[0].url).toContain('khaleejtimes.com')
  })
})
