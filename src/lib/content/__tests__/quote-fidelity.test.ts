import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { carouselCopyTexts, quoteEvidence, quotedSpans, quotesNotInEvidence, unquoteCarouselCopy, unquoteSpans } from '@/lib/content/quote-fidelity'
import { VERBATIM_QUOTES_LABEL, VIDEO_SUMMARY_LABEL } from '@/lib/ingest/youtube-quote-bank-format'
import { WRITER_RETRY_FEEDBACK, writerRetryTag } from '@/lib/automation/writer-retry'

const EVIDENCE = quoteEvidence({
  title: 'The real price of going public',
  deep_research_article: 'Gary Ting said: "The founders cannot treat the company like his ATM machine after the company is listed."',
  sources: [
    { url: 'https://example.my/a', excerpt: 'Jumlah keseluruhan calon yang disahkan bertanding ialah 79 orang, kata pegawai itu.' },
    {
      url: 'https://www.youtube.com/watch?v=x',
      source_class: 'video',
      excerpt: `[Spoken on camera] ${VERBATIM_QUOTES_LABEL} [45:22] Gary Ting: "Preparation for an IPO starts two years before you file." ${VIDEO_SUMMARY_LABEL} Ting says listing changes everything for the founders.`,
    },
  ],
})

describe('ENG-1820 (3/4) — quotation marks mean their exact words', () => {
  it('finds spans in every kind of quotation mark, ignoring short terms', () => {
    expect(quotedSpans('He called it "smart money" and said «we will never sell our shares» and ‘we keep every promise we make’')).toEqual(['we will never sell our shares', 'we keep every promise we make'])
  })

  it('a quote from the article, from a source excerpt, or a video\'s verbatim section passes', () => {
    expect(quotesNotInEvidence(['“The founders cannot treat the company like his ATM machine.” — Gary Ting'], EVIDENCE)).toEqual([])
    expect(quotesNotInEvidence(['"Jumlah keseluruhan calon yang disahkan bertanding ialah 79 orang,"'], EVIDENCE)).toEqual([])
    expect(quotesNotInEvidence(['"Preparation for an IPO starts two years before you file" — Gary Ting'], EVIDENCE)).toEqual([])
    // An ellipsis may join two exact parts.
    expect(quotesNotInEvidence(['"The founders cannot treat the company … after the company is listed"'], EVIDENCE)).toEqual([])
  })

  it('a paraphrase, a changed word, or the VIDEO SUMMARY in quotation marks fails', () => {
    expect(quotesNotInEvidence(['"Founders cannot use a listed company as a personal ATM"'], EVIDENCE)).toHaveLength(1)
    expect(quotesNotInEvidence(['"The founders cannot treat the firm like his ATM machine"'], EVIDENCE)).toHaveLength(1)
    expect(quotesNotInEvidence(['"listing changes everything for the founders"'], EVIDENCE)).toHaveLength(1)
    expect(quotesNotInEvidence(['Preparation takes two years, Ting says.'], EVIDENCE)).toEqual([])
  })

  it('an example in quotation marks — a question, or a line after Before:/After:/Try: — is not checked', () => {
    expect(quotesNotInEvidence(['Before: “Draft an update email about the project.”'], EVIDENCE)).toEqual([])
    expect(quotesNotInEvidence(['“What do you earn now?” You can answer a different question.'], EVIDENCE)).toEqual([])
    expect(quotesNotInEvidence(['Try: "Summarise this thread in three bullets"'], EVIDENCE)).toEqual([])
    // Somebody's words after a colon are still checked.
    expect(quotesNotInEvidence(['Ting: "Founders cannot use a listed company as a personal ATM"'], EVIDENCE)).toHaveLength(1)
  })

  it('a miss loses its quotation marks — any kind, mixed or spaced — in every field; the words stay', () => {
    const value = { slides: [{ headline: 'Ting on listing', body: '" Founders cannot use it as an ATM forever ” — Gary Ting', highlight_phrase: 'listing' }], caption: 'Ting: «Founders cannot use it as an ATM forever».' }
    const bad = quotesNotInEvidence(carouselCopyTexts(value), EVIDENCE)
    const fixed = unquoteCarouselCopy(value, bad)
    expect(fixed.slides[0].body).toBe('Founders cannot use it as an ATM forever — Gary Ting')
    expect(fixed.caption).toBe('Ting: Founders cannot use it as an ATM forever.')
    expect(fixed.slides[0].highlight_phrase).toBe('listing')
    expect(unquoteSpans('“a b c d”', ['a b c d'])).toBe('a b c d')
  })

  it('the writer retry names the reason and is countable', () => {
    expect(writerRetryTag('writer.carousel', 'invented_quote')).toBe('writer.carousel.retry-quote')
    expect(WRITER_RETRY_FEEDBACK.invented_quote).toMatch(/ONLY\s+around words the article itself puts in quotation marks/)
  })

  it('is wired into the carousel writer (after the Sources check) AND on what ships; skipped for own copy', () => {
    const source = readFileSync(join(process.cwd(), 'src/lib/automation/pipeline.ts'), 'utf8')
    const region = source.slice(source.indexOf("step: 'carousel-copy'"), source.indexOf("step: 'carousel-copy'") + 6_000)
    expect(region).toContain('quotesNotInEvidence(carouselCopyTexts(value), carouselQuoteEvidence)')
    expect(region).toContain("reason: 'invented_quote' as const")
    expect(region.indexOf('if (!operatorCopy)')).toBeGreaterThan(region.indexOf('hasUntrustedSourcesMarker(value)'))
    expect(source).toContain('quotesNotInEvidence(carouselCopyTexts(carouselCopyDraft), carouselQuoteEvidence)')
    expect(source).toContain('const carouselCopy = operatorCopy || exactDeck')
    expect(source).toContain('From a video, only its verbatim quotes are quotable, never its summary.')
  })
})
