import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ call: vi.fn() }))
vi.mock('@/lib/ai/openrouter', async (original) => ({
  ...(await original<typeof import('@/lib/ai/openrouter')>()),
  callOpenRouterWithFinishReason: (...args: unknown[]) => mocks.call(...args),
}))

import {
  CAROUSEL_PICTURE_BRIEF_TAG,
  cleanBriefQuery,
  nameInStory,
  planCarouselPictureBriefs,
  readPictureBriefs,
} from '@/lib/content/carousel-picture-brief'
import { checkPictureBrief } from '@/lib/content/carousel-picture-eval'

const slides = [
  { position: 1, headline: 'A 44-year-old Bengali disco song finds new listeners in GTA 6', body: "Rupa Biswas Sen's Aaj Shanibar is playing inside the game." },
  { position: 2, headline: 'Disco meets the sarod', body: 'The track brings disco and funk together with the sarod.' },
  { position: 3, headline: 'Sen welcomes a younger audience', body: 'Sen said the response was overwhelming.' },
  { position: 4, headline: 'Your turn to pick the soundtrack', body: 'Tell us below' },
]
const story = slides.map((slide) => `${slide.headline} ${slide.body}`).join(' ')

describe('ENG-2443 — a picture brief for every slide', () => {
  it('keeps only people the story names: the whole name, or a long last name standing alone', () => {
    expect(nameInStory('Rupa Biswas Sen', story)).toBe(true)
    expect(nameInStory('MS Dhoni', 'Watching Dhoni bat in Bangladesh')).toBe(true)
    expect(nameInStory('Aashish Khan', story)).toBe(false)
    // A short last name must stand as the whole name: "Sen" alone could be anyone's.
    expect(nameInStory('Amartya Sen', story)).toBe(false)
  })

  it('cleans searches to 2–8 plain words', () => {
    expect(cleanBriefQuery('  "GTA 6" gameplay screenshot! ')).toBe('GTA 6 gameplay screenshot')
    expect(cleanBriefQuery('Dhoni')).toBeNull()
    expect(cleanBriefQuery('one two three four five six seven eight nine')).toBeNull()
  })

  it('reads a reply: unknown slides dropped, outside names removed, end cards emptied, repeats marked, a bare list accepted', () => {
    const briefs = readPictureBriefs([
      { position: 1, kind: 'PERSON', subject: 'Rupa Biswas Sen', people: ['Rupa Biswas Sen'], occasion: null, occasionRequired: true, queries: ['Rupa Biswas Sen portrait', 'x'] },
      { position: 2, kind: 'person', subject: 'Aashish Khan playing the sarod', people: ['Aashish Khan'], queries: ['Aashish Khan sarod'] },
      { position: 3, kind: 'person', subject: 'rupa biswas sen', people: ['Rupa Biswas Sen'], occasion: 'this week', occasionRequired: true, queries: [] },
      { position: 4, kind: 'none', subject: null, people: ['Rupa Biswas Sen'], queries: ['follow us'] },
      { position: 9, kind: 'person', subject: 'not asked' },
    ], slides, story)
    expect(briefs.map((brief) => brief.position)).toEqual([1, 2, 3, 4])
    expect(briefs[0]).toMatchObject({ kind: 'person', people: ['Rupa Biswas Sen'], occasion: null, occasionRequired: false, queries: ['Rupa Biswas Sen portrait'] })
    // The model's own musician is not the story's: the slide is a scene of the sarod being played.
    expect(briefs[1]).toMatchObject({ kind: 'scene', people: [] })
    expect(briefs[2]).toMatchObject({ occasion: 'this week', occasionRequired: true, repeatOf: 1 })
    expect(briefs[3]).toMatchObject({ kind: 'none', subject: '', people: [], queries: [], occasion: null })
  })

  it('says which field was wrong when the reply is not a brief', () => {
    expect(() => readPictureBriefs({ slides: [{ position: 'one' }] }, slides, story)).toThrow(/slides\.0\.position/)
  })

  it('checks a brief against the test set the way the eval script does', () => {
    const [brief] = readPictureBriefs([{ position: 2, kind: 'object', subject: 'a phone mast', queries: ['radio tower'] }], slides, story)
    expect(checkPictureBrief(brief, { kinds: ['scene'], subjectHasAny: ['sarod'], subjectHasNone: ['mast'] })).toEqual([
      'kind "object", expected scene',
      'subject mentions none of sarod',
      'subject is a stand-in ("mast")',
    ])
    expect(checkPictureBrief(undefined, {})).toEqual(['no brief for this slide'])
  })

  describe('the model call', () => {
    const key = process.env.OPENROUTER_API_KEY
    beforeEach(() => {
      vi.clearAllMocks()
      process.env.OPENROUTER_API_KEY = 'test'
    })
    afterEach(() => {
      if (key === undefined) delete process.env.OPENROUTER_API_KEY
      else process.env.OPENROUTER_API_KEY = key
    })

    it('sends the story, its sources and every slide in one tagged call', async () => {
      mocks.call.mockResolvedValueOnce({ finishReason: 'stop', content: JSON.stringify({ slides: [{ position: 1, kind: 'person', subject: 'Rupa Biswas Sen', people: ['Rupa Biswas Sen'], queries: ['Rupa Biswas Sen portrait'] }] }) })
      const result = await planCarouselPictureBriefs({ articleTitle: 'Bengali disco hit in GTA 6', slides, sources: [{ title: 'Gulf News story', url: 'https://gulfnews.com/x' }] })
      expect(result.status).toBe('completed')
      expect(result.briefs).toHaveLength(1)
      const [, prompt, options] = mocks.call.mock.calls[0] as [string, string, { tag: string }]
      expect(options.tag).toBe(CAROUSEL_PICTURE_BRIEF_TAG)
      expect(prompt).toContain('Gulf News story (https://gulfnews.com/x)')
      expect(prompt).toContain('Disco meets the sarod')
    })

    it('fails open: no key, a cut-off reply or an unreadable one give no briefs', async () => {
      delete process.env.OPENROUTER_API_KEY
      expect(await planCarouselPictureBriefs({ articleTitle: 't', slides })).toMatchObject({ status: 'skipped', briefs: [] })
      process.env.OPENROUTER_API_KEY = 'test'
      mocks.call.mockResolvedValueOnce({ finishReason: 'length', content: '{' })
      expect(await planCarouselPictureBriefs({ articleTitle: 't', slides })).toMatchObject({ status: 'failed', briefs: [] })
      mocks.call.mockRejectedValueOnce(new Error('timeout'))
      expect(await planCarouselPictureBriefs({ articleTitle: 't', slides })).toMatchObject({ status: 'failed', error: 'timeout' })
      expect(await planCarouselPictureBriefs({ articleTitle: 't', slides: [] })).toMatchObject({ status: 'skipped' })
    })
  })
})
