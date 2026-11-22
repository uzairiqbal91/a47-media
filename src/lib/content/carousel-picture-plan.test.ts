import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ call: vi.fn() }))
vi.mock('@/lib/ai/openrouter', async (original) => ({
  ...(await original<typeof import('@/lib/ai/openrouter')>()),
  callOpenRouterWithFinishReason: (...args: unknown[]) => mocks.call(...args),
}))

import { CAROUSEL_PICTURE_PLAN_TAG, planCarouselPictures } from '@/lib/content/carousel-picture-plan'
import { plannedPictureClosingNote } from '@/lib/content/carousel-ai-reference-prompt'

// The staging Nvidia test (22 Nov, Design 9): slides 2 and 3 both drew the Nvidia building, and slide 4's
// real photo showed it too.
const slides = [
  { position: 1, headline: 'Jensen Huang to step down as Nvidia CEO', body: 'The board accepted his resignation.' },
  { position: 2, headline: 'The board accepted the resignation', body: 'Nvidia confirmed it on Friday.' },
  { position: 3, headline: 'Colette Kress steps in', body: 'The CFO becomes interim chief executive.' },
  { position: 4, headline: 'The search begins', body: 'Nvidia is weighing inside and outside candidates.' },
]
const shown = [{ position: 4, shows: 'Representative photograph of Nvidia headquarters' }]

describe('ENG-2241 — each AI picture of a carousel gets its own subject, planned before painting', () => {
  const key = process.env.OPENROUTER_API_KEY
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.OPENROUTER_API_KEY = 'test'
  })
  afterEach(() => {
    if (key === undefined) delete process.env.OPENROUTER_API_KEY
    else process.env.OPENROUTER_API_KEY = key
  })

  it('plans one subject per asked slide from one tagged call, told what the real photos show', async () => {
    mocks.call.mockResolvedValueOnce({
      finishReason: 'stop',
      content: JSON.stringify({ slides: [
        { position: 2, subject: 'An empty Nvidia boardroom table with leather chairs' },
        { position: 3, subject: '  An Nvidia H100 GPU   close-up on a dark bench ' },
        { position: 4, subject: 'not asked: it has a real photo' },
      ] }),
    })
    const result = await planCarouselPictures({ articleTitle: 'Nvidia CEO steps down', slides, plan: [2, 3], shown })
    expect(result.status).toBe('planned')
    expect([...result.bySlide]).toEqual([
      [2, 'An empty Nvidia boardroom table with leather chairs'],
      [3, 'An Nvidia H100 GPU close-up on a dark bench'],
    ])
    const [system, prompt, options] = mocks.call.mock.calls[0]
    expect(system).toMatch(/never the same building, product, place or scene again/)
    expect(system).toMatch(/Never a person/)
    expect(prompt).toContain('ALREADY SHOWN: [{"position":4,"shows":"Representative photograph of Nvidia headquarters"}]')
    expect(prompt).toContain('TO PLAN: slides 2, 3')
    expect(options).toMatchObject({ tag: CAROUSEL_PICTURE_PLAN_TAG, responseFormat: { type: 'json_object' }, maxRetries: 0 })
  })

  it('gives the later of two slides planned the same words no subject, and drops empty or overlong ones', async () => {
    mocks.call.mockResolvedValueOnce({
      finishReason: 'stop',
      content: JSON.stringify({ slides: [
        { position: 2, subject: 'Nvidia headquarters exterior' },
        { position: 3, subject: 'nvidia headquarters EXTERIOR' },
        { position: 4, subject: '' },
        { position: 5, subject: 'x'.repeat(141) },
        { position: 2, subject: 'a second answer for slide 2' },
      ] }),
    })
    const result = await planCarouselPictures({ articleTitle: 't', slides, plan: [2, 3, 4, 5], shown: [] })
    expect([...result.bySlide]).toEqual([[2, 'Nvidia headquarters exterior']])
  })

  it('fails open: no key, an unfinished or unreadable reply, or an error plans nothing', async () => {
    delete process.env.OPENROUTER_API_KEY
    expect((await planCarouselPictures({ articleTitle: 't', slides, plan: [2, 3], shown })).status).toBe('skipped')
    process.env.OPENROUTER_API_KEY = 'test'
    expect((await planCarouselPictures({ articleTitle: 't', slides, plan: [], shown })).status).toBe('skipped')
    expect(mocks.call).not.toHaveBeenCalled()
    mocks.call.mockResolvedValueOnce({ finishReason: 'length', content: '{"slides":[' })
    mocks.call.mockResolvedValueOnce({ finishReason: 'stop', content: 'not json' })
    mocks.call.mockRejectedValueOnce(new Error('timeout'))
    for (let i = 0; i < 3; i++) {
      const result = await planCarouselPictures({ articleTitle: 't', slides, plan: [2, 3], shown })
      expect(result.status).toBe('failed')
      expect(result.bySlide.size).toBe(0)
    }
  })

  it('tells the painter its own subject and what the other slides show, as its last word', () => {
    const note = plannedPictureClosingNote('An Nvidia H100 GPU close-up', ['An empty Nvidia boardroom', 'Representative photograph of Nvidia headquarters', 'An empty Nvidia boardroom'])
    expect(note).toContain("THIS SLIDE'S PICTURE: where STYLE shows a picture, it shows An Nvidia H100 GPU close-up")
    expect(note).toContain('The other slides show An empty Nvidia boardroom; Representative photograph of Nvidia headquarters: this picture is none of those')
    expect(note).toMatch(/No people and no invented writing/)
    expect(plannedPictureClosingNote('A GPU', [])).not.toContain('The other slides show')
  })
})
