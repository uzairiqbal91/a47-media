/**
 * ENG-796 — the Jev shadow twins and the side-by-side report.
 *
 * The stories and pack are the real ones from the OpenRouter judges' own tests (THR's beat on
 * 2026-09-11, the Manchester derby on 2026-09-14), so a disagreement in these fixtures is one a
 * person can read.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { askSystemOne } from '@/lib/ai/typesafe'

import type { MorningCandidate } from '../morning-pack'
import type { UnreportedStory } from '../social-origin'
import type { BeatFilterResult } from '../watched-story-beat'
import {
  JEV_BEAT_TAG,
  JEV_MATCH_TAG,
  JEV_SHADOW_DEADLINE_MS,
  NO_MATCH_LABEL,
  buildJevShadowReport,
  jevBeatTwin,
  jevMatchTwin,
  runJevShadow,
} from '../watched-story-jev'
import type { StoryMatchResult } from '../watched-story-match'

type Ask = typeof askSystemOne
type AskArgs = Parameters<Ask>[0]
type AskResult = Awaited<ReturnType<Ask>>

const BEAT = 'Film and TV business: box office, casting, streaming, production and awards.'

const story = (title: string, firstBy = '@deadline'): UnreportedStory => ({
  title,
  accounts: [firstBy],
  firstBy,
  topEngagement: 100,
  postUrl: `https://instagram.com/p/${title.slice(0, 8)}`,
  firstPostedAt: null,
})

const candidate = (id: string, title: string, publisher = 'The Guardian'): MorningCandidate => ({
  id,
  title,
  summary: '',
  publisher,
  url: `https://www.theguardian.com/${id}`,
  tier: 'tier1',
  publishedAt: '2026-09-14T16:30:00.000Z',
  feedArticleId: null,
})

const STORIES = [
  story('EXCLUSIVE: Asa Germann is set for the role of Angel in the new ‘X-Men’ movie from Marvel Studios'),
  story('HARRY STYLES STADIUM TOUR 2027'),
  story('The moment that won the derby 🤩🩵', '@premierleague'),
]
const PACK = [
  candidate('c1', 'Revolut confirms data breach after government email scam', 'Finextra'),
  candidate('c2', 'Manchester United 0-1 Manchester City: Premier League – as it happened'),
]

/** A fake vendor: answers every `post_i` from the tables given, and records what it was asked. */
function answering(input: { nouls?: number[]; choices?: Array<{ choice: string; p: number; confidence?: number }> }) {
  const ask = vi.fn(async (args: AskArgs): Promise<AskResult> => ({
    model: 'jev-1.13.0',
    inputTokens: 1234,
    durationMs: 812.4,
    noul: (id) => {
      const i = Number(id.replace('post_', ''))
      const p = input.nouls?.[i]
      if (p === undefined) throw new Error(`no noul for ${id}`)
      return p
    },
    choice: (id) => {
      const i = Number(id.replace('post_', ''))
      const a = input.choices?.[i]
      if (!a) throw new Error(`no choice for ${id}`)
      return { type: 'choice', choice: a.choice, probabilities: { [a.choice]: a.p }, confidence: a.confidence ?? 0.9 }
    },
    score: () => { throw new Error('unused') },
  }))
  return ask as unknown as Ask & typeof ask
}

afterEach(() => {
  delete process.env.TYPESAFE_API_KEY
})

