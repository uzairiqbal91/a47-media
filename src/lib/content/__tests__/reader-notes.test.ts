import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/openrouter', () => ({
  HAIKU_MODEL: 'haiku',
  callOpenRouterWithFinishReason: vi.fn(async () => {
    throw new Error('no model calls in tests')
  }),
}))

import {
  enforceReaderNotes,
  enforceReaderNotesOnCaption,
  enforceReaderNotesOnText,
  findReaderNotes,
  isReaderNote,
  readerNoteHold,
  readerTextFields,
  recheckReaderNotesOnText,
  stripReaderNotes,
} from '@/lib/content/reader-notes'

// Staging a96637e6 (ENG-998's proof, Aurum mirror): an NDTV text post.
const NDTV_BODY = [
  'Award calls are growing for flydubai Captain Smit Machchhar after the September 30 emergency involving flight FZ1073.',
  'Rajya Sabha MP Milind Deora has asked the Prime Minister’s Office to consider Machchhar for the Ashoka Chakra. The Federation of Indian Pilots has requested an appropriate national bravery award or civilian recognition.',
  'That is not an award decision. No decision was reported in the supplied coverage.',
  'The FIP’s wording matters: *“after due verification of the facts by the competent authorities.”*',
  'Deliberate beats instant.',
  '---\nSources:\n1. ndtv.com — https://www.ndtv.com/india-news/flydubai-pilot-award',
].join('\n\n')

describe('isReaderNote — notes about our materials or process', () => {
  it.each([
    'No decision was reported in the supplied coverage.',
    'The supplied Saudi CMA announcements do not identify which firms are affected.',
    'the supplied Verge page discusses the launch',
    'The sources don’t say when the rules apply.',
    'The sources do not specify a date.',
    'No injuries were reported in the coverage.',
    'According to the provided excerpts, the bank grew.',
    'The figure is not mentioned in the sources I was given.',
    'As an AI, I cannot browse the web.',
    'I couldn’t verify the second claim.',
    'I was unable to independently verify the figure.',
    'This page discusses the new licensing rules.',
    'Note to the editor: check the spelling of his name.',
    'Please verify this before publishing.',
    'None of the sources mentions a price.',
    'UzDaily.uz provides no project values or completion dates.',
  ])('flags %j', (sentence) => {
    expect(isReaderNote(sentence, ['UzDaily.uz'])).toBe(true)
  })

  it('flags one of OUR outlets named before "coverage" (staging ec88c2d2), never another name', () => {
    const ours = ['ndtv.com', 'gulfnews.com']
    expect(isReaderNote('What the NDTV coverage does not report is whether the government has decided to consider either request.', ours)).toBe(true)
    expect(isReaderNote('The Gulf News coverage doesn’t say when the line opens.', ours)).toBe(true)
    expect(isReaderNote('The Medicare coverage does not specify a cap on dental care.', ours)).toBe(false)
    expect(isReaderNote('The Bloomberg reporting does not identify the buyer.', ours)).toBe(false)
    expect(isReaderNote('What the NDTV coverage does not report is whether the government has decided.', [])).toBe(false)
  })

  it.each([
    // the degenerate case: reporting what a report said is news
    'The report said no decision was made.',
    'The report said no decision was reported to the board.',
    'Sources did not say when the plant will open.',
    'None of the sources would comment on the record.',
    'The information provided by the ministry was incomplete.',
    'Terms of the deal were not disclosed.',
    'The coverage does not include flood damage.',
    'Follow this page for daily market notes.',
    'The ministry provided no details.',
    'The company has not quantified the impact, officials said.',
    'Deliberate beats instant.',
    'I could not believe the numbers when I first saw them.',
    'The equipment was supplied by a Korean firm.',
    // PR review, round 1 — real reporting and real reader copy the first patterns cut
    'No defaults were reported in the reporting period.',
    'No link was found in the research.',
    'Nothing was found in the materials seized by police.',
    'Under the new SCA rules, finfluencers must verify the claims before publishing.',
    'Visitors should check the rules before posting.',
    'The research provided evidence that rates will fall.',
    'The coverage provided excludes flood damage.',
    'The provided link opens the application form.',
    'This page lists the 10 best banks in Dubai.',
    'This post does not include affiliate links.',
    'Our sources do not confirm the merger.',
    'Verify your identity before posting.',
    'The insurance coverage does not mention flood damage.',
  ])('passes %j', (sentence) => {
    expect(isReaderNote(sentence)).toBe(false)
  })
})

