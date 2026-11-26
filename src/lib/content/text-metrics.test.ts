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

  it('ENG-2434 review — a box too narrow for any whole word and "…" still shows the cut, and keeps its other lines', () => {
    const width = measureLineWidth('PARAMOUNT', 28, 700) + 1
    expect(measureLineWidth('ANNOUNCES…', 28, 700)).toBeGreaterThan(width)
    const lines = wrapAndClampLines('PARAMOUNT PICTURES ANNOUNCES NEW SLATE', width, 28, 700, 3)
    expect(lines.length).toBeGreaterThanOrEqual(2)
    expect(lines[0]).toBe('PARAMOUNT')
    expect(lines.at(-1)!.endsWith('…')).toBe(true)
  })

  it('ENG-2434 review — copy with no spaces (Japanese) keeps its lines and is cut by character as before', () => {
    const text = '東京で新しい展示会が開催されました詳細は公式サイトをご覧ください'
    const width = measureLineWidth('東京で新しい展示会が', 28, 400)
    const lines = wrapAndClampLines(text, width, 28, 400, 2)
    expect(lines.length).toBeGreaterThanOrEqual(1)
    expect(lines.at(-1)!.endsWith('…')).toBe(true)
    expect(lines.at(-1)!.length).toBeGreaterThan(1)
  })

  it('ENG-2434 review — a rest that starts with a dash never leaves a line that is only "…"', () => {
    const width = measureLineWidth('Disney buys Fox', 28, 700) + 2
    const lines = wrapAndClampLines('Disney buys Fox — Supercalifragilisticexpialidocious deal today', width, 28, 700, 2)
    expect(lines.every((line) => line.replace(/…/gu, '').trim().length > 0)).toBe(true)
    expect(lines.at(-1)!.endsWith('…')).toBe(true)
  })

  it('ENG-2434 review — no second "…" after copy that has one, and no stop before the "…"', () => {
    const wait = wrapAndClampLines('Wait… then more and more words follow here', measureLineWidth('Wait… then', 28, 400), 28, 400, 1)
    expect(wait.at(-1)).not.toContain('……')
    const ended = wrapAndClampLines('It ended. Then more and more words follow', measureLineWidth('It ended. Th', 28, 400), 28, 400, 1)
    expect(ended.at(-1)).not.toContain('.…')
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
