/**
 * ENG-2353 (staging deck 5dd61d9c, slide 3): a body that did not fit was cut at a word, and the slide read
 * "Nvidia’s chief financial officer is." An English body now ends at a whole clause, or is set smaller, or is
 * left out. Every other language is shortened as before.
 */
import { describe, expect, it } from 'vitest'
import { carouselBodyFallbackCandidates, fitCarouselCopyWithFallback } from '@/lib/content/carousel-copy-fit'
import { isEnglishText } from '@/lib/content/carousel-copy-meaning'

const shortened = (body: string, maxWords = 40, language?: string) => carouselBodyFallbackCandidates({
  current: { headline: 'x', body },
  planned: [],
  slot: { maxWords, maxCharacters: 400 },
  completeProse: true,
  ...(language ? { language } : {}),
}).filter((candidate) => candidate.fallback === 'shortened').map((candidate) => candidate.text)

const KRESS = 'Nvidia’s chief financial officer is serving as interim CEO during the search.'

describe('an English body is only shortened at a whole clause', () => {
  it('the reported sentence keeps its whole clause, and no half of it', () => {
    expect(shortened(KRESS)).toEqual(['Nvidia’s chief financial officer is serving as interim CEO.'])
    expect(shortened(KRESS, 6)).toEqual([])
  })

  // Drawn on real slides before this: each body, and the only cuts it now offers.
  it.each([
    ['He announced the end of his international career in November 2026, after 23 years representing Portugal.', [
      'He announced the end of his international career in November 2026.',
      'He announced the end of his international career.',
    ]],
    ['Ronaldo finished with 146 goals in 234 appearances for Portugal, both men\'s international records.', [
      'Ronaldo finished with 146 goals in 234 appearances for Portugal.',
      'Ronaldo finished with 146 goals in 234 appearances.',
      'Ronaldo finished with 146 goals.',
    ]],
    ['Portugal won the competition twice during Ronaldo’s international career: in 2019 and 2025.', [
      'Portugal won the competition twice during Ronaldo’s international career.',
      'Portugal won the competition twice.',
    ]],
    ['Its score in this separate category was 88.60, just above South African Airways at 88.58.', [
      'Its score in this separate category was 88.60, just above South African Airways.',
      'Its score in this separate category was 88.60.',
    ]],
    ['In his interview with David Senra, Ricci says free cash flow and financial strength matter in capital-intensive aviation.', [
      'In his interview with David Senra, Ricci says free cash flow and financial strength matter.',
    ]],
    ['Portugal’s longest international career ends.', []],
    ['Ronaldo remains an Al Nassr player.', []],
  ])('%s', (body, cuts) => {
    expect(shortened(body, 40, 'en')).toEqual(cuts)
  })

  it('keeps a list, a date and a name together, and never drops what "to" asks of someone', () => {
    const cuts = [
      ...shortened('You learn through direct instruction, observation, and practice in a supportive setting.'),
      ...shortened('What’s On lists four venues, with events running from December 1, 2026, to January 10, 2027.'),
      ...shortened('A social-media account asks families to pay upfront to reserve a worker.'),
    ]
    expect(cuts).toEqual(expect.arrayContaining(['You learn through direct instruction.', 'What’s On lists four venues.']))
    for (const cut of ['You learn through direct instruction, observation.', 'What’s On lists four venues, with events running from December 1, 2026, to January 10.', 'A social-media account asks families.']) {
      expect(cuts).not.toContain(cut)
    }
  })

  it('never ends on "only", "just" or "even" (review of #2745)', () => {
    for (const word of ['only', 'just', 'even']) {
      const cuts = shortened(`The bank will cut 400 jobs ${word} after the merger closes in March.`)
      expect(cuts).not.toContain(`The bank will cut 400 jobs ${word}.`)
    }
  })

  it('still keeps whole sentences first', () => {
    expect(shortened('Every director voted to accept his resignation. The board made clear: he won\'t come back as CEO. Nvidia is now hunting for a permanent leader.')).toEqual([
      'Every director voted to accept his resignation. The board made clear: he won\'t come back as CEO.',
      'Every director voted to accept his resignation.',
    ])
    // "Corp." does not end a sentence.
    expect(shortened('Nvidia Corp. named an interim CEO in a filing on Monday. A search is under way.')).not.toContain('Nvidia Corp.')
  })

  it.each([
    'The committee will decide if the plan is approved by the board.',
    'When rates fall, banks lend more.',
    'The plan to open five stores in Penang by 2027 was dropped.',
    'The firm that makes chips for Apple said so.',
    'Ricci says a proposed aircraft purchase in 2013 led to an offer.',
    'Will rates fall in 2027?',
    'They face a large, growing market of buyers.',
    'The deal closes unless regulators object in March.',
  ])('never half a thought: %s', (body) => {
    for (const cut of shortened(body, 40, 'en')) {
      expect(cut).not.toMatch(/\b(?:is|are|was|were|will|can|the|a|an|of|and|or|to|in|on|at|for|from|with|that|which|if|by)\.$/i)
      expect([
        'The committee will decide.', 'When rates fall.', 'The plan to open five stores.', 'The plan to open five stores in Penang.',
        'The firm that makes chips.', 'Ricci says a proposed aircraft purchase.', 'Will rates fall.', 'They face a large.', 'The deal closes.',
      ]).not.toContain(cut)
    }
  })
})

