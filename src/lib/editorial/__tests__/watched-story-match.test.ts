/**
 * ENG-643 (U5, step 1) — the meaning judge.
 *
 * The posts and the headline are REAL, from Fintech Futures' first morning on 2026-09-14: eight
 * @premierleague derby posts and The Guardian's match report, none of which shared a word.
 */
import { describe, expect, it, vi } from 'vitest'

import type { MorningCandidate } from '../morning-pack'
import type { UnreportedStory } from '../social-origin'
import {
  STORY_MATCH_MAX_STORIES,
  matchStoriesToPack,
  parseSameStory,
} from '../watched-story-match'

const story = (title: string, firstBy = '@premierleague'): UnreportedStory => ({
  title,
  accounts: [firstBy],
  firstBy,
  topEngagement: 390_000,
  postUrl: `https://instagram.com/p/${title.slice(0, 6)}`,
  firstPostedAt: '2026-09-14T14:10:00.000Z',
})

const candidate = (id: string, title: string, publisher = 'The Guardian — Premier League'): MorningCandidate => ({
  id,
  title,
  summary: '',
  publisher,
  url: `https://www.theguardian.com/${id}`,
  tier: 'tier1',
  publishedAt: '2026-09-14T16:30:00.000Z',
  feedArticleId: null,
})

const DERBY = [
  story('The moment that won the derby 🤩🩵'),
  story("Don't mind us, @erling 😂"),
  story('A rare Old Trafford occurrence 😮'),
]
const PACK = [
  candidate('c1', 'Revolut confirms data breach after government email scam', 'Finextra'),
  candidate('c2', 'Manchester United 0-1 Manchester City: Premier League – as it happened'),
  candidate('c3', 'Premier League top scorers 2026-27: who is leading the race for the Golden Boot?'),
]

const answering = (same: Record<string, string>) => vi.fn(async () => JSON.stringify({ same }))

describe('matchStoriesToPack', () => {
  it('⚠ the derby: three captions with no headline word match the match report, by meaning', async () => {
    const call = answering({ '1': 'c2', '2': 'c2', '3': 'c2' })
    const result = await matchStoriesToPack(DERBY, PACK, { call })
    expect(result.failedOpen).toBe(false)
    // One candidate takes one story — the judge's first — the same rule as the word match.
    expect([...result.matched.entries()]).toEqual([[0, 'c2']])
  })

  it('sends the posts WITH their accounts and the pack\'s headlines with their ids, wrapped', async () => {
    const call = answering({})
    await matchStoriesToPack(DERBY, PACK, { call })
    const [system, user, options] = call.mock.calls[0] as unknown as [string, string, Record<string, unknown>]
    expect(system).toMatch(/SAME EVENT/)
    expect(user).toContain('1. @premierleague: The moment that won the derby')
    expect(user).toContain('[c2] Manchester United 0-1 Manchester City')
    expect(user).toMatch(/<posts>[\s\S]*<\/posts>/)
    expect(user).toMatch(/<pack>[\s\S]*<\/pack>/)
    expect(options).toMatchObject({ temperature: 0, maxRetries: 1, tag: 'editorial.story-match' })
  })

  it('⚠ fails OPEN as "matched nothing" — a throw, prose, or an id the pack does not have', async () => {
    const thrown = await matchStoriesToPack(DERBY, PACK, { call: vi.fn(async () => { throw new Error('502') }) })
    expect(thrown).toEqual({ matched: new Map(), failedOpen: true })

    const prose = await matchStoriesToPack(DERBY, PACK, { call: vi.fn(async () => 'I think the first one.') })
    expect(prose).toEqual({ matched: new Map(), failedOpen: true })

    const invented = await matchStoriesToPack(DERBY, PACK, { call: answering({ '1': 'c99', '2': 'c2', '9': 'c1' }) })
    expect(invented.failedOpen).toBe(false)
    expect([...invented.matched.entries()]).toEqual([[1, 'c2']])
  })

  it('an empty answer is an answer: nothing matched, nothing failed', async () => {
    const result = await matchStoriesToPack(DERBY, PACK, { call: answering({}) })
    expect(result).toEqual({ matched: new Map(), failedOpen: false })
  })

  it('never calls the model with nothing to compare, and refuses a runaway list', async () => {
    const call = answering({ '1': 'c1' })
    expect(await matchStoriesToPack([], PACK, { call })).toEqual({ matched: new Map(), failedOpen: false })
    expect(await matchStoriesToPack(DERBY, [], { call })).toEqual({ matched: new Map(), failedOpen: false })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const many = Array.from({ length: STORY_MATCH_MAX_STORIES + 1 }, (_, i) => story(`post ${i}`))
    expect(await matchStoriesToPack(many, PACK, { call })).toEqual({ matched: new Map(), failedOpen: true })
    warn.mockRestore()
    expect(call).not.toHaveBeenCalled()
  })
})

describe('parseSameStory', () => {
  const ids = new Set(['c1', 'c2'])

  it('reads the map, drops what the pack does not admit, gives a twice-claimed candidate to the lower post number', () => {
    // Integer-like keys iterate in ascending order whatever the judge wrote: post 1 outranks post 2.
    expect(parseSameStory('{"same": {"2": "c1", "1": "c1", "3": "c2"}}', 3, ids)).toEqual(new Map([[0, 'c1'], [2, 'c2']]))
    expect(parseSameStory('```json\n{"same": {"1": " c2 "}}\n```', 3, ids)).toEqual(new Map([[0, 'c2']]))
    expect(parseSameStory('{"same": {"0": "c1", "4": "c2", "x": "c1"}}', 3, ids)).toEqual(new Map())
  })

  it('null for anything that is not the shape asked for', () => {
    expect(parseSameStory('nope', 3, ids)).toBeNull()
    expect(parseSameStory('{"on_beat": [1]}', 3, ids)).toBeNull()
    expect(parseSameStory('{"same": [1, 2]}', 3, ids)).toBeNull()
  })
})
