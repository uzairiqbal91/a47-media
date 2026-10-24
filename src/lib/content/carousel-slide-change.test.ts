import { describe, expect, it } from 'vitest'

import { isExactCopyDeck } from '@/lib/content/carousel-copy-meaning'
import {
  followingHighlight,
  copyWithRewrittenSlide,
  addedPositions,
  addedSlideProblems,
  copyWithAddedSlides,
  deckClosesOnCallToAction,
  defaultInsertAfter,
  insertionKeptFrom,
  operatorNamedPlace,
} from '@/lib/content/carousel-slide-change'

const policy = (role: string, maxBody = 12) => ({
  archetype_role: role,
  archetype_id: `${role}-layout`,
  headline: { max_words: 5 },
  body: { max_words: maxBody },
  status: 'blocked',
  reason_codes: ['body_incomplete'],
  narrative_job: 'The writer\'s beat for this slide',
  operator_claim_unsupported: ['1.24M'],
})

function deck(roles: string[], meaning: Record<string, unknown> = { version: 1, totalSlides: roles.length }) {
  return {
    caption: 'The caption.',
    copy_meaning: meaning,
    slides: roles.map((role, index) => ({
      position: index + 1,
      content: { headline: `Headline ${index + 1}`, body: `Body ${index + 1}.`, image_url: `https://img/${index + 1}.png` },
      copy_policy: policy(role),
    })),
  }
}

describe('ENG-976 — where an added slide goes', () => {
  it('"at the end" is the end of a deck that closes on its story', () => {
    const copy = deck(['cover', 'photo_explainer', 'photo_explainer'])
    expect(deckClosesOnCallToAction(copy)).toBe(false)
    expect(defaultInsertAfter(copy)).toBe(3)
  })

  it('a deck that closes on its brand end card or a call to action keeps closing on it', () => {
    expect(defaultInsertAfter(deck(['cover', 'photo_explainer', 'photo_explainer'], { version: 1, totalSlides: 3, endCard: true }))).toBe(2)
    expect(defaultInsertAfter(deck(['cover', 'photo_explainer', 'close_cta']))).toBe(2)
    // A 2-slide deck's closer carries the story's end: not a call to action.
    expect(defaultInsertAfter(deck(['cover', 'close_cta']))).toBe(2)
  })

  it('staging — a place is taken only when the operator\'s own words name it', () => {
    // The staging miss: "at the end", and the model sent insert_after 1.
    expect(operatorNamedPlace('add one slide at the end saying — Headline: What to watch next.', 1)).toBe(false)
    expect(operatorNamedPlace('add a slide after slide 3 saying X', 3)).toBe(true)
    expect(operatorNamedPlace('insert this as slide 4', 3)).toBe(true)
    expect(operatorNamedPlace('put it before the fourth slide', 3)).toBe(true)
    expect(operatorNamedPlace('add a slide after 2', 2)).toBe(true)
    expect(operatorNamedPlace('add a slide after slide 3', 1)).toBe(false)
    expect(operatorNamedPlace('add a slide about 2 million travellers after slide 3', 2)).toBe(false)
    expect(operatorNamedPlace(undefined, 2)).toBe(false)
  })

  it('maps every slide of the new deck to the source slide it keeps, or null for an added one', () => {
    expect(insertionKeptFrom(4, 4, 1)).toEqual([1, 2, 3, 4, null])
    expect(insertionKeptFrom(4, 3, 1)).toEqual([1, 2, 3, null, 4])
    expect(insertionKeptFrom(3, 1, 2)).toEqual([1, null, null, 2, 3])
    expect(addedPositions(3, 2)).toEqual([4, 5])
  })
})

