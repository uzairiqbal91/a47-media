import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ call: vi.fn() }))
vi.mock('@/lib/ai/openrouter', async (original) => ({
  ...(await original<typeof import('@/lib/ai/openrouter')>()),
  callOpenRouterWithFinishReason: (...args: unknown[]) => mocks.call(...args),
}))

import { brandDeckCompanies, CAROUSEL_PICTURE_PLAN_TAG, planCarouselPictures, rivalNameWords, sameMainThing } from '@/lib/content/carousel-picture-plan'
import { copiedWork, showsCopyOfAWork, subjectIsMadeUpArtwork, subjectShowsPeople, worksNamedIn } from '@/lib/content/no-photo-picture-subject'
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
    expect(system).toMatch(/Every picture has one MAIN THING\. No two slides, planned or ALREADY SHOWN, share it/)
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
    mocks.call.mockRejectedValueOnce(new Error('timeout'))
    for (let i = 0; i < 2; i++) {
      const result = await planCarouselPictures({ articleTitle: 't', slides, plan: [2, 3], shown })
      expect(result.status).toBe('failed')
      expect(result.bySlide.size).toBe(0)
    }
    expect(mocks.call).toHaveBeenCalledTimes(4)
  })

  const reply = (rows: Array<{ position: number; subject: string; main?: string }>, shownMains: Array<{ position: number; main: string }> = []) => ({
    finishReason: 'stop', content: JSON.stringify({ shown: shownMains, slides: rows }),
  })

  it('a call that fails is asked once more', async () => {
    mocks.call.mockResolvedValueOnce({ finishReason: 'stop', content: 'not json' })
    mocks.call.mockResolvedValueOnce(reply([{ position: 2, subject: 'An empty boardroom', main: 'boardroom' }]))
    const result = await planCarouselPictures({ articleTitle: 't', slides, plan: [2], shown })
    expect([...result.bySlide]).toEqual([[2, 'An empty boardroom']])
    expect(mocks.call).toHaveBeenCalledTimes(2)
  })

  it('production 613dc514 — a call that hangs is asked again beside it after 5 s, and the first reply back is the plan', async () => {
    vi.useFakeTimers()
    try {
      mocks.call.mockImplementationOnce(() => new Promise(() => {}))
      mocks.call.mockResolvedValueOnce(reply([{ position: 2, subject: 'An empty boardroom', main: 'boardroom' }]))
      const pending = planCarouselPictures({ articleTitle: 't', slides, plan: [2], shown, timeoutMs: 9_000 })
      await vi.advanceTimersByTimeAsync(4_900)
      expect(mocks.call).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(200)
      const result = await pending
      expect([...result.bySlide]).toEqual([[2, 'An empty boardroom']])
      expect(result.ms).toBeLessThan(9_000)
      // Both asks end by the plan's own deadline, so the slides' wait is never outlived.
      expect((mocks.call.mock.calls[1][2] as { timeout: number }).timeout).toBeLessThanOrEqual(4_000)
    } finally {
      vi.useRealTimers()
    }
  })

  it('production 21d96d02, dded9f52 — a subject sharing another slide\'s main thing (a real photo\'s, or an earlier slide\'s) is planned again, told what it clashed with', async () => {
    mocks.call.mockResolvedValueOnce(reply([
      { position: 2, subject: 'A precision scale weighing a gold bar', main: 'gold bar' },
      { position: 3, subject: 'A modern smartphone on a wooden table', main: 'phone' },
      { position: 5, subject: 'A smartphone side edge showing its buttons', main: 'phone' },
    ], [{ position: 4, main: 'gold bars' }, { position: 9, main: 'never shown' }]))
    mocks.call.mockResolvedValueOnce(reply([
      { position: 2, subject: 'A brass jeweller balance', main: 'balance scale' },
      { position: 5, subject: 'A SIM card tray pulled open', main: 'SIM tray' },
      { position: 3, subject: 'not asked again', main: 'x' },
    ]))
    const result = await planCarouselPictures({ articleTitle: 't', slides, plan: [2, 3, 5], shown: [{ position: 4, shows: 'Gold ingots' }] })
    expect([...result.bySlide].sort((a, b) => a[0] - b[0])).toEqual([
      [2, 'A brass jeweller balance'], [3, 'A modern smartphone on a wooden table'], [5, 'A SIM card tray pulled open'],
    ])
    expect(result).toMatchObject({ clashed: 2, replanned: 2 })
    const again = mocks.call.mock.calls[1][1] as string
    expect(again).toContain('TO PLAN: slides 2, 5')
    expect(again).toContain('"A modern smartphone on a wooden table"')
    expect(again).toContain('slide 2: A precision scale weighing a gold bar; slide 5: A smartphone side edge showing its buttons')
  })

  it('a subject that is mostly writing ("a desk calendar open to January") is planned again, never taken over a thing', async () => {
    mocks.call.mockResolvedValueOnce(reply([{ position: 2, subject: 'A desk calendar open to January', main: 'calendar' }, { position: 3, subject: 'A brass door handle', main: 'door handle' }]))
    mocks.call.mockResolvedValueOnce(reply([{ position: 2, subject: 'A pair of folded sunglasses', main: 'sunglasses' }]))
    expect([...(await planCarouselPictures({ articleTitle: 't', slides, plan: [2, 3], shown: [] })).bySlide]).toEqual([[2, 'A pair of folded sunglasses'], [3, 'A brass door handle']])
  })

  const disco = [
    { position: 1, headline: 'A Bengali disco song finds new listeners', body: '' },
    { position: 2, headline: 'Meet Aaj Shanibar', body: 'Rupa Biswas Sen recorded the song for her 1982 album Disco Jazz.' },
    { position: 3, headline: 'Novel Melayu Salina kembali', body: 'Karya A. Samad Said dicetak semula.' },
  ]
  const workReply = (works: string[], rows: Array<{ position: number; subject: string; main?: string; copy_of?: unknown }>) => ({
    finishReason: 'stop', model: 'stub', content: JSON.stringify({ shown: [], own: '', rivals: [], works, slides: rows }),
  })

  it('ENG-2346 — a work, its cover or a copy of it is planned again, by what the planner says it is, in any language', async () => {
    mocks.call.mockResolvedValueOnce(workReply(['Disco Jazz', 'Salina'], [
      { position: 2, subject: 'The 1982 Disco Jazz album cover by Rupa Biswas Sen', main: 'album cover', copy_of: 'Disco Jazz' },
      // Production 2c854ef2: named as a book, not as a cover.
      { position: 3, subject: 'Vintage paper edition of the Malay novel Salina on a table', main: 'book', copy_of: 'Salina' },
    ]))
    mocks.call.mockResolvedValueOnce(workReply(['Disco Jazz', 'Salina'], [
      { position: 2, subject: 'A vinyl record with no sleeve on a turntable', main: 'record', copy_of: '' },
      { position: 3, subject: 'An old letterpress printing machine', main: 'printing press' },
    ]))
    const plan = await planCarouselPictures({ articleTitle: 't', slides: disco, plan: [2, 3], shown: [] })
    expect([...plan.bySlide]).toEqual([[2, 'A vinyl record with no sleeve on a turntable'], [3, 'An old letterpress printing machine']])
    expect(plan.works).toEqual(['Disco Jazz', 'Salina'])
    const [system, again] = [mocks.call.mock.calls[0][0] as string, mocks.call.mock.calls[1][1] as string]
    expect(system).toContain('in any language: never the work itself, a copy or edition of it, or its cover')
    expect(again).toContain('a work or its cover')
  })

  it('ENG-2346 — still a work the second time, or unmarked but named by its title: the slide paints with no subject of its own', async () => {
    mocks.call.mockResolvedValueOnce(workReply(['Disco Jazz', 'Salina'], [{ position: 2, subject: 'the Disco Jazz record on a shelf', main: 'record' }, { position: 3, subject: 'sampul novel lama', main: 'novel', copy_of: 'Salina' }]))
    mocks.call.mockResolvedValueOnce(workReply(['Disco Jazz'], [{ position: 2, subject: 'A copy of disco jazz on vinyl', main: 'record' }, { position: 3, subject: 'An old edition', main: 'book', copy_of: 'Salina' }]))
    expect([...(await planCarouselPictures({ articleTitle: 't', slides: disco, plan: [2, 3], shown: [] })).bySlide]).toEqual([])
  })

  it('ENG-2346 (Andre, 26 Nov) — a real, named mural is a work; the street, the wall or the tools stand in, and an unnamed mural is fine', async () => {
    const mural = [{ position: 1, headline: 'Penang restores its most loved mural', body: '' }, { position: 2, headline: 'Kids on a Bicycle is back', body: 'Ernest Zacharevic painted Kids on a Bicycle on Armenian Street in 2012.' }]
    mocks.call.mockResolvedValueOnce(workReply(['Kids on a Bicycle'], [{ position: 2, subject: 'The Kids on a Bicycle mural on a street wall', main: 'mural', copy_of: 'Kids on a Bicycle' }]))
    mocks.call.mockResolvedValueOnce(workReply(['Kids on a Bicycle'], [{ position: 2, subject: 'Armenian Street shophouses with a weathered wall', main: 'street', copy_of: '' }]))
    expect([...(await planCarouselPictures({ articleTitle: 't', slides: mural, plan: [2], shown: [] })).bySlide]).toEqual([[2, 'Armenian Street shophouses with a weathered wall']])
    const system = mocks.call.mock.calls[0][0] as string
    expect(system).toContain('or a real, named mural or street artwork')
    expect(system).toContain('an unnamed mural')
    expect(subjectIsMadeUpArtwork('the Kids on a Bicycle mural', ['Kids on a Bicycle'])).toBe(true)
    expect(subjectIsMadeUpArtwork('a colourful mural behind a street stall', ['Kids on a Bicycle'])).toBe(false)
  })

  it.each(['', ' ', 'none', 'None.', 'n/a', 'N/A', '-', '—', 'null', 'false', '""', 'no', null, undefined, false, 0, []])('ENG-2346 — %j says the subject copies nothing', (answer) => {
    expect(copiedWork(answer)).toBeUndefined()
  })

  it('ENG-2346 — a real title is read whatever marks stand round it', () => {
    expect(['Salina', '"Disco Jazz"', '三体', '1984', 'It'].map(copiedWork)).toEqual(['Salina', 'Disco Jazz', '三体', '1984', 'It'])
  })

  it.each([
    ['the Titanic wreck on the sea floor', 'Titanic'], ['a Casablanca street at dusk', 'Casablanca'], ['the Chernobyl reactor sarcophagus', 'Chernobyl'], ["Oppenheimer's laboratory at Los Alamos", 'Oppenheimer'],
  ])('ENG-2346 — the real thing is no copy of the work named after it: %s', (subject, title) => {
    expect(subjectIsMadeUpArtwork(subject, [title])).toBe(false)
    expect(subjectIsMadeUpArtwork(`a ${title} DVD`, [title])).toBe(true)
  })

  it.each([
    'solar panel array of an orbiting space station', 'wooden log raft', 'coral reef', 'plain black vinyl record without a sleeve', 'a modern video game console', 'A vinyl record with no sleeve on a turntable',
    'A black vinyl record resting on a wooden table without a sleeve', 'A blank blue plastic case lying on a table', 'a closed plain hardcover book', 'a Titanic museum display case', 'Chicago theatre box seats', 'movie theatre box office counter', 'an old printing press',
  ])('ENG-2346 — the planner names the story\'s work beside an honest thing: %s stays', async (subject) => {
    expect(showsCopyOfAWork(subject)).toBe(false)
    mocks.call.mockResolvedValueOnce(workReply(['Disco Jazz'], [{ position: 2, subject, main: 'thing', copy_of: 'Disco Jazz' }]))
    expect([...(await planCarouselPictures({ articleTitle: 't', slides: disco, plan: [2], shown: [] })).bySlide]).toEqual([[2, subject]])
  })

  it.each([
    'a bare wall with the Disco Jazz album cover', 'a plain table beside a record sleeve', 'a blank wall and a framed record', 'A vintage 12-inch vinyl record resting inside a sleeve', 'Yellowed paper pages of an old printed novel edition',
    'Glossy September issue fashion magazine on a wooden table', 'A shiny Blu-ray disc case', 'street art on a shophouse wall', 'a church fresco', 'a tiled mosaic', 'an open gatefold', 'a plain sleeve beside the original record',
  ])('ENG-2346 — a copy of something: %s', (subject) => expect(showsCopyOfAWork(subject)).toBe(true))

  it('ENG-2346 — a title on a copy of it is dropped however plain it is called', () => {
    expect(subjectIsMadeUpArtwork('a plain Disco Jazz record', ['Disco Jazz'])).toBe(true)
    expect(subjectIsMadeUpArtwork('a Titanic museum display case', ['Titanic'])).toBe(false)
    expect(subjectIsMadeUpArtwork('Chicago theatre box seats', ['Chicago'])).toBe(false)
  })

  it('ENG-2346 — a Chinese title is found with its marks or without', () => {
    expect(worksNamedIn(['《三体》', '流浪地球'], ['小说三体重新出版'])).toEqual(['三体'])
    expect(subjectIsMadeUpArtwork('an old edition of 三体 on a desk', ['三体'])).toBe(true)
  })

  it('ENG-2346 — a title the slides do not name, or a work that is no text, changes nothing', async () => {
    mocks.call.mockResolvedValueOnce(workReply(['Turntable'], [{ position: 2, subject: 'A turntable platter', main: 'turntable', copy_of: null }, { position: 3, subject: 'A printing press', main: 'printing press', copy_of: 3 }]))
    expect([...(await planCarouselPictures({ articleTitle: 't', slides: disco, plan: [2, 3], shown: [] })).bySlide]).toHaveLength(2)
    expect(worksNamedIn(['Salina', 'Dune', ' '], ['Novel Melayu Salina kembali'])).toEqual(['Salina'])
  })

  it.each([
    ['The 1982 Disco Jazz album cover by Rupa Biswas Sen', []], ['A 1980s vinyl LP record album sleeve on a shelf', []], ['the cover of the memoir novel', []], ["the novel's cover", []], ['a book jacket', []],
    ['a magazine front cover', []], ['album artwork', []], ['a Blu-ray cover', []], ['the front of the book', []],
    // A plain word elsewhere in the subject is no licence.
    ['a bare wall with the Disco Jazz album cover', []], ['a plain table beside the record sleeve', []],
    ['Vintage paper edition of the Malay novel Salina on a table', ['Salina']], ['the GTA VI case', ['GTA VI']], ['the Disco Jazz record', ['Disco Jazz']], ['the Vogue September issue', ['Vogue']], ['sampul novel Salina', ['Salina']],
  ])('ENG-2346 — is a work or its cover: %s', (subject, works) => expect(subjectIsMadeUpArtwork(subject, works)).toBe(true))

  it.each([
    ['a record player with a dust cover'], ['long sleeves on a linen shirt'], ['Folded sleeve cuff of a green sage linen shirt'], ['car seat covers'], ['movie box office counter'], ['spray painting booth'],
    ['watch caseback engraving'], ['the restored mural on the factory wall'], ['a board game box'], ['a plain record sleeve'], ['a closed book with a blank cover'], ['a stack of hardcover books'], ['a record-breaking sprint track'],
    ['circular manhole cover'], ['a laptop sleeve'], ['a track jacket on a hanger'], ['Malay language textbook resting on an examination desk'], ['Leather-bound legal volumes on a dark walnut office shelf'],
    ['Open Islamic holy book resting on a carved wooden rehal stand'], ['open law book'], ['leather-bound register book spine'], ['Vinyl record'], ['A movie clapperboard'], ['An open ledger book'],
    ['A classic movie theater marquee advertising upcoming autumn film releases'], ['a sand dune at dusk'], ['a modern video game console controller resting on a wooden table'],
  ])('ENG-2346 — is fine: %s', (subject) => expect(subjectIsMadeUpArtwork(subject, ['Dune', 'Salina', 'Disco Jazz'])).toBe(false))

  it('review — a subject whose re-plan clashes again, or never comes, is dropped: its slide paints with none, never told to repeat another', async () => {
    const first = reply([{ position: 2, subject: 'Nvidia tower', main: 'building' }, { position: 3, subject: 'Nvidia lobby doors', main: 'building' }])
    mocks.call.mockResolvedValueOnce(first).mockResolvedValueOnce(reply([{ position: 3, subject: 'Nvidia campus', main: 'building' }]))
    const clashed = await planCarouselPictures({ articleTitle: 't', slides, plan: [2, 3], shown: [] })
    expect(clashed).toMatchObject({ status: 'planned', clashed: 1, replanned: 0 })
    expect([...clashed.bySlide]).toEqual([[2, 'Nvidia tower']])
    mocks.call.mockResolvedValueOnce(first).mockRejectedValueOnce(new Error('429'))
    expect([...(await planCarouselPictures({ articleTitle: 't', slides, plan: [2, 3], shown: [] })).bySlide]).toEqual([[2, 'Nvidia tower']])
    // Two subjects that are both writing are both dropped.
    mocks.call.mockResolvedValueOnce(reply([{ position: 2, subject: 'A desk calendar', main: 'calendar' }, { position: 3, subject: 'A calendar page', main: 'calendar' }])).mockResolvedValueOnce(reply([]))
    expect((await planCarouselPictures({ articleTitle: 't', slides, plan: [2, 3], shown: [] })).bySlide.size).toBe(0)
  })

  it('review ("Jensen Huang steps down" planned as anonymous hands) — people are never planned, on any slide', async () => {
    mocks.call.mockResolvedValueOnce(reply([{ position: 2, subject: 'Anonymous hands signing a letter', main: 'hands' }, { position: 3, subject: 'A hand-drawn oak boardroom table', main: 'table' }]))
    mocks.call.mockResolvedValueOnce(reply([{ position: 2, subject: 'An executive at a window', main: 'window' }]))
    const result = await planCarouselPictures({ articleTitle: 't', slides, plan: [2, 3], shown: [] })
    expect([...result.bySlide]).toEqual([[3, 'A hand-drawn oak boardroom table']])
    expect(mocks.call.mock.calls[0][0]).not.toMatch(/anonymous hands/)
  })

  it('review — the plan is told to stay on the story: no metaphor, no filler prop, an empty subject over either', async () => {
    mocks.call.mockResolvedValueOnce(reply([{ position: 2, subject: '', main: '' }, { position: 3, subject: 'A GPU close-up', main: 'GPU' }]))
    const result = await planCarouselPictures({ articleTitle: 't', slides, plan: [2, 3], shown: [] })
    expect([...result.bySlide]).toEqual([[3, 'A GPU close-up']])
    expect(mocks.call).toHaveBeenCalledTimes(1)
    expect(mocks.call.mock.calls[0][0]).toMatch(/Never a metaphor or stand-in: no weighing scale for "lighter"/)
    expect(mocks.call.mock.calls[0][0]).toMatch(/Never an unrelated prop/)
  })

  it('names the closing and already-made slides, and what a redraw already tried', async () => {
    mocks.call.mockResolvedValueOnce(reply([{ position: 2, subject: 'An empty boardroom', main: 'boardroom' }]))
    await planCarouselPictures({ articleTitle: 't', slides, plan: [2, 4], shown: [], made: [1], closing: [4, 9], tried: [{ position: 2, showed: 'the tower' }] })
    const prompt = mocks.call.mock.calls[0][1] as string
    expect(prompt).toContain('ALSO ALREADY MADE: slides 1 each show the main thing their own words name.')
    expect(prompt).toContain('CLOSING SLIDES: 4\n')
    expect(prompt).toContain('TRIED AND REPEATED (never again, or a version of it): [{"position":2,"showed":"the tower"}]')
  })

  it('review — a person\'s word inside a thing\'s name is the thing', () => {
    for (const thing of ['a jar of face cream on marble', 'close-up of watch hands at noon', 'a vintage record player', 'a family SUV on a coast road', 'a runner\'s shoe print in sand', 'women running shoes on a bench', 'a hand-drawn oak table', 'a pilot light on a stove', 'baby stroller by a window', 'a Bluetooth speaker on a shelf', 'the workers\' lockers', 'a child car seat', 'kitchen hand soap', 'a nurse uniform on a hanger', 'trouser legs over a chair', 'a man-made lake', 'Nvidia headquarters building', 'building facade in Penang', 'an empty boardroom table']) {
      expect([thing, subjectShowsPeople(thing)]).toEqual([thing, 'no'])
    }
  })

  it('review — a person, a role, a body part or one of the story\'s people is people, wherever in the subject', () => {
    for (const people of ['a pilot in a cockpit', 'a nurse at a desk', 'anonymous hands signing a letter', 'Two people\'s hands holding drinks', 'a woman\'s face in close-up', 'shoe on a foot', 'a man seated alone', 'an empty stage with a singer', 'woman running on a track', 'crowds outside a stadium', 'an executive at a window']) {
      expect([people, subjectShowsPeople(people)]).toEqual([people, 'yes'])
    }
    const names = { people: ['jensen huang', 'Mattar Al Tayer'], maybe: ['Zayed'] }
    expect(subjectShowsPeople('Jensen Huang on stage', names)).toBe('yes')
    expect(subjectShowsPeople('Huang at a podium', names)).toBe('yes')
    expect(subjectShowsPeople('Jensen Huang\'s leather jacket on a hook', names)).toBe('no')
    expect(subjectShowsPeople('Zayed at the opening', names)).toBe('maybe')
    expect(subjectShowsPeople('Zayed Sports City stadium', names)).toBe('no')
    for (const unsure of ['a lone figure', 'a family on a beach', 'a bronze statue of a man', 'a table and a model']) expect([unsure, subjectShowsPeople(unsure)]).toEqual([unsure, 'maybe'])
  })

  it('review — an unsure subject is dropped only where the slide bans people; elsewhere it stays', async () => {
    mocks.call.mockResolvedValueOnce(reply([{ position: 2, subject: 'A bronze statue of a man', main: 'statue' }, { position: 3, subject: 'A shadowy figure in fog', main: 'fog' }]))
    mocks.call.mockResolvedValueOnce(reply([]))
    const result = await planCarouselPictures({ articleTitle: 't', slides, plan: [2, 3], shown: [], figureBan: [2] })
    expect([...result.bySlide]).toEqual([[3, 'A shadowy figure in fog']])
  })

  it('review (ENG-2326) — on a brand\'s deck a rival\'s product is never a subject, though the words name it to compare', async () => {
    const brooks = [
      { position: 1, headline: 'Glycerin Max is the softest Brooks yet' },
      { position: 2, headline: 'How it compares: the Nike Vomero', body: 'The Vomero weighs 20g more.' },
      { position: 3, headline: 'DNA Tuned foam, heel to toe' },
    ]
    const answer = (own: string, rivals: string[]) => ({ finishReason: 'stop', content: JSON.stringify({ own, rivals, slides: [{ position: 2, subject: 'Nike Vomero running shoe on a scale', main: 'running shoe' }, { position: 3, subject: 'A block of white foam', main: 'foam' }] }) })
    mocks.call.mockResolvedValueOnce(answer('Brooks Glycerin Max', ['Nike Vomero'])).mockResolvedValueOnce(reply([{ position: 2, subject: 'A Vomero outsole close up', main: 'outsole' }]))
    const ruled = await planCarouselPictures({ articleTitle: 'Brooks Glycerin Max', slides: brooks, plan: [2, 3], shown: [] })
    expect([...ruled.bySlide]).toEqual([[3, 'A block of white foam']])
    expect(ruled.rivals).toEqual(['nike', 'vomero'])
    // The reply names no rival: on the brand's own deck the companies its words name are the backstop.
    mocks.call.mockResolvedValueOnce(answer('', [])).mockResolvedValueOnce(reply([{ position: 2, subject: 'A mesh upper close up', main: 'mesh' }]))
    const backstop = await planCarouselPictures({ articleTitle: 'Brooks Glycerin Max', slides: brooks, plan: [2, 3], shown: [], brand: 'Brooks (MCP)', companies: ['nike', 'brooks'] })
    expect([...backstop.bySlide]).toEqual([[2, 'A mesh upper close up'], [3, 'A block of white foam']])
    expect(mocks.call.mock.calls[0][0]).toMatch(/never another company's product, brand or logo, named to compare or not/)
    // A news report about several companies has no rivals, whatever the publisher.
    mocks.call.mockResolvedValueOnce(answer('', ['Nike Vomero']))
    expect((await planCarouselPictures({ articleTitle: 'Nike and Brooks shares rise', slides: brooks, plan: [2, 3], shown: [], brand: 'A47 News', companies: ['nike', 'brooks'] })).bySlide.get(2)).toBe('Nike Vomero running shoe on a scale')
    expect(brandDeckCompanies({ brand: 'A47 News', companies: ['nike'], slides: [...brooks, { position: 4, headline: 'Follow A47 News for more' }], closing: [4] })).toEqual([])
    expect(brandDeckCompanies({ brand: 'The Star', companies: ['Maybank'], slides: [{ position: 1, headline: 'From the start, banks said no' }] })).toEqual([])
    expect(brandDeckCompanies({ brand: 'Kettle & Co (MCP)', companies: ['Nike'], slides: [{ position: 1, headline: 'Why Kettle & Co, not Nike' }] })).toEqual(['Nike'])
    expect(rivalNameWords(['Midnight Kettle', 'Never Named'], ['Kettle & Co'], [{ headline: 'Not a Midnight Kettle' }])).toEqual(['midnight'])
  })

  it('two names of one main thing are one thing', () => {
    expect(sameMainThing('shoe', 'Walking shoes')).toBe(true)
    expect(sameMainThing('gold bars', 'gold bar')).toBe(true)
    expect(sameMainThing('lace cord', 'shoe')).toBe(false)
    // A part is not its whole: a close-up of one is what the plan is for.
    expect(sameMainThing('watch', 'watch strap')).toBe(false)
    expect(sameMainThing('bottle cap', 'bottle')).toBe(false)
    expect(sameMainThing('', 'shoe')).toBe(false)
  })

  it('tells the painter its own subject and what the other slides show, as its last word', () => {
    const note = plannedPictureClosingNote('An Nvidia H100 GPU close-up', ['An empty Nvidia boardroom', 'Representative photograph of Nvidia headquarters', 'An empty Nvidia boardroom'])
    expect(note).toContain("THIS SLIDE'S PICTURE: where STYLE shows a picture, it shows An Nvidia H100 GPU close-up")
    expect(note).toContain('The other slides show An empty Nvidia boardroom; Representative photograph of Nvidia headquarters: this picture is none of those')
    expect(note).toMatch(/No people and no invented writing/)
    expect(plannedPictureClosingNote('A GPU', [])).not.toContain('The other slides show')
    expect(note).toContain('never the DECK ANCHOR\'s background, table, room or view')
    // A drawn picture keeps the people rules of its own register.
    expect(plannedPictureClosingNote('A GPU', [], { peopleAllowed: true })).toContain('No recognisable person and no invented writing')
  })
})
