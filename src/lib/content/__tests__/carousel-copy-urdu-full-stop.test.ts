// @vitest-environment node
/** ENG-2366 — "۔" and "؟" end a sentence: a shortened Urdu or Arabic body kept them and got a "." as well. */
import { describe, expect, it } from 'vitest'

import { carouselBodyFallbackCandidates } from '../carousel-copy-fit'

const shortened = (body: string, maxWords: number, language: string) => carouselBodyFallbackCandidates({
  current: { headline: 'پاکستان میں بجلی کی قیمت', body },
  planned: [],
  slot: { maxWords, maxCharacters: 400 },
  completeProse: true,
  language,
} as never).map((candidate) => candidate.text)

describe('Urdu and Arabic sentence ends', () => {
  it('never adds a second full stop', () => {
    const urdu = 'نیپرا نے بجلی کی فی یونٹ قیمت میں 3.25 روپے اضافے کی منظوری دے دی۔ اطلاق یکم نومبر سے ہوگا۔'
    for (const words of [4, 6, 9, 14, 30]) for (const text of shortened(urdu, words, 'ur')) expect(text, text).not.toMatch(/[۔؟]["'”’)]*\./u)
    const arabic = 'هل ترتفع أسعار الكهرباء في دبي هذا العام؟ تقول الهيئة إن الأسعار ثابتة.'
    for (const words of [4, 6, 9, 30]) for (const text of shortened(arabic, words, 'ar')) expect(text, text).not.toMatch(/؟\./u)
  })

  it('review — a clause cut at ؛ or closed by a quote mark ends once, an Urdu one in ۔', () => {
    const cut = shortened('قیمت میں اضافہ ہوا؛ نیپرا نے بجلی کی فی یونٹ قیمت میں 3.25 روپے اضافے کی منظوری دے دی۔', 4, 'ur')
    for (const text of cut) expect(text, text).not.toMatch(/[؛،۔؟][“”»"]*[.۔]/u)
    expect(cut).toContain('قیمت میں اضافہ ہوا۔')
    for (const text of shortened('وزیر نے کہا ”قیمت میں اضافہ ہوا۔“ اطلاق یکم نومبر سے ہوگا۔', 8, 'ur')) expect(text, text).not.toMatch(/۔[“”»"]*\./u)
  })

  it('review 2 — English quoting Urdu ends in ".", and a clause that already ends keeps its ending', () => {
    for (const text of shortened('The minister wrote about the price, and then said: قیمت میں اضافہ ہوا۔', 5, 'ur')) expect(text, text).not.toMatch(/[a-z]۔/iu)
    for (const text of shortened('وزیر نے کہا "قیمت میں اضافہ ہوا۔"، پھر وہ اجلاس سے چلے گئے اور کسی سوال کا جواب نہیں دیا۔', 7, 'ur')) expect(text, text).not.toMatch(/۔["”“»]*[.۔]/u)
  })

  it('keeps a whole Urdu sentence that fits, with its own ending', () => {
    const body = 'قیمت میں اضافہ ہوا۔ نیپرا نے بجلی کی فی یونٹ قیمت میں 3.25 روپے اضافے کی منظوری دے دی۔'
    expect(shortened(body, 6, 'ur')).toContain('قیمت میں اضافہ ہوا۔')
  })
})