describe('findReaderNotes / stripReaderNotes', () => {
  it('cuts the standalone note from the NDTV post and leaves the rest and the Sources tail as written', () => {
    const result = stripReaderNotes(NDTV_BODY)
    expect(result.cut).toEqual(['No decision was reported in the supplied coverage.'])
    expect(result.remaining).toEqual([])
    expect(result.text).not.toContain('supplied coverage')
    expect(result.text).toContain('That is not an award decision.\n\nThe FIP’s wording matters')
    expect(result.text).toContain('---\nSources:\n1. ndtv.com — https://www.ndtv.com/india-news/flydubai-pilot-award')
    expect(result.text.replace('That is not an award decision.', 'That is not an award decision. No decision was reported in the supplied coverage.')).toBe(NDTV_BODY)
  })

  it('never reads the Sources tail', () => {
    const text = 'A real sentence about the bank.\n\nSources:\n1. The supplied coverage — https://example.com/a'
    expect(findReaderNotes(text).notes).toEqual([])
  })

  it('cuts a bracketed note in place', () => {
    const result = stripReaderNotes('Smit was praised [note: verify the award name] by the FIP.')
    expect(result.text).toBe('Smit was praised by the FIP.')
    expect(result.cut).toEqual(['[note: verify the award name]'])
  })

  it('cuts a parenthetical aside only when it is a note', () => {
    expect(stripReaderNotes('Prices rose 4%. (Note: the sources do not say why.)').text).toBe('Prices rose 4%.')
    expect(stripReaderNotes('Prices rose 4% (note: excluding VAT).').cut).toEqual([])
  })

  it('leaves a note inside a sentence that also says something for the rewrite', () => {
    const result = stripReaderNotes('Officials met on Monday. The board approved the plan, but the supplied coverage does not say who voted.')
    expect(result.cut).toEqual([])
    expect(result.remaining).toEqual(['The board approved the plan, but the supplied coverage does not say who voted.'])
  })

  it('never empties a field: an all-note field goes to the rewrite', () => {
    const result = stripReaderNotes('The supplied coverage does not say more.')
    expect(result.text).toBe('The supplied coverage does not say more.')
    expect(result.remaining).toEqual(['The supplied coverage does not say more.'])
  })

  it('leaves every line it does not cut from byte for byte (indents, double spaces, blank runs)', () => {
    const text = 'Intro  line .\n\n\n    - nested  item\n| a  | b |\n\nThe supplied coverage does not name the banks.\n\nEnd.'
    const result = stripReaderNotes(text)
    expect(result.text).toBe('Intro  line .\n\n\n    - nested  item\n| a  | b |\n\nEnd.')
    expect(stripReaderNotes('Intro  line .\n\n\n    - nested  item').text).toBe('Intro  line .\n\n\n    - nested  item')
  })

  it('cuts a note at the end of a paragraph and in its middle without leaving stray spaces', () => {
    expect(stripReaderNotes('Rates rose. The supplied coverage does not name the banks.').text).toBe('Rates rose.')
    expect(stripReaderNotes('Rates rose. The supplied coverage does not name the banks. Loans fell.').text).toBe('Rates rose. Loans fell.')
  })

  it('never touches a markdown link whose text starts like a note', () => {
    expect(findReaderNotes('Read more: [Notes from Davos](https://x.com/a). See [Verify, the new app](https://x.com/b).').notes).toEqual([])
  })

  it('holds a placeholder, never cuts it: words are missing', () => {
    const result = stripReaderNotes('The fund costs [TBD] per year. Rates rose.')
    expect(result.text).toBe('The fund costs [TBD] per year. Rates rose.')
    expect(result.remaining).toEqual(['[TBD]'])
    expect(result.placeholders).toEqual(['[TBD]'])
  })

  it('reads no bracketed asides when told not to (a script’s production cues)', () => {
    expect(stripReaderNotes('[Note: B-roll of trading floor] Markets fell.', { asides: false }).text).toBe('[Note: B-roll of trading floor] Markets fell.')
  })

  it('an abbreviation never ends a sentence: a fact with a note goes to the rewrite, not half-cut', () => {
    const text = 'The CMA fined St. Regis Holdings, according to the supplied CMA announcements. Shares fell.'
    const result = stripReaderNotes(text)
    expect(result.text).toBe(text)
    expect(result.remaining).toEqual(['The CMA fined St. Regis Holdings, according to the supplied CMA announcements.'])
    const us = stripReaderNotes('Rates rose in the U.S. The supplied coverage does not say why. Loans fell.')
    expect(us.cut).toEqual([])
    expect(us.remaining).toHaveLength(1)
  })

  it('a short fact sharing a sentence with a note goes to the rewrite, never cut with it (review r2)', () => {
    for (const sentence of [
      'Rates fell; the sources do not say why.',
      'Shares fell, according to the supplied coverage.',
      'The bank, which the supplied coverage does not name, fell 3%.',
    ]) {
      const result = stripReaderNotes(`${sentence} Banks rose.`)
      expect(result.cut).toEqual([])
      expect(result.remaining).toEqual([sentence])
    }
    expect(stripReaderNotes('However, the supplied coverage does not say who voted. Banks rose.').text).toBe('Banks rose.')
  })

  it('reads what a labelled aside says ("(Note: verify … before publishing)")', () => {
    expect(stripReaderNotes('Markets rose (Note: verify the figure before publishing). Banks fell.').text).toBe('Markets rose. Banks fell.')
  })

  it('holds an [unverified] marker rather than cutting the warning off a claim', () => {
    const result = stripReaderNotes('The fund returned [unverified] 12% last year.')
    expect(result.text).toBe('The fund returned [unverified] 12% last year.')
    expect(result.placeholders).toEqual(['[unverified]'])
  })

  it('still holds a placeholder in a script, whose other bracketed cues it leaves alone', () => {
    const result = stripReaderNotes('[Note: B-roll] The fund costs [TBD] per year.', { asides: false })
    expect(result.text).toBe('[Note: B-roll] The fund costs [TBD] per year.')
    expect(result.placeholders).toEqual(['[TBD]'])
  })

  it('drops a bullet line that was only a note', () => {
    const result = stripReaderNotes('Key points:\n- Rates rose.\n- The supplied coverage does not name the banks.\n- Loans fell.')
    expect(result.text).toBe('Key points:\n- Rates rose.\n- Loans fell.')
  })

  it("keeps a note in the operator's own words and records it", () => {
    const sentence = 'No decision was reported in the supplied coverage.'
    const result = stripReaderNotes(`Award calls grew. ${sentence}`, { operatorTexts: [`My draft: Award calls grew. ${sentence}`] })
    expect(result.text).toContain(sentence)
    expect(result.operatorWords).toEqual([sentence])
    expect(result.remaining).toEqual([])
  })
})

