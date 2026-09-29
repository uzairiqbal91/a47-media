/**
 * ENG-889 — the deck's one entity-classifier call: its answer, and every way it can fail to have one.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { classifyCarouselEntities } from '../carousel-entity-classifier'

const reply = (content: string, finishReason = 'stop') => ({ content, finishReason, model: 'google/gemini-3.6-flash', usage: {} })
const STORY = { articleTitle: 'Pakistan level the series', articleSummary: 'Shaheen Afridi took five wickets in Abu Dhabi.' }

afterEach(() => vi.unstubAllEnvs())

describe('classifyCarouselEntities', () => {
  it('files each asked phrase under its key, and ignores phrases and kinds it did not ask for', async () => {
    const call = vi.fn().mockResolvedValue(reply(JSON.stringify({
      entities: [
        { phrase: 'Shaheen Afridi', kind: 'person' },
        { phrase: 'Abu Dhabi', kind: 'place' },
        { phrase: 'Pakistan Cricket Board', kind: 'Organisation' },
        { phrase: 'Prayer Times', kind: 'other' },
        { phrase: 'Someone Else', kind: 'person' },
        { phrase: 'Recep Tayyip Erdogan', kind: 'politician' },
      ],
    })))
    const result = await classifyCarouselEntities({
      ...STORY,
      phrases: ['Shaheen Afridi', 'Abu Dhabi', 'Pakistan Cricket Board', 'Prayer Times', 'Recep Tayyip Erdogan'],
      call,
    })
    expect(result).toEqual({
      status: 'classified',
      kinds: { 'shaheen afridi': 'person', 'abu dhabi': 'place', 'pakistan cricket board': 'organization', 'prayer times': 'other' },
    })
    const [system, user, options] = call.mock.calls[0] as [string, string, Record<string, unknown>]
    expect(system).toContain('"unsure"')
    expect(user).toContain('1. Shaheen Afridi')
    expect(user).toContain('Story summary: Shaheen Afridi took five wickets in Abu Dhabi.')
    expect(options).toMatchObject({ temperature: 0, maxRetries: 1, responseFormat: { type: 'json_object' }, tag: 'carousel.entity-classifier' })
    // Round 3 — at most 10 s: past that the render goes on with the word lists.
    expect(options.timeout).toBe(10_000)
  })

  it('round 3 — too close to the caller\'s deadline it asks nothing, and the word lists answer', async () => {
    const call = vi.fn().mockResolvedValue(reply(JSON.stringify({ entities: [] })))
    const now = 1_000_000
    expect(await classifyCarouselEntities({ ...STORY, phrases: ['Shaheen Afridi'], call, deadlineAt: now + 60_000, now }))
      .toEqual({ status: 'unavailable', reason: 'too close to the render deadline to ask' })
    expect(call).not.toHaveBeenCalled()
    await classifyCarouselEntities({ ...STORY, phrases: ['Shaheen Afridi'], call, deadlineAt: now + 300_000, now })
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('asks nothing when there is nothing to classify', async () => {
    const call = vi.fn()
    expect(await classifyCarouselEntities({ ...STORY, phrases: [], call })).toEqual({ status: 'classified', kinds: {} })
    expect(call).not.toHaveBeenCalled()
  })

  it('is unavailable — never a guess — without a key, on a throw, a truncated reply or unreadable JSON', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', '')
    expect(await classifyCarouselEntities({ ...STORY, phrases: ['Shaheen Afridi'] })).toMatchObject({ status: 'unavailable' })
    const phrases = ['Shaheen Afridi']
    expect(await classifyCarouselEntities({ ...STORY, phrases, call: vi.fn().mockRejectedValue(new Error('timeout')) }))
      .toEqual({ status: 'unavailable', reason: 'timeout' })
    expect(await classifyCarouselEntities({ ...STORY, phrases, call: vi.fn().mockResolvedValue(reply('{"entities": [', 'length')) }))
      .toMatchObject({ status: 'unavailable', reason: expect.stringContaining('token cap') })
    expect(await classifyCarouselEntities({ ...STORY, phrases, call: vi.fn().mockResolvedValue(reply('Shaheen is a person.')) }))
      .toMatchObject({ status: 'unavailable', reason: expect.stringContaining('invalid JSON') })
  })
})
