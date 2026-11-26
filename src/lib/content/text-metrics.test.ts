import { describe, expect, it } from 'vitest'
import { measureLineWidth, wrapAndClampLines } from '@/lib/content/text-metrics'

const words = (lines: string[]) => lines.join(' ').replace(/…$/u, '').split(' ')

describe('wrapAndClampLines', () => {
  it('ENG-2434 — a cut line ends on a whole word, never inside one ("traditiona…")', () => {
    const text = 'Beyond traditional Bengali music and modern disco beats'
    const source = text.split(' ')
    for (const width of [160, 200, 260, 320]) {
      const lines = wrapAndClampLines(text, width, 28, 400, 2)
      expect(lines.length).toBeLessThanOrEqual(2)
      expect(lines.at(-1)!.endsWith('…')).toBe(true)
      // Every drawn word is a whole word of the copy, in order.
      expect(words(lines)).toEqual(source.slice(0, words(lines).length))
      for (const line of lines) expect(measureLineWidth(line, 28, 400)).toBeLessThanOrEqual(width)
    }
  })

  it('ENG-2434 — when no whole word of the rest fits beside "…", the line before ends on it', () => {
    const width = measureLineWidth('Beyond…', 28, 400) + 2
    expect(measureLineWidth('traditional…', 28, 400)).toBeGreaterThan(width)
    expect(wrapAndClampLines('Beyond traditional Bengali music', width, 28, 400, 2)).toEqual(['Beyond…'])
  })

  it('ENG-2434 — a box too narrow for one word and the "…" keeps that word whole, unmarked', () => {
    const width = measureLineWidth('Beyond', 28, 400) + 1
    expect(measureLineWidth('Beyond…', 28, 400)).toBeGreaterThan(width)
    expect(wrapAndClampLines('Beyond traditional Bengali music', width, 28, 400, 2)).toEqual(['Beyond'])
  })

  it('a cut never ends on a dangling comma or dash before the "…"', () => {
    const width = measureLineWidth('Fine, then gone', 28, 400)
    const [line] = wrapAndClampLines('Fine, then gone — and more words after it', width, 28, 400, 1)
    expect(line).toMatch(/[^\s,–—-]…$/u)
  })

  it('copy that fits is returned whole, with no "…"', () => {
    expect(wrapAndClampLines('Beyond traditional', 1000, 28, 400, 2)).toEqual(['Beyond traditional'])
  })

  it('only a lone word too wide for the box is cut inside', () => {
    const [line] = wrapAndClampLines('Supercalifragilistic', 80, 28, 400, 1)
    expect(line.endsWith('…')).toBe(true)
    expect(line.length).toBeGreaterThan(1)
  })
})