describe('enforceReaderNotes', () => {
  const fields = (text: string) => [{ path: ['content', 'body'], text }]

  it('passes a clean piece untouched, with no model call', async () => {
    const rewrite = vi.fn()
    const { changes, record } = await enforceReaderNotes({ fields: fields('Rates rose. Loans fell.'), rewrite })
    expect(changes).toEqual([])
    expect(record.status).toBe('passed')
    expect(rewrite).not.toHaveBeenCalled()
  })

  it('repairs by cutting, with no model call', async () => {
    const rewrite = vi.fn()
    const { changes, record } = await enforceReaderNotes({ fields: fields(NDTV_BODY), rewrite })
    expect(record.status).toBe('repaired')
    expect(record.cut).toEqual(['No decision was reported in the supplied coverage.'])
    expect(changes[0].text).not.toContain('supplied')
    expect(rewrite).not.toHaveBeenCalled()
  })

  it('accepts a rewrite that only takes away', async () => {
    const text = 'Officials met on Monday. The board approved the plan, but the supplied coverage does not say who voted.'
    const rewrite = vi.fn(async () => new Map([[1, 'Officials met on Monday. The board approved the plan.']]))
    const { changes, record } = await enforceReaderNotes({ fields: fields(text), rewrite })
    expect(record.status).toBe('repaired')
    expect(record.rewritten).toEqual(['content.body'])
    expect(changes[0].text).toBe('Officials met on Monday. The board approved the plan.')
  })

  it('refuses a rewrite that adds a name, and holds the piece', async () => {
    const text = 'Officials met on Monday. The board approved the plan, but the supplied coverage does not say who voted.'
    const rewrite = vi.fn(async () => new Map([[1, 'Officials met on Monday. Reuters said the plan passed.']]))
    const { changes, record } = await enforceReaderNotes({ fields: fields(text), rewrite })
    expect(record.status).toBe('held')
    expect(record.holdReason).toBe('reader_notes')
    expect(record.failureReason).toBe('rewrite_refused')
    expect(changes).toEqual([])
  })

  it('holds a placeholder without asking the model', async () => {
    const rewrite = vi.fn()
    const { record } = await enforceReaderNotes({ fields: fields('The fund costs [TBD] per year.'), rewrite })
    expect(record).toMatchObject({ status: 'held', failureReason: 'placeholder', remaining: ['[TBD]'] })
    expect(rewrite).not.toHaveBeenCalled()
  })

  it('a rewrite that offers no change is declined, and holds', async () => {
    const text = 'The board approved the plan, but the supplied coverage does not say who voted.'
    const { record } = await enforceReaderNotes({ fields: fields(text), rewrite: vi.fn(async () => new Map<number, string>()) })
    expect(record).toMatchObject({ status: 'held', failureReason: 'rewrite_declined' })
  })

  it('holds when the rewrite fails or there is no time for it', async () => {
    const text = 'The board approved the plan, but the supplied coverage does not say who voted.'
    const failed = await enforceReaderNotes({ fields: fields(text), rewrite: vi.fn(async () => 'failed' as const) })
    expect(failed.record).toMatchObject({ status: 'held', failureReason: 'rewrite_failed' })
    const rewrite = vi.fn()
    const late = await enforceReaderNotes({ fields: fields(text), rewrite, deadlineAt: 1_000, now: () => 0 })
    expect(late.record).toMatchObject({ status: 'held', failureReason: 'rewrite_no_time' })
    expect(rewrite).not.toHaveBeenCalled()
  })

  it('an exact-copy piece is flagged only: never cut, rewritten or held', async () => {
    const rewrite = vi.fn()
    const { changes, record } = await enforceReaderNotes({ fields: fields(NDTV_BODY), operatorCopyOnly: true, rewrite })
    expect(changes).toEqual([])
    expect(record.status).toBe('flagged')
    expect(record.operatorWords).toEqual(['No decision was reported in the supplied coverage.'])
    expect(rewrite).not.toHaveBeenCalled()
  })
})