describe('jevBeatTwin', () => {
  it('asks one noul per post over { beat, posts }, tagged apart from the OpenRouter judge', async () => {
    const ask = answering({ nouls: [0.97, 0.08, 0.31] })
    const twin = await jevBeatTwin(STORIES, BEAT, { ask })

    expect(twin.status).toBe('answered')
    expect(twin.onBeat).toEqual([0.97, 0.08, 0.31])
    expect(twin.durationMs).toBe(812)
    expect(twin.inputTokens).toBe(1234)

    const [args] = ask.mock.calls[0] as unknown as [AskArgs]
    expect(args.tag).toBe(JEV_BEAT_TAG)
    expect(args.timeoutMs).toBe(JEV_SHADOW_DEADLINE_MS)
    expect(args.state).toEqual({
      beat: BEAT,
      posts: STORIES.map((s) => ({ account: s.firstBy, text: s.title })),
    })
    expect(Object.keys(args.questions)).toEqual(['post_0', 'post_1', 'post_2'])
    const q = args.questions.post_1
    expect(q.type).toBe('noul')
    // Each question points at its own row of the state, by path, as the docs say to write them.
    expect(q.instructions).toContain('`posts[1].text`')
    expect(q.instructions).toContain('`beat`')
  })

  it('has nothing to ask without a beat or without stories', async () => {
    const ask = answering({ nouls: [1] })
    expect(await jevBeatTwin(STORIES, '  ', { ask })).toEqual({ status: 'nothing_to_ask' })
    expect(await jevBeatTwin([], BEAT, { ask })).toEqual({ status: 'nothing_to_ask' })
    expect(ask).not.toHaveBeenCalled()
  })

  it('reports no_key without calling anything when the vendor is not configured', async () => {
    delete process.env.TYPESAFE_API_KEY
    expect(await jevBeatTwin(STORIES, BEAT)).toEqual({ status: 'no_key' })
  })

  it('turns a vendor throw into error and a timeout into timeout — never a rejection', async () => {
    const boom = vi.fn(async () => { throw new Error('TypeSafe API error: 503') }) as unknown as Ask
    expect(await jevBeatTwin(STORIES, BEAT, { ask: boom })).toEqual({ status: 'error', error: 'TypeSafe API error: 503' })

    const slow = vi.fn(async () => {
      const e = new Error('The operation was aborted due to timeout')
      e.name = 'TimeoutError'
      throw e
    }) as unknown as Ask
    expect((await jevBeatTwin(STORIES, BEAT, { ask: slow })).status).toBe('timeout')
  })
})

describe('jevMatchTwin', () => {
  it('asks one choice per post over the pack ids plus none, with the headlines in the state', async () => {
    const ask = answering({ choices: [{ choice: NO_MATCH_LABEL, p: 0.9 }, { choice: NO_MATCH_LABEL, p: 0.8 }, { choice: 'c2', p: 0.85, confidence: 0.8 }] })
    const twin = await jevMatchTwin(STORIES, PACK, { ask })

    expect(twin.status).toBe('answered')
    expect(twin.matches).toEqual([
      { choice: 'none', p: 0.9, confidence: 0.9 },
      { choice: 'none', p: 0.8, confidence: 0.9 },
      { choice: 'c2', p: 0.85, confidence: 0.8 },
    ])

    const [args] = ask.mock.calls[0] as unknown as [AskArgs]
    expect(args.tag).toBe(JEV_MATCH_TAG)
    expect(args.state).toEqual({
      posts: STORIES.map((s) => ({ account: s.firstBy, text: s.title })),
      headlines: [
        { id: 'c1', title: PACK[0].title, publisher: 'Finextra' },
        { id: 'c2', title: PACK[1].title, publisher: 'The Guardian' },
      ],
    })
    const q = args.questions.post_2
    expect(q.type).toBe('choice')
    if (q.type !== 'choice') throw new Error('unreachable')
    // Ids are the labels; only `none` carries a description, the headlines live in the state.
    expect(Object.keys(q.criteria)).toEqual(['c1', 'c2', NO_MATCH_LABEL])
    expect(q.criteria.c1).toBeNull()
    expect(q.criteria[NO_MATCH_LABEL]).toContain('same event')
    expect(JSON.stringify(q.instructions)).toContain('`posts[2].account`')
  })

  it('has nothing to ask with no stories or an empty pack', async () => {
    const ask = answering({ choices: [] })
    expect(await jevMatchTwin([], PACK, { ask })).toEqual({ status: 'nothing_to_ask' })
    expect(await jevMatchTwin(STORIES, [], { ask })).toEqual({ status: 'nothing_to_ask' })
    expect(ask).not.toHaveBeenCalled()
  })
})

