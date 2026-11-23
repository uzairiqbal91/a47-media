import { describe, expect, it } from 'vitest'
import { prefersMarkdown } from '../accept'

describe('prefersMarkdown (ENG-2298)', () => {
  it('picks Markdown when the agent asks for it', () => {
    expect(prefersMarkdown('text/markdown')).toBe(true)
    expect(prefersMarkdown('text/markdown, text/plain;q=0.9, */*;q=0.8')).toBe(true)
    expect(prefersMarkdown('TEXT/Markdown; charset=utf-8')).toBe(true)
    expect(prefersMarkdown('text/html;q=0.5, text/markdown')).toBe(true)
  })

  it('gives a tie with HTML to Markdown, which was named on purpose', () => {
    expect(prefersMarkdown('text/markdown, text/html')).toBe(true)
  })

  it('keeps browsers, crawlers and wildcards on HTML', () => {
    expect(prefersMarkdown(null)).toBe(false)
    expect(prefersMarkdown('')).toBe(false)
    expect(prefersMarkdown('*/*')).toBe(false)
    expect(prefersMarkdown('text/*')).toBe(false)
    expect(prefersMarkdown('text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,*/*;q=0.8')).toBe(false)
    expect(prefersMarkdown('text/html')).toBe(false)
  })

  it('keeps HTML when it ranks higher or Markdown is refused', () => {
    expect(prefersMarkdown('text/html, text/markdown;q=0.5')).toBe(false)
    expect(prefersMarkdown('text/markdown;q=0')).toBe(false)
    expect(prefersMarkdown('text/markdown;q=nonsense')).toBe(false)
  })
})
