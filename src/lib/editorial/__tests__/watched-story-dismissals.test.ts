/**
 * ENG-606 (ENG-594 U10) — "not this one", and what it suppresses tomorrow.
 *
 * Andre's call, 2026-09-11: dismissing a story stops THAT STORY. The account keeps being read.
 *
 * The captions below are real, from A47's and THR's watched accounts.
 */
import { describe, expect, it } from 'vitest'

import { dismissedFilter, isDismissedNow } from '../watched-story-dismissals'
import type { UnreportedStory } from '../social-origin'

const story = (over: Partial<UnreportedStory> = {}): UnreportedStory => ({
  title: 'Jenny Slate has been tapped as the female lead opposite Dylan O’Brien in the Hulu comedy pilot ‘Lex’',
  accounts: ['@deadline'],
  firstBy: '@deadline',
  topEngagement: 14_200,
  postUrl: 'https://www.instagram.com/p/DAbc123/',
  firstPostedAt: '2026-09-11T06:30:00.000Z',
  ...over,
})

const WICKED = story({
  title: 'A series of live-to-film concerts of ‘Wicked’ and ‘Wicked: For Good’ will premiere at Radio City Music Hall',
  postUrl: 'https://www.instagram.com/p/DWicked/',
})

describe('isDismissedNow', () => {
  it('matches the exact permalink the client tapped', () => {
    const dismissals = [{ postUrl: 'https://www.instagram.com/p/DAbc123/', title: 'anything' }]
    expect(isDismissedNow(story(), dismissals)).toBe(true)
    expect(isDismissedNow(WICKED, dismissals)).toBe(false)
  })

  it('⚠ never matches on an empty url', () => {
    // A story with no permalink cannot be identified. Treating '' as a key would suppress every
    // such story at once, on one client's single tap.
    expect(isDismissedNow({ postUrl: '' }, [{ postUrl: '', title: 'x' }])).toBe(false)
  })
})

describe('dismissedFilter', () => {
  it('leaves everything alone when nothing has been dismissed', () => {
    const stories = [story(), WICKED]
    expect(dismissedFilter(stories, [])).toEqual(stories)
  })

  it('drops the exact story', () => {
    const kept = dismissedFilter(
      [story(), WICKED],
      [{ postUrl: 'https://www.instagram.com/p/DAbc123/', title: story().title }],
    )
    expect(kept).toHaveLength(1)
    expect(kept[0].postUrl).toBe('https://www.instagram.com/p/DWicked/')
  })

  it('⚠⚠ drops the SAME STORY re-detected under a different lead post', () => {
    /**
     * The half that makes dismiss mean anything, and the one a url match cannot do.
     *
     * The watched-account read covers the last 24 hours, so this morning's post is still in range
     * at tomorrow's run. The story comes back — and usually with a different lead, because posts
     * gain engagement overnight and `clusterByStory` leads with the biggest. Without this the
     * client is handed back the story they put aside yesterday.
     */
    const tomorrow = story({
      // Same story, a different account's post leading it, a different permalink.
      title: 'Jenny Slate is set as the female lead opposite Dylan O’Brien in Hulu comedy pilot ‘Lex’',
      postUrl: 'https://www.tiktok.com/@variety/video/999',
      firstBy: '@variety',
    })

    const kept = dismissedFilter(
      [tomorrow, WICKED],
      [{ postUrl: 'https://www.instagram.com/p/DAbc123/', title: story().title }],
    )

    expect(kept).toHaveLength(1)
    expect(kept[0].title).toContain('Wicked')
  })

  it('⚠ does NOT drop a different story that merely shares common words', () => {
    /**
     * The other side of the same rule, and the one that costs a client stories if it is wrong.
     * `sameStory` is ENG-600's matcher — the pair that set its thresholds was a flight-delay story
     * and a police road warning sharing "traffic" and "warned". Dismissing one casting story must
     * not silence every casting story.
     */
    const other = story({
      title: 'Florence Hunt has been cast in ‘Bare’, the feature directorial debut from Lorna Tucker',
      postUrl: 'https://www.instagram.com/p/DOther/',
    })

    const kept = dismissedFilter(
      [other],
      [{ postUrl: 'https://www.instagram.com/p/DAbc123/', title: story().title }],
    )
    expect(kept).toHaveLength(1)
  })

  it('handles a story with no permalink without dropping every other one', () => {
    const anon = story({ postUrl: '', title: 'Something with no link at all this morning' })
    const kept = dismissedFilter(
      [anon, WICKED],
      [{ postUrl: '', title: 'A completely different dismissed story about petrol prices' }],
    )
    expect(kept).toHaveLength(2)
  })
})
