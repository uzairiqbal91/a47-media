/**
 * ENG-606 (ENG-594 U10 step 4) — the story your accounts had first, credited when the press
 * catches up.
 *
 * Andre's call, 2026-09-11: always credit, and watch for 3 days. The captions are real, from THR's
 * watched accounts on 2026-09-10.
 */
import { describe, expect, it } from 'vitest'

import {
  LEAD_WATCH_DAYS,
  headStartHours,
  resolveLeads,
  type StoryLead,
} from '../watched-story-leads'
// The display half lives with the card's other copy — a value import from this module into a
// client component drags the morning run's code into the browser bundle.
import { headStartLabel, headStartLine } from '@/components/workspace/today/today-copy'
import type { MorningCandidate } from '../morning-pack'

const NOW = new Date('2026-09-11T08:30:00.000Z')

const lead = (over: Partial<StoryLead> = {}): StoryLead => ({
  id: 'lead-1',
  title: 'Jenny Slate has been tapped as the female lead opposite Dylan O’Brien in the Hulu comedy pilot ‘Lex’',
  postUrl: 'https://www.instagram.com/p/DAbc123/',
  accounts: ['@deadline'],
  firstPostedAt: '2026-09-09T06:00:00.000Z',
  firstSeenAt: '2026-09-09T08:30:00.000Z',
  ...over,
})

const article = (over: Partial<MorningCandidate> = {}): MorningCandidate => ({
  id: 'c1',
  title: 'Jenny Slate joins Dylan O’Brien in Hulu comedy pilot Lex',
  summary: 'The pilot has cast Jenny Slate as the female lead opposite Dylan O’Brien, the studio confirmed.',
  publisher: 'Gulf News',
  url: 'https://gulfnews.com/entertainment/lex',
  tier: 'tier1',
  publishedAt: '2026-09-11T06:00:00.000Z',
  feedArticleId: null,
  ...over,
})

describe('headStartHours', () => {
  it('measures the client’s post against the ARTICLE, not against now', () => {
    /**
     * A story watched across a weekend would otherwise report the gap to this morning rather than
     * to the coverage — inflating a two-day lead into a four-day one.
     */
    expect(headStartHours(lead(), '2026-09-11T06:00:00.000Z', NOW)).toBe(48)
    // Same lead, same article, a `now` two days later. The answer must not move.
    expect(headStartHours(lead(), '2026-09-11T06:00:00.000Z', new Date('2026-09-13T08:30:00.000Z'))).toBe(48)
  })

  it('⚠ returns NULL when the article came first — we did not have it', () => {
    /**
     * The guard that matters more than the arithmetic. `sameStory` can match a story to an article
     * published BEFORE the post: a paper covers something, an account reposts it hours later.
     * Crediting that tells a client they broke a story they in fact followed, which is the worst
     * thing this feature could say.
     */
    expect(headStartHours(lead(), '2026-09-08T06:00:00.000Z', NOW)).toBeNull()
    // And a dead heat is not a head start either.
    expect(headStartHours(lead(), '2026-09-09T06:00:00.000Z', NOW)).toBeNull()
  })

  it('falls back to when WE saw it, never past it', () => {
    // No post time — our own sighting is the honest substitute, and it can only be later than the
    // post, so the fallback under-claims rather than over-claims.
    expect(headStartHours(lead({ firstPostedAt: null }), '2026-09-11T08:30:00.000Z', NOW)).toBe(48)
  })

  it('says nothing rather than guessing on an unreadable time', () => {
    expect(headStartHours(lead({ firstPostedAt: 'not a date', firstSeenAt: 'nor this' }), null, NOW)).toBeNull()
    expect(headStartHours(lead(), 'not a date', NOW)).toBeNull()
  })
})

describe('headStartLabel', () => {
  it('is exact under two days and coarse above', () => {
    expect(headStartLabel(1)).toBe('1 hour')
    expect(headStartLabel(15)).toBe('15 hours')
    expect(headStartLabel(47)).toBe('47 hours')
    expect(headStartLabel(48)).toBe('2 days')
    expect(headStartLabel(73)).toBe('3 days')
  })
})

describe('headStartLine', () => {
  it('leads with how many accounts had it, when several did', () => {
    expect(
      headStartLine({ accounts: ['@deadline', '@variety'], firstBy: '@deadline', hours: 48, publisher: 'Gulf News' }),
    ).toBe('2 of your accounts had this 2 days before Gulf News.')
  })

  it('names the account when only one had it', () => {
    // "1 of your accounts" reads as a shortfall; the handle is the stronger and truer sentence.
    expect(
      headStartLine({ accounts: ['@deadline'], firstBy: '@deadline', hours: 15, publisher: 'Khaleej Times' }),
    ).toBe('@deadline had this 15 hours before Khaleej Times.')
  })
})

describe('resolveLeads', () => {
  it('⚠ brings the story back as a NORMAL candidate, credited', () => {
    // The payoff of the whole unit: a story nobody had reported on Wednesday is an ordinary
    // makeable piece on Friday, and the card can say who had it first.
    const [resolved] = resolveLeads([lead()], [article()], NOW)

    expect(resolved.leadId).toBe('lead-1')
    expect(resolved.candidateId).toBe('c1')
    expect(resolved.headStart.hours).toBe(48)
    expect(resolved.headStart.publisher).toBe('Gulf News')
    expect(headStartLine(resolved.headStart)).toBe('@deadline had this 2 days before Gulf News.')
  })

  it('leaves an unrelated article alone', () => {
    const unrelated = article({
      id: 'c2',
      title: 'Petrol prices to rise across the UAE in October',
      summary: 'The fuel price committee announced the new rates for the coming month.',
    })
    expect(resolveLeads([lead()], [unrelated], NOW)).toEqual([])
  })

  it('closes the lead even when it earns no sentence', () => {
    /**
     * The press HAS covered the story, so it is no longer one nobody has reported and must leave
     * the section — whether or not we were first. It simply carries `hours: 0`, which the card
     * refuses to render.
     */
    const [resolved] = resolveLeads([lead()], [article({ publishedAt: '2026-09-08T06:00:00.000Z' })], NOW)

    expect(resolved).toBeDefined()
    expect(resolved.headStart.hours).toBe(0)
  })

  it('never lets one article credit two leads, or one lead claim two articles', () => {
    // Two credits on one story would render twice; one lead against two articles would pick an
    // arbitrary winner and the "before X" would name whichever came back first from the feed.
    const second = lead({ id: 'lead-2' })
    const resolved = resolveLeads([lead(), second], [article()], NOW)
    expect(resolved).toHaveLength(1)

    const twoArticles = resolveLeads([lead()], [article(), article({ id: 'c2' })], NOW)
    expect(twoArticles).toHaveLength(1)
  })

  it('handles an empty morning in both directions', () => {
    expect(resolveLeads([], [article()], NOW)).toEqual([])
    expect(resolveLeads([lead()], [], NOW)).toEqual([])
  })
})

describe('the watch window', () => {
  it('is three days, matching the not-a-repeat rule the gates already use', () => {
    expect(LEAD_WATCH_DAYS).toBe(3)
  })
})
