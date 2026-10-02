/**
 * ENG-999 — the receipt says why a paywalled paper's stories were never picked.
 *
 * The run reads the FT's feed and leaves its stories out of the pick list, because a scheduled
 * piece cannot be made from an article we cannot open. "Financial Times: 12 stories" alone would
 * leave the client asking why none of the twelve was ever proposed.
 */
import { describe, expect, it } from 'vitest'

import { feedStoriesLabel, readCandidateLine, readFeedsRead } from '../today-copy'

describe('feedStoriesLabel', () => {
  it('reads as before when every story could be opened', () => {
    expect(feedStoriesLabel({ articles: 12, unopenable: 0 })).toBe('12 stories')
    expect(feedStoriesLabel({ articles: 1, unopenable: 0 })).toBe('1 story')
  })

  it('says when none, or some, of a feed\'s stories could be opened', () => {
    expect(feedStoriesLabel({ articles: 12, unopenable: 12 })).toBe('12 stories, none we can open')
    expect(feedStoriesLabel({ articles: 12, unopenable: 3 })).toBe('12 stories (3 we can\'t open)')
  })
})

describe('readFeedsRead — unreadableArticles', () => {
  it('carries the count, never more than the feed\'s own stories, and 0 for a plan written before', () => {
    const feeds = readFeedsRead({
      feeds_read: [
        { name: 'Financial Times', slug: 'ft', articles: 4, status: 'ok: 11 items', unreadableArticles: 9 },
        { name: 'The Guardian', slug: 'guardian', articles: 6, status: 'ok: 30 items' },
      ],
    })
    expect(feeds.map((feed) => [feed.name, feed.unopenable])).toEqual([
      ['The Guardian', 0],
      ['Financial Times', 4],
    ])
  })
})

describe('readCandidateLine — stories left out', () => {
  it('says how many stories were left out, and why', () => {
    expect(readCandidateLine({ candidate_count: 7, unreadable_left_out: 3 })).toBe(
      '7 stories from the last 48 hours reached the editor. 3 more were left out because their '
        + 'articles sit behind a paywall or a block on automated readers, so we cannot make a piece from them.',
    )
  })

  it('does not say "more" when nothing else reached the editor', () => {
    expect(readCandidateLine({ candidate_count: 0, unreadable_left_out: 1 })).toBe(
      '0 stories from the last 48 hours reached the editor. 1 was left out because its article sits '
        + 'behind a paywall or a block on automated readers, so we cannot make a piece from it.',
    )
  })

  it('reads exactly as before when nothing was left out', () => {
    expect(readCandidateLine({ candidate_count: 7 })).toBe('7 stories from the last 48 hours reached the editor.')
    expect(readCandidateLine({ candidate_count: 7, unreadable_left_out: 0 })).toBe(
      '7 stories from the last 48 hours reached the editor.',
    )
  })
})