describe('the text payload and the caption', () => {
  const payload = {
    content: { body: NDTV_BODY, title: 'Recognition Requires Verification', metadata: { requested_format: 'A short post based on the supplied NDTV article' } },
    quality_checks: { source_grounded: 'pass - supported by the supplied excerpts' },
  }

  it('reads every reader-facing string, never the metadata or the self-report', () => {
    const paths = readerTextFields(payload).map((field) => field.path.join('.'))
    expect(paths).toEqual(['content.body', 'content.title'])
  })

  it('cuts the note from the body and records the check on quality_checks', async () => {
    const result = await enforceReaderNotesOnText(payload, {})
    expect(result?.content.content.body).not.toContain('supplied coverage')
    expect(result?.content.content.metadata.requested_format).toContain('supplied NDTV article')
    expect(result?.content.quality_checks.source_grounded).toBe(payload.quality_checks.source_grounded)
    expect(result?.record.status).toBe('repaired')
    expect((result?.content.quality_checks as Record<string, unknown>).reader_note_check).toEqual(result?.record)
  })

  it('cuts the note from a caption and records the check on carousel_copy', async () => {
    const copy = { caption: 'Rates rose. The supplied coverage does not name the banks.\n\nSources:\n1. x.com — https://x.com/a', slides: [] }
    const result = await enforceReaderNotesOnCaption(copy, {})
    expect(result?.carouselCopy.caption).toBe('Rates rose.\n\nSources:\n1. x.com — https://x.com/a')
    expect(result?.carouselCopy.reader_note_check).toMatchObject({ status: 'repaired' })
  })
})

describe('recheckReaderNotesOnText — after the §15 repair', () => {
  it('holds a note the repair brought back, and leaves a clean body alone', async () => {
    const checked = await enforceReaderNotesOnText({ content: { body: 'Rates rose. Loans fell.' }, quality_checks: {} }, {})
    expect(checked?.record.status).toBe('passed')
    const clean = recheckReaderNotesOnText(checked!.content, {})
    expect(clean).toBeNull()
    const repaired = { ...checked!.content, content: { body: 'Rates rose. The supplied coverage does not name the banks.' } }
    const recheck = recheckReaderNotesOnText(repaired, {})
    expect(recheck?.record).toMatchObject({ status: 'held', failureReason: 'after_guideline_repair', remaining: ['The supplied coverage does not name the banks.'] })
    expect(recheck?.content.content.body).toBe(repaired.content.body)
    // The operator's exact copy is theirs, reworded by the repair or not.
    expect(recheckReaderNotesOnText(repaired, { operatorCopyOnly: true })).toBeNull()
  })
})

