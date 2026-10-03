import { describe, expect, it } from 'vitest'
import {
  brandEndCardAsked,
  brandEndCardCopy,
  END_CARD_FALLBACK_HEADLINE,
  endCardBrandName,
  readsAsEndCard,
} from '@/lib/content/carousel-end-card'

describe('ENG-995 — the brand end card says "Follow <brand> for more", once', () => {
  const A47 = ['A47 social posts']

  it.each([
    ['Follow A47 for more', A47, 'A47'],
    ['follow A47 social posts for more.', A47, 'A47 social posts'],
    ['Follow @torchlight10 for more!', ['Torchlight10'], 'torchlight10'],
    ['Follow Torchlight 10 for more', ['Torchlight 10'], 'Torchlight 10'],
  ])('reads the client\'s name out of "%s"', (headline, names, brand) => {
    expect(endCardBrandName(headline, names)).toBe(brand)
  })

  it.each([
    ['Who\'s watching with you?', A47],
    ['Follow us for more', A47],
    ['Follow A47 for more stories like this', A47],
    ['Follow the people who broke the Gulf Cup story first for more', A47],
    // Review round 1 — the article's outlet, or no client name known at all.
    ['Follow Reuters for more', A47],
    ['Follow this story for more', A47],
    ['Follow A47 for more', []],
    // Review round 2 — a stray word from the middle of the workspace's label.
    ['Follow posts for more', A47],
    ['Follow social posts for more', A47],
  ])('names no client in "%s"', (headline, names) => {
    expect(endCardBrandName(headline, names)).toBeNull()
  })

  it('keeps the writer\'s follow line and drops everything else on the card', () => {
    expect(brandEndCardCopy({ headline: 'Follow A47 for more' }, { brandNames: A47 })).toEqual({
      headline: 'Follow A47 for more', highlight_phrase: 'A47', body: '', secondary_body: '', eyebrow: '',
    })
  })

  it('falls back to the plain follow line when the writer wrote anything else (prod dca6e9d0)', () => {
    expect(brandEndCardCopy({ headline: 'Who\'s watching with you?' }, { brandNames: A47 })).toEqual({
      headline: END_CARD_FALLBACK_HEADLINE, highlight_phrase: '', body: '', secondary_body: '', eyebrow: '',
    })
    expect(brandEndCardCopy({ headline: 'Follow Reuters for more' }, { brandNames: A47 }).headline).toBe('Follow us for more')
    expect(brandEndCardCopy({})).toMatchObject({ headline: 'Follow us for more' })
  })

  it('never puts an English line on a deck in another language: the writer\'s own short line stands', () => {
    expect(brandEndCardCopy({ headline: 'Ikuti A47 untuk lebih banyak berita' }, { brandNames: A47, english: false })).toEqual({
      headline: 'Ikuti A47 untuk lebih banyak berita', highlight_phrase: '', body: '', secondary_body: '', eyebrow: '',
    })
    expect(brandEndCardCopy({ headline: '', body: 'Ikuti kami untuk berita lanjut' }, { english: false }).headline).toBe('Ikuti kami untuk berita lanjut')
    expect(brandEndCardCopy({}, { english: false }).headline).toBe('')
    expect(brandEndCardCopy({}, { english: false, brandNames: A47 })).toMatchObject({ headline: 'A47', highlight_phrase: 'A47' })
  })

  it('tells the writer\'s own end card from an extra story slide', () => {
    expect(readsAsEndCard({ headline: 'Follow A47 for more', body: '' })).toBe(true)
    expect(readsAsEndCard({ headline: 'The founder\'s last lesson', body: 'She kept the shop open for 30 years.' })).toBe(false)
    // Review round 2 — a story slide that says "follow" carries the story's figures; the client's own name may carry digits.
    expect(readsAsEndCard({ headline: 'Follow the money', body: 'RM2.4 billion moved through three accounts.' })).toBe(false)
    expect(readsAsEndCard({ headline: 'Follow Torchlight 10 for more', body: '' }, { brandNames: ['Torchlight 10'] })).toBe(true)
    // Another language: judged by its shape alone.
    expect(readsAsEndCard({ headline: 'Ikuti A47 untuk berita lanjut', body: '' }, { english: false })).toBe(true)
    expect(readsAsEndCard({ headline: 'Harga minyak naik', body: 'Brent naik 4% minggu ini.' }, { english: false })).toBe(false)
    expect(readsAsEndCard({ headline: 'Pasaran kekal tenang', body: 'Pelabur menunggu keputusan bank pusat.' }, { english: false })).toBe(false)
  })

  it('is asked for by the format intent or by the brand\'s "always end with a follow slide" switch (ENG-997)', () => {
    expect(brandEndCardAsked({ endCard: true })).toBe(true)
    expect(brandEndCardAsked({})).toBe(false)
    expect(brandEndCardAsked(null)).toBe(false)
    expect(brandEndCardAsked({}, { always: true })).toBe(true)
    expect(brandEndCardAsked(null, { always: true })).toBe(true)
    expect(brandEndCardAsked({}, { always: false })).toBe(false)
    expect(brandEndCardAsked({ endCard: true }, { always: false })).toBe(true)
    expect(brandEndCardAsked({}, null)).toBe(false)
  })

  it('names the handle Brand Setup stores, whatever the writer named (ENG-997)', () => {
    expect(brandEndCardCopy({ headline: 'Follow A47 for more' }, { brandNames: A47, handle: 'a47news' })).toEqual({
      headline: 'Follow @a47news for more', highlight_phrase: '@a47news', body: '', secondary_body: '', eyebrow: '',
    })
    expect(brandEndCardCopy({}, { handle: '@a47news' }).headline).toBe('Follow @a47news for more')
    // No handle: today's line.
    expect(brandEndCardCopy({ headline: 'Follow A47 for more' }, { brandNames: A47, handle: null }).headline).toBe('Follow A47 for more')
    // Another language keeps the writer's own line; with none, the handle needs no translation.
    expect(brandEndCardCopy({ headline: 'Ikuti A47 untuk berita lanjut' }, { english: false, handle: 'a47news' }).headline).toBe('Ikuti A47 untuk berita lanjut')
    expect(brandEndCardCopy({}, { english: false, brandNames: A47, handle: 'a47news' })).toMatchObject({ headline: '@a47news', highlight_phrase: '@a47news' })
    expect(readsAsEndCard({ headline: 'Follow @a47news for more', body: '' })).toBe(true)
  })
})