describe('buildJevShadowReport', () => {
  const openrouterBeat = (kept: UnreportedStory[], failedOpen = false): BeatFilterResult => ({
    kept,
    droppedCount: STORIES.length - kept.length,
    failedOpen,
  })
  const openrouterMatch = (matched: Array<[number, string]>, failedOpen = false): StoryMatchResult => ({
    matched: new Map(matched),
    failedOpen,
  })

  it('counts agreement at the midpoint and lists each disagreement with both verdicts', () => {
    const report = buildJevShadowReport({
      stories: STORIES,
      candidates: PACK,
      // OpenRouter kept the X-Men post and the derby, dropped Harry Styles.
      openrouterBeat: openrouterBeat([STORIES[0], STORIES[2]]),
      // OpenRouter matched the derby post to c2.
      openrouterMatch: openrouterMatch([[2, 'c2']]),
      jev: {
        // Jev agrees on X-Men and Harry Styles, disagrees on the derby (off a film beat).
        beat: { status: 'answered', onBeat: [0.97, 0.08, 0.31], durationMs: 812, inputTokens: 1234 },
        // Jev agrees on c2 for the derby, and would ALSO match Harry Styles to c1 — a disagreement.
        match: { status: 'answered', matches: [{ choice: 'none', p: 0.9, confidence: 0.9 }, { choice: 'c1', p: 0.55, confidence: 0.4 }, { choice: 'c2', p: 0.85, confidence: 0.8 }], durationMs: 640, inputTokens: 2001 },
      },
      now: new Date('2026-09-22T04:30:00.000Z'),
    })

    expect(report.at).toBe('2026-09-22T04:30:00.000Z')
    expect(report.beat).toEqual({
      status: 'answered',
      stories: 3,
      openrouterFailedOpen: false,
      durationMs: 812,
      inputTokens: 1234,
      agree: 2,
      disagree: [{ i: 2, title: 'The moment that won the derby 🤩🩵', openrouter: 'kept', jev: 0.31 }],
    })
    expect(report.match).toEqual({
      status: 'answered',
      stories: 3,
      candidates: 2,
      openrouterFailedOpen: false,
      durationMs: 640,
      inputTokens: 2001,
      agree: 2,
      disagree: [{ i: 1, title: 'HARRY STYLES STADIUM TOUR 2027', openrouter: null, jev: 'c1', p: 0.55, confidence: 0.4 }],
    })
  })

  it('compares nothing against a judge that failed open — a non-answer cannot agree', () => {
    const report = buildJevShadowReport({
      stories: STORIES,
      candidates: PACK,
      openrouterBeat: openrouterBeat(STORIES, true),
      openrouterMatch: openrouterMatch([], true),
      jev: {
        beat: { status: 'answered', onBeat: [0.97, 0.08, 0.31] },
        match: { status: 'answered', matches: [{ choice: 'none', p: 0.9, confidence: 0.9 }, { choice: 'none', p: 0.9, confidence: 0.9 }, { choice: 'c2', p: 0.85, confidence: 0.8 }] },
      },
    })
    expect(report.beat.openrouterFailedOpen).toBe(true)
    expect(report.beat.agree).toBeUndefined()
    expect(report.match.agree).toBeUndefined()
  })

  it('carries a twin that did not answer as its status and reason, with no counts', () => {
    const report = buildJevShadowReport({
      stories: STORIES,
      candidates: PACK,
      openrouterBeat: openrouterBeat(STORIES),
      openrouterMatch: openrouterMatch([]),
      jev: { beat: { status: 'no_key' }, match: { status: 'timeout', error: 'The operation was aborted due to timeout' } },
    })
    expect(report.beat).toEqual({ status: 'no_key', stories: 3, openrouterFailedOpen: false })
    expect(report.match).toEqual({ status: 'timeout', stories: 3, candidates: 2, openrouterFailedOpen: false, error: 'The operation was aborted due to timeout' })
  })
})

describe('runJevShadow', () => {
  it('runs both twins and returns both, whatever each one did', async () => {
    const ask = answering({ nouls: [0.9, 0.1, 0.5], choices: [{ choice: 'none', p: 1 }, { choice: 'none', p: 1 }, { choice: 'c2', p: 0.7 }] })
    const shadow = await runJevShadow({ stories: STORIES, beat: BEAT, candidates: PACK, deps: { ask } })
    expect(shadow.beat.status).toBe('answered')
    expect(shadow.match.status).toBe('answered')
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('is one `if` without a key: both twins report no_key and nothing is called', async () => {
    delete process.env.TYPESAFE_API_KEY
    const shadow = await runJevShadow({ stories: STORIES, beat: BEAT, candidates: PACK })
    expect(shadow).toEqual({ beat: { status: 'no_key' }, match: { status: 'no_key' } })
  })
})
