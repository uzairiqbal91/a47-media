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

  it('keeps a whole Urdu sentence that fits, with its own ending', () => {
    const body = 'قیمت میں اضافہ ہوا۔ نیپرا نے بجلی کی فی یونٹ قیمت میں 3.25 روپے اضافے کی منظوری دے دی۔'
    expect(shortened(body, 6, 'ur')).toContain('قیمت میں اضافہ ہوا۔')
  })
})