describe('other languages are shortened as before', () => {
  it.each([
    ['ms', 'Kerajaan Johor menetapkan tempoh pelanjutan penutupan.', 4, ['Kerajaan Johor menetapkan tempoh.', 'Kerajaan Johor menetapkan.', 'Kerajaan Johor.']],
    ['ar', 'أعلنت الشركة عن نتائج الربع الثالث.', 4, ['أعلنت الشركة عن نتائج.', 'أعلنت الشركة عن.', 'أعلنت الشركة.', 'أعلنت.']],
    ['ur', 'کمپنی نے تیسری سہ ماہی کے نتائج جاری کیے.', 3, ['کمپنی نے تیسری.', 'کمپنی نے.', 'کمپنی.']],
    ['fr', 'La société publie ses résultats trimestriels lundi.', 3, ['La société publie.', 'La société.', 'La.']],
  ])('%s', (language, body, cap, cuts) => {
    expect(shortened(body, cap, language)).toEqual(cuts)
    // Never recorded: read from its own words, with the same result.
    expect(shortened(body, cap)).toEqual(cuts)
  })

  it('an English-looking line in a deck recorded in another language is not judged by English rules', () => {
    expect(isEnglishText(KRESS, { language: 'ms' })).toBe(false)
    expect(isEnglishText(KRESS, { language: 'en-GB' })).toBe(true)
    expect(isEnglishText(KRESS, undefined)).toBe(true)
    // A Malay line in a deck recorded as English still marks itself.
    expect(isEnglishText('Kerajaan belum mengumumkan keputusan.', { language: 'en' })).toBe(false)
  })
})

describe('leaving the body out is the last step', () => {
  const slot = { presence: 'optional', minWords: 1, maxWords: 40, minLines: 1, targetLines: 2, maxLines: 3, maxCharacters: 400 }
  const slots = {
    archetype: { role: 'evidence' },
    headline: slot,
    body: slot,
    safeArea: { slots: { headline: { budget: { minFontSizePx: 40 } }, body: { budget: { minFontSizePx: 20 } } } },
  } as unknown as Parameters<typeof fitCarouselCopyWithFallback>[0]['slots']
  const fit = (body: string, room: number, extra: Partial<Parameters<typeof fitCarouselCopyWithFallback>[0]> = {}) => fitCarouselCopyWithFallback({
    current: { headline: 'Kress takes the wheel', body },
    planned: [],
    slots,
    overflow: { headline: false, body: true },
    layout: async (copy) => ({ headline: { truncated: false }, body: { truncated: (copy.body ?? '').length > room } }),
    ...extra,
  })

  it('keeps a whole clause that fits, and leaves the body out only when none does', async () => {
    expect((await fit(KRESS, 60, { bodyLastResort: 'leave_out' }))?.copy.body).toBe('Nvidia’s chief financial officer is serving as interim CEO.')
    const out = await fit(KRESS, 40, { bodyLastResort: 'leave_out' })
    expect(out?.copy).toMatchObject({ headline: 'Kress takes the wheel', body: '' })
    // Flagged for review like any shortened body.
    expect(out?.fallback).toEqual({ body: 'shortened' })
    expect(await fit(KRESS, 40)).toBeNull()
  })

  // Second review of #2745 — each has the cut it had before ENG-2353, rather than a clipped or withheld slide.
  it.each([
    ['Het bedrijf opent volgend jaar vijf nieuwe winkels.', 'Het bedrijf opent volgend.'], // Dutch
    ['O governo anunciou novas medidas para os bancos.', 'O governo anunciou novas.'], // Portuguese
    ['Perusahaan membuka lima toko baru bulan depan.', 'Perusahaan membuka lima toko.'], // Indonesian
    ['Tesla shares fell sharply Monday.', 'Tesla shares fell sharply.'],
  ])('a body only its recorded language calls English is never left out, and is cut as before: %s', async (body, cut) => {
    const fourWords = { ...slots, body: { ...slots.body, maxWords: 4 } }
    for (const bodyLastResort of ['leave_out', 'cut'] as const) {
      expect((await fit(body, 400, { slots: fourWords, bodyLastResort, language: 'en' }))?.copy.body).toBe(cut)
    }
    expect(await fit(body, 400, { slots: fourWords, language: 'en' })).toBeNull()
  })

  it('a required English body keeps its whole clauses first, then is cut as before, a word that needs more last', async () => {
    const kept = async (room: number) => (await fit(KRESS, room, { bodyLastResort: 'cut', language: 'en' }))?.copy.body
    expect(await kept(60)).toBe('Nvidia’s chief financial officer is serving as interim CEO.')
    // "…officer is serving as interim." fits 56 and is no clause; "…officer is." (36) comes after every other cut.
    expect(await kept(50)).toBe('Nvidia’s chief financial officer is serving.')
    expect(await kept(38)).toBe('Nvidia’s chief financial officer.')
    expect((await fit('That was the starting fleet in the account of building the company.', 10, { bodyLastResort: 'cut' }))?.copy.body).toBe('That was.')
  })

  it('never leaves out a quotation or another language\'s body', async () => {
    expect(await fit('“It was time to pass it on to the future,” he said.', 10, { bodyLastResort: 'leave_out' })).toBeNull()
    expect(await fit('Kerajaan menetapkan tempoh.', 3, { bodyLastResort: 'leave_out', language: 'ms' })).toBeNull()
  })
})
