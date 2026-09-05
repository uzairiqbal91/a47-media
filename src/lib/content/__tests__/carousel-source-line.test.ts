import { describe, expect, it } from 'vitest'
import { carouselSourceLine } from '@/lib/content/render-html-carousel'

/**
 * ENG-416 — the source footer must name PUBLISHERS, not restate article headlines.
 *
 * The regression: `sourceNames` resolved `name → title → publisher → url`, but production
 * `news.sources` rows carry `source_name`, never `name` or `publisher`. Sampled 17 live rows:
 * 0 had `name`, 0 had `publisher`, 17 had `title`. So it fell through to `title` on EVERY run and
 * emitted three concatenated headlines — ~190 characters — into a footer strip sized for ~45.
 *
 * Measured consequence (2026-08-30, slide 1 of a live 5-slide carousel): the rendered text reached
 * y=1347 on a 1350px canvas, 2px of clearance where 68px is required. The model had been given the
 * safe margin explicitly and was simultaneously handed copy that could not fit inside it.
 */
describe('carouselSourceLine', () => {
  it('uses source_name, the field production rows actually carry', () => {
    expect(carouselSourceLine([
      { url: 'https://www.freemalaysiatoday.com/x', title: 'Review all colonial-era laws, says Ramkarpal', source_name: 'Free Malaysia Today' },
      { url: 'https://www.thevibes.com/y', title: "Abolish 'Colonial-era' Sedition Act", source_name: 'The Vibes' },
    ])).toBe('Free Malaysia Today · The Vibes')
  })

  it('never emits an article headline as a source name', () => {
    const line = carouselSourceLine([
      { url: 'https://www.freemalaysiatoday.com/x', title: 'Time to repeal draconian colonial-era laws, Ramkarpal tells govt after PM UiTM speech' },
    ])
    expect(line).not.toContain('Ramkarpal')
    expect(line).not.toContain('repeal')
    // falls back to the host, which is a publisher identity
    expect(line).toBe('freemalaysiatoday.com')
  })

  it('bounds the whole line so it cannot outgrow the footer slot', () => {
    const line = carouselSourceLine(
      Array.from({ length: 3 }, (_, i) => ({ source_name: `${'Extremely Long Publisher Name '.repeat(4)}${i}` })),
    )
    expect(line.length).toBeLessThanOrEqual(120)
  })

  it('still reads a plain URL string, and drops the www prefix', () => {
    expect(carouselSourceLine(['https://www.malaysiakini.com/news/1'])).toBe('malaysiakini.com')
  })

  it('keeps at most three publishers', () => {
    expect(carouselSourceLine([
      { source_name: 'One' }, { source_name: 'Two' }, { source_name: 'Three' }, { source_name: 'Four' },
    ])).toBe('One · Two · Three')
  })

  it('returns an empty string when there are no sources', () => {
    expect(carouselSourceLine(undefined)).toBe('')
    expect(carouselSourceLine([])).toBe('')
  })
})