describe('ENG-976 — the deck with slides added', () => {
  it('inserts, renumbers, and gives the new slide its neighbour\'s writing contract without the writer\'s notes', () => {
    const copy = deck(['cover', 'photo_explainer', 'close_cta'], { version: 1, totalSlides: 3, endCard: true })
    const next = copyWithAddedSlides(copy, { insertAfter: 2, slides: [{ headline: 'One more', body: 'The closing point.' }] })
    const slides = next.slides as Array<{ position: number; content: Record<string, unknown>; copy_policy: Record<string, unknown> }>
    expect(slides.map((slide) => slide.position)).toEqual([1, 2, 3, 4])
    expect(slides.map((slide) => slide.content.headline)).toEqual(['Headline 1', 'Headline 2', 'One more', 'Headline 3'])
    // Every other slide is the same object it was, renumbered.
    expect(slides[3]).toEqual({ ...copy.slides[2], position: 4 })
    expect(slides[2].content).toEqual({ headline: 'One more', body: 'The closing point.', eyebrow: '', highlight_phrase: '' })
    expect(slides[2].copy_policy).toMatchObject({ archetype_role: 'photo_explainer', archetype_id: 'photo_explainer-layout', status: 'pass', reason_codes: [], added_in_chat: true })
    expect(slides[2].copy_policy).not.toHaveProperty('narrative_job')
    expect(slides[2].copy_policy).not.toHaveProperty('operator_claim_unsupported')
    expect(next.copy_meaning).toEqual({ version: 1, totalSlides: 4, endCard: true })
    expect(next.caption).toBe('The caption.')
  })

  it('an added slide after a closer is a story slide, never a second call to action', () => {
    const next = copyWithAddedSlides(deck(['cover', 'close_cta']), { insertAfter: 2, slides: [{ headline: 'A', body: 'B.' }] })
    const added = (next.slides as Array<{ copy_policy: Record<string, unknown> }>)[2]
    expect(added.copy_policy.archetype_role).not.toBe('close_cta')
  })
})

describe('ENG-976 — the copy checks an added slide passes before anything is painted', () => {
  it('a slide with no words, or longer than the deck\'s slides hold, is sent back with what to change', () => {
    const copy = deck(['cover', 'photo_explainer'])
    expect(addedSlideProblems(copy, { insertAfter: 2, slides: [{ headline: '', body: '' }] })[0]).toContain('has no words')
    const long = addedSlideProblems(copy, { insertAfter: 2, slides: [{ headline: 'Short', body: 'one two three four five six seven eight nine ten eleven twelve thirteen' }] })
    expect(long).toEqual(['The new slide\'s body is 13 words; this deck\'s slides hold at most 12. Shorten it and call again.'])
    expect(addedSlideProblems(copy, { insertAfter: 2, slides: [{ headline: 'Short', body: 'Fits easily.' }] })).toEqual([])
  })

  it('staging — on a painted deck the operator\'s own words are never sent back for length; the assistant\'s are', async () => {
    const copy = deck(['cover', 'photo_explainer'], { version: 1, totalSlides: 2, painted: true })
    const theirs = { headline: 'What to watch next', body: 'Fits.' }
    expect(addedSlideProblems(copy, { insertAfter: 2, slides: [theirs], operatorWords: 'Headline: What to watch next. Body: Fits.' })).toEqual([])
    // The assistant's own (longer) headline is still held to the deck's word count.
    expect(addedSlideProblems(copy, { insertAfter: 2, slides: [{ headline: 'What we are going to watch next', body: 'Fits.' }], operatorWords: 'Headline: What to watch next.' }))
      .toEqual(['The new slide\'s headline is 7 words; this deck\'s slides hold at most 5. Shorten it and call again.'])
    // A deck the layered path renders keeps its word counts even for the operator's words.
    expect(addedSlideProblems(deck(['cover', 'photo_explainer']), { insertAfter: 2, slides: [{ headline: 'What we are going to watch next', body: 'Fits.' }], operatorWords: 'What we are going to watch next' })).toHaveLength(1)
  })

  it('ENG-975 — on an exact-copy deck the words must be the operator\'s own, verbatim, and are never held to a word count', () => {
    const copy = deck(['cover', 'photo_explainer'], { version: 1, totalSlides: 2, exactCopy: true })
    const operatorWords = 'Add one slide at the end saying: Thank you for reading. We’ll see you next week with ALL thirteen of the regional numbers in one place.'
    const theirs = { headline: '', body: 'Thank you for reading. We\'ll see you next week with ALL thirteen of the regional numbers in one place.' }
    expect(addedSlideProblems(copy, { insertAfter: 2, slides: [theirs], operatorWords })).toEqual([])
    const reworded = { headline: 'Thanks!', body: 'Thank you for reading.' }
    const problems = addedSlideProblems(copy, { insertAfter: 2, slides: [reworded], operatorWords })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('headline must be their own words')
    expect(addedSlideProblems(copy, { insertAfter: 2, slides: [theirs] })[0]).toContain('operator_words')
  })

  it('reads "exact copy" exactly as the renderer does', () => {
    for (const meaning of [{ version: 1, exactCopy: true }, { version: 1, exactCopy: false }, { version: 2, exactCopy: true }, {}, null]) {
      const copy = { copy_meaning: meaning, slides: [{ position: 1, content: {} }] }
      const exactHere = addedSlideProblems(copy, { insertAfter: 1, slides: [{ headline: 'x', body: '' }], operatorWords: '' }).length > 0
      expect(exactHere).toBe(isExactCopyDeck(copy))
    }
  })
})

