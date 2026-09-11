/**
 * ENG-599 (ENG-594 U5, the deferred half) — the beat filter.
 *
 * The stories below are REAL, from THR's `watched_story_leads` on 2026-09-11, against THR's real
 * film/TV beat. Four of seventeen were off-beat on a watch list of three film-trade accounts — the
 * tightest case there is.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  BEAT_FILTER_MAX_STORIES,
  filterStoriesToBeat,
  parseOnBeat,
} from '../watched-story-beat'
import type { UnreportedStory } from '../social-origin'

const BEAT = 'Film and TV business: box office, casting, streaming, production and awards.'

const story = (title: string): UnreportedStory => ({
  title,
  accounts: ['@deadline'],
  firstBy: '@deadline',
  topEngagement: 100,
  postUrl: `https://instagram.com/p/${title.slice(0, 8)}`,
  firstPostedAt: null,
})

/* Real captions. The first three are on beat, the last two are not. */
const REAL = [
  story('EXCLUSIVE: Asa Germann is set for the role of Angel in the new ‘X-Men’ movie from Marvel Studios'),
  story('‘Nobody Wants This’ Season 3 will release on Netflix on October 22'),
  story('#SaturdayNightLive has set a star-studded lineup of hosts and musical guests for its 52nd season'),
  story('HARRY STYLES STADIUM TOUR 2027'),
  story('#JenniferLawrence has joined Instagram, earning nearly 1 million followers in less than 24 hours'),
]

const answering = (onBeat: number[]) =>
  vi.fn(async () => JSON.stringify({ on_beat: onBeat }))

describe('filterStoriesToBeat', () => {
  it('drops the off-beat stories and reports how many', async () => {
    const call = answering([1, 2, 3])
    const result = await filterStoriesToBeat(REAL, BEAT, { call: call as never })

    expect(result.kept).toHaveLength(3)
    expect(result.droppedCount).toBe(2)
    expect(result.failedOpen).toBe(false)
    expect(result.kept.map((s) => s.title)).not.toContain('HARRY STYLES STADIUM TOUR 2027')
  })

  it('sends the beat and a NUMBERED list, and asks one question', async () => {
    const call = answering([1])
    await filterStoriesToBeat(REAL.slice(0, 2), BEAT, { call: call as never })

    const [system, user, options] = call.mock.calls[0] as unknown as [string, string, Record<string, unknown>]
    expect(user).toContain('1. EXCLUSIVE: Asa Germann')
    expect(user).toContain('2. ‘Nobody Wants This’')
    expect(user).toContain(BEAT)
    // Client-written text reaches this prompt, so it is delimited like every other such block.
    expect(user).toContain('<beat>')
    expect(user).toContain('<posts>')
    /**
     * ⚠ ONE, never zero. `maxRetries` is a TOTAL ATTEMPT COUNT in `callOpenRouterBase`
     * (`for (attempt = 0; attempt < maxRetries; attempt++)`), so 0 never calls the model.
     *
     * This shipped as 0 and production said `Failed API after 0 attempts` on the first run. The
     * fail-open path caught it and kept all 16 stories, so no client lost anything — but the filter
     * had silently never run, which is exactly what this assertion now prevents.
     */
    expect(options.maxRetries).toBe(1)
    expect(system).toMatch(/WHEN IN DOUBT, KEEP IT/)
  })

  it('⚠ tells the judge to judge the SUBJECT, not the vocabulary', () => {
    /**
     * The measured failure of the keyword pre-filter this ticket proposed: it dropped "Wizz Air is
     * set to return to both Dubai and Abu Dhabi" from a beat of "UAE expat life · daily logistics"
     * because the caption said Dubai and the beat said UAE. A beat is a set of topic LABELS; a
     * caption is a specific INSTANCE. The instruction has to say so.
     */
    const call = answering([1])
    return filterStoriesToBeat(REAL.slice(0, 1), BEAT, { call: call as never }).then(() => {
      const [system] = call.mock.calls[0] as unknown as [string]
      expect(system).toMatch(/Wizz Air/)
      expect(system).toMatch(/never the vocabulary/i)
    })
  })
})

describe('⚠ it fails OPEN — a broken judge never empties a client’s section', () => {
  it('keeps everything when the call throws', async () => {
    const call = vi.fn(async () => { throw new Error('timeout') })
    const result = await filterStoriesToBeat(REAL, BEAT, { call: call as never })

    expect(result.kept).toHaveLength(REAL.length)
    expect(result.droppedCount).toBe(0)
    expect(result.failedOpen).toBe(true)
  })

  it('keeps everything when the answer is unparseable', async () => {
    const call = vi.fn(async () => 'I think posts 1 and 2 are relevant.')
    const result = await filterStoriesToBeat(REAL, BEAT, { call: call as never })
    expect(result.kept).toHaveLength(REAL.length)
    expect(result.failedOpen).toBe(true)
  })

  it('⚠ keeps everything when the judge answers with an EMPTY list', async () => {
    /**
     * `[]` is not "drop them all". A model returning nothing on a list of real stories has failed to
     * answer, and acting on it would empty a client's section on a silent fault — the same shape as
     * reporting an outage as a quiet day, which the rest of this epic exists to prevent.
     */
    const call = answering([])
    const result = await filterStoriesToBeat(REAL, BEAT, { call: call as never })
    expect(result.kept).toHaveLength(REAL.length)
    expect(result.failedOpen).toBe(true)
  })

  it('asks nothing at all when the workspace has no beat yet', async () => {
    const call = vi.fn(async () => '{"on_beat":[1]}')
    for (const beat of [null, '', '   ']) {
      const result = await filterStoriesToBeat(REAL, beat, { call: call as never })
      expect(result.kept).toHaveLength(REAL.length)
    }
    expect(call).not.toHaveBeenCalled()
  })

  it('skips an absurd batch rather than making a broken morning expensive too', async () => {
    const many = Array.from({ length: BEAT_FILTER_MAX_STORIES + 1 }, (_, i) => story(`Story ${i}`))
    const call = vi.fn(async () => '{"on_beat":[1]}')
    const result = await filterStoriesToBeat(many, BEAT, { call: call as never })

    expect(call).not.toHaveBeenCalled()
    expect(result.kept).toHaveLength(many.length)
    expect(result.failedOpen).toBe(true)
  })
})

describe('parseOnBeat', () => {
  it('reads the object, and tolerates a fenced answer', () => {
    expect([...(parseOnBeat('{"on_beat":[1,3]}', 3) ?? [])]).toEqual([0, 2])
    expect([...(parseOnBeat('```json\n{"on_beat":[2]}\n```', 3) ?? [])]).toEqual([1])
  })

  it('discards a number it was never given', () => {
    // A hallucinated index must not shift the list: indices decide which story survives.
    expect([...(parseOnBeat('{"on_beat":[1,99,0,-2]}', 3) ?? [])]).toEqual([0])
  })

  it('returns null for anything it cannot use', () => {
    expect(parseOnBeat('not json', 3)).toBeNull()
    expect(parseOnBeat('{"other":[1]}', 3)).toBeNull()
    expect(parseOnBeat('{"on_beat":[]}', 3)).toBeNull()
    expect(parseOnBeat('{"on_beat":"1,2"}', 3)).toBeNull()
  })
})