describe('readerNoteHold', () => {
  const heldRecord = {
    version: 1,
    status: 'held',
    holdReason: 'reader_notes',
    checkedAt: '2026-10-02T00:00:00.000Z',
    found: ['The board approved the plan, but the supplied coverage does not say who voted.'],
    cut: [],
    remaining: ['The board approved the plan, but the supplied coverage does not say who voted.'],
    operatorWords: [],
    rewritten: null,
    failureReason: 'rewrite_failed',
  }

  it('is null with no record, and empty for a passed one', () => {
    expect(readerNoteHold({ content: { content: { body: 'x' } } })).toBeNull()
    expect(readerNoteHold({ carousel_copy: { caption: 'x', reader_note_check: { ...heldRecord, status: 'passed', remaining: [] } } })).toEqual([])
  })

  it('holds while the note is still on the current text; an edit that removes it lifts the hold', () => {
    const body = `Officials met. ${heldRecord.remaining[0]}`
    const held = { content: { content: { body }, quality_checks: { reader_note_check: heldRecord } } }
    expect(readerNoteHold(held)).toEqual(heldRecord.remaining)
    const edited = { content: { content: { body: 'Officials met. The board approved the plan.' }, quality_checks: { reader_note_check: heldRecord } } }
    expect(readerNoteHold(edited)).toEqual([])
  })

  it('reads a carousel caption record', () => {
    expect(readerNoteHold({ carousel_copy: { caption: heldRecord.remaining[0], reader_note_check: heldRecord } })).toEqual(heldRecord.remaining)
  })
})

describe('ENG-1528 — notes a writer leaves in a piece written from a client idea (staging 142034af)', () => {
  it('on an idea piece, flags the aside to the reviewer and the talk about the client\'s material', () => {
    expect(isReaderNote('That figure and date require human verification before publication.', [], true)).toBe(true)
    expect(isReaderNote('The figure needs to be confirmed before publishing.', [], true)).toBe(true)
    expect(isReaderNote('The client’s material states that Torchlight 10 reached its 1,000th school in 2025.', [], true)).toBe(true)
    expect(isReaderNote('This comes from the knowledge shelf.', [], true)).toBe(true)
  })

  it('cuts the staging sentences from an idea script and keeps the rest', () => {
    const text = 'First, the team listens to the head teacher. The client’s material states that we reached our 1,000th school in 2025. That figure and date require human verification before publication. Then it maps the nearest charging point.'
    expect(findReaderNotes(text, { clientIdea: true }).stripped).toBe('First, the team listens to the head teacher. Then it maps the nearest charging point.')
  })

  it('the pipeline\'s entry points carry the flag: an idea script\'s body and caption are cut (review round 2)', async () => {
    const body = 'First, the team listens to the head teacher. The client’s material states that we reached our 1,000th school in 2025. That figure and date require human verification before publication. Then it maps the nearest charging point.'
    const text = await enforceReaderNotesOnText({ content: { body }, quality_checks: {} }, { clientIdea: true })
    expect(text?.content.content.body).toBe('First, the team listens to the head teacher. Then it maps the nearest charging point.')
    const caption = await enforceReaderNotesOnCaption({ caption: body, slides: [] }, { clientIdea: true })
    expect(caption?.carouselCopy.caption).toBe('First, the team listens to the head teacher. Then it maps the nearest charging point.')
    // Without the flag, the same body is left as written.
    expect((await enforceReaderNotesOnText({ content: { body }, quality_checks: {} }, {}))?.content.content.body).toBe(body)
  })

  it('never reads those patterns on any other piece — the same words are news there (review of the first cut)', () => {
    const news = 'Dubai tightened rules on Monday. Under the new rules, influencer adverts must be verified by the National Media Council before posting. Fines reach AED 1 million.'
    expect(findReaderNotes(news).notes).toEqual([])
    expect(isReaderNote('Scientists caution the findings need to be confirmed by other teams before publication.')).toBe(false)
    expect(isReaderNote('Police seized the client\'s notes during the raid.')).toBe(false)
    expect(isReaderNote('A World Bank knowledge brief published in June found that 70% of children cannot read.')).toBe(false)
  })

  it('leaves news wording alone even on an idea piece', () => {
    expect(isReaderNote('The ministry needs to confirm the figures before publication of the budget.', [], true)).toBe(false)
    expect(isReaderNote('A World Bank knowledge brief published in June found that 70% of children cannot read.', [], true)).toBe(false)
  })
})