describe('ENG-1581 — a rewritten headline\'s phrase comes only from the new headline', () => {
  const deck = (third: Record<string, unknown>, second: Record<string, unknown> = { headline: 'The selling price fell', highlight_phrase: 'fell' }) => ({
    slides: [
      { position: 1, content: { headline: 'Press Metal faces a squeeze' } },
      { position: 2, content: second },
      { position: 3, content: third, source_content: { ...third } },
    ],
  }) as never
  const third = (copy: unknown) => (copy as { slides: Array<{ content: Record<string, unknown>; source_content: Record<string, unknown> }> }).slides[2]

  it('no phrase stored, a deck that splits headlines: the new headline\'s last words, in both texts', () => {
    const out = third(copyWithRewrittenSlide(deck({ headline: '', body: 'Aluminium hit CNY6,000 per tonne.' }), { position: 3, words: { headline: 'Test headline here' } }))
    expect(out.content.highlight_phrase).toBe('here')
    expect(out.source_content.highlight_phrase).toBe('here')
    expect(out.content.body).toBe('Aluminium hit CNY6,000 per tonne.')
  })
  it('no phrase anywhere in the deck: written as empty, never left for the painter to fill', () => {
    const out = third(copyWithRewrittenSlide(deck({ headline: 'Old' }, { headline: 'Two' }), { position: 3, words: { headline: 'Test headline here' } }))
    expect(out.content).toHaveProperty('highlight_phrase', '')
  })
  it('review — only a story slide\'s phrase counts: a cover\'s or end card\'s adds no accent', () => {
    const copy = {
      copy_meaning: { endCard: true },
      slides: [
        { position: 1, content: { headline: 'Press Metal faces a squeeze', highlight_phrase: 'a squeeze' } },
        { position: 2, content: { headline: 'The selling price fell' } },
        { position: 3, content: { headline: 'Old' } },
        { position: 4, content: { headline: 'Follow us', highlight_phrase: '@a47news' }, copy_policy: { archetype_role: 'close_cta' } },
      ],
    } as never
    expect(third(copyWithRewrittenSlide(copy, { position: 3, words: { headline: 'Test headline here' } })).content).toHaveProperty('highlight_phrase', '')
  })
  it('an older slide\'s accent_text follows the new phrase', () => {
    const out = third(copyWithRewrittenSlide(deck({ headline: 'Prices fell', accent_text: 'fell' }), { position: 3, words: { headline: 'Prices rose again' } }))
    expect(out.content).toMatchObject({ highlight_phrase: 'again', accent_text: 'again' })
  })
})

describe('ENG-1500 — followingHighlight', () => {
  it('keeps the phrase when the new headline still has it', () => {
    expect(followingHighlight('took control', 'Spurs took control')).toBe('took control')
  })
  it('moves to the new headline\'s last words, as many as the old phrase had', () => {
    expect(followingHighlight('regained control', 'Spurs took control')).toBe('took control')
    expect(followingHighlight('equalised', 'Coventry pulled level')).toBe('level')
  })
  it('never highlights the whole headline', () => {
    expect(followingHighlight('a long highlighted phrase', 'Two words')).toBe('words')
    expect(followingHighlight('anything', 'Goal')).toBe('')
  })
})
