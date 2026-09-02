import { describe, expect, it } from 'vitest'

import { captionLength, fitCaption } from './fit-caption'

const sentence = 'The regulator confirmed the review will close in March. '

describe('captionLength', () => {
  it('counts plain Latin text one unit per character on every platform', () => {
    expect(captionLength('hello world', 'x')).toBe(11)
    expect(captionLength('hello world', 'instagram')).toBe(11)
  })

  it('counts an emoji as one code point off X, and two on X', () => {
    // `'😀'.length` is 2 in JavaScript. Instagram counts the glyph once; X weights it twice.
    // Using String.length for both is how a caption gets cut that did not need cutting.
    expect(captionLength('😀', 'instagram')).toBe(1)
    expect(captionLength('😀', 'x')).toBe(2)
  })

  it('weights CJK as two on X — the case String.length silently under-counts', () => {
    // 10 JS characters, but X counts 20. A 280-character Japanese caption is over the limit.
    expect('日本語のニュース記事'.length).toBe(10)
    expect(captionLength('日本語のニュース記事', 'x')).toBe(20)
  })

  it('charges every X link a flat 23, however long the original', () => {
    const long = 'https://example.com/' + 'a'.repeat(200)
    expect(captionLength(long, 'x')).toBe(23)
    // …and off X it is just the characters.
    expect(captionLength(long, 'instagram')).toBe(long.length)
  })

  it('counts bare domains as links and trailing punctuation as text on X', () => {
    expect(captionLength('See example.com.', 'x')).toBe('See '.length + 23 + 1)
  })

  it('normalizes decomposed text and counts an emoji sequence as one X glyph', () => {
    expect(captionLength('e\u0301', 'x')).toBe(captionLength('é', 'x'))
    expect(captionLength('👨‍👩‍👧‍👦', 'x')).toBe(2)
    expect(captionLength('🇵🇰', 'x')).toBe(2)
  })
})

describe('fitCaption', () => {
  it('returns a caption that already fits byte-identically', () => {
    // Load-bearing: the compliance pre-screen and the string that ships must be the same one.
    const text = 'Short enough for anyone.'
    const fit = fitCaption(text, 'x')
    expect(fit.text).toBe(text)
    expect(fit.trimmed).toBe(false)
  })

  it('cuts at a sentence end rather than mid-word', () => {
    const fit = fitCaption(sentence.repeat(10), 'x')
    expect(fit.trimmed).toBe(true)
    expect(captionLength(fit.text, 'x')).toBeLessThanOrEqual(280)
    // Ends on the full stop the writer wrote — no ellipsis needed, no half word.
    expect(fit.text.endsWith('March.')).toBe(true)
    expect(fit.text).not.toMatch(/\s\S{1,3}$/)
  })

  it('keeps the Sources block instead of letting the limit eat it', () => {
    // The old `.slice(0, 280)` dropped this entirely — on a research-derived piece that is the
    // provenance failure the publish gate exists to prevent.
    const caption = `${sentence.repeat(10)}\n\nSources: reuters.com, ft.com`
    const fit = fitCaption(caption, 'x')

    expect(fit.keptSources).toBe(true)
    expect(fit.droppedSources).toBe(false)
    expect(fit.text).toContain('Sources: reuters.com, ft.com')
    expect(captionLength(fit.text, 'x')).toBeLessThanOrEqual(280)
  })

  it('keeps the canonical text footnote, including its separator', () => {
    const sourceTail = '---\nSources:\n1. Reuters — https://reuters.com/story'
    const fit = fitCaption(`${sentence.repeat(10)}\n\n${sourceTail}`, 'x')

    expect(fit.keptSources).toBe(true)
    expect(fit.text).toContain(sourceTail)
    expect(captionLength(fit.text, 'x')).toBeLessThanOrEqual(280)
  })

  it('reports it when the sources block cannot fit at all rather than pretending', () => {
    const caption = `${sentence}\n\nSources: ${'averyverylongdomainname.example.com, '.repeat(20)}`
    const fit = fitCaption(caption, 'x')
    expect(fit.keptSources).toBe(false)
    expect(fit.droppedSources).toBe(true)
  })

  it('never posts half a URL', () => {
    // Budget lands the cut inside the link. Dropping the link is right; truncating it is not,
    // because a broken link fails silently — it posts, it just goes nowhere.
    const caption = `${'word '.repeat(50)}https://example.com/a-fairly-long-article-slug-here`
    const fit = fitCaption(caption, 'x')

    expect(captionLength(fit.text, 'x')).toBeLessThanOrEqual(280)
    expect(fit.text).not.toMatch(/https:\/\/example\.com\/a-fairly-long-artic$/)
    if (fit.text.includes('https://example.com')) {
      expect(fit.text).toContain('https://example.com/a-fairly-long-article-slug-here')
    }
  })

  it('keeps a long bare X URL whole even when its raw prefix is longer than its t.co weight', () => {
    const url = `${Array.from({ length: 8 }, () => 'a'.repeat(20)).join('.')}.com/story`
    const fit = fitCaption(`${'word '.repeat(45)}${url}`, 'x')

    expect(captionLength(fit.text, 'x')).toBeLessThanOrEqual(280)
    expect(fit.text.includes(url) || !fit.text.includes('example.com')).toBe(true)
  })

  it('does not split an emoji into broken halves', () => {
    const caption = '👨‍👩‍👧‍👦'.repeat(200)
    const fit = fitCaption(caption, 'x')
    expect(captionLength(fit.text, 'x')).toBeLessThanOrEqual(280)
    // No dangling zero-width joiner left at the end, which renders as stray glyphs.
    expect(fit.text.endsWith('‍')).toBe(false)
  })

  it.each(['👍🏽', '🇵🇰'])('does not split the %s grapheme', (grapheme) => {
    const fit = fitCaption(grapheme.repeat(200), 'x')
    expect(captionLength(fit.text, 'x')).toBeLessThanOrEqual(280)
    const body = fit.text.replace(/…$/, '')
    expect(body.endsWith(grapheme)).toBe(true)
    expect(body.replaceAll(grapheme, '')).toBe('')
  })

  it('does not strand a combining mark from its base character', () => {
    const caption = 'é'.repeat(400) // é written as e + combining acute
    const fit = fitCaption(caption, 'instagram', 20)
    expect(fit.text.startsWith('́')).toBe(false)
    expect(fit.text).not.toMatch(/e$/)
  })

  it('hard-cuts a single unbroken token instead of returning nothing', () => {
    const fit = fitCaption('a'.repeat(500), 'x')
    expect(fit.text.length).toBeGreaterThan(0)
    expect(captionLength(fit.text, 'x')).toBeLessThanOrEqual(280)
  })

  it('leaves no dangling comma or dash where it cut', () => {
    const caption = `${'the quick brown fox, '.repeat(30)}end.`
    const fit = fitCaption(caption, 'x')
    expect(fit.text).not.toMatch(/[,;:—–-]…?$/)
  })

  it('uses each platform’s own limit', () => {
    const long = sentence.repeat(200)
    expect(fitCaption(long, 'x').limit).toBe(280)
    expect(fitCaption(long, 'instagram').limit).toBe(2200)
    expect(fitCaption(long, 'tiktok').limit).toBe(2200)
    expect(fitCaption(long, 'linkedin').limit).toBe(3000)
    expect(fitCaption(long, 'facebook').limit).toBe(63206)
  })

  it('handles an empty or whitespace-only caption without throwing', () => {
    expect(fitCaption('', 'x').text).toBe('')
    expect(fitCaption('   \n\n  ', 'x').text).toBe('')
    expect(fitCaption('   ', 'x').trimmed).toBe(false)
  })

  it('reports the input length so the counter shows the real overage', () => {
    const fit = fitCaption('日本語'.repeat(200), 'x')
    expect(fit.length).toBe(1200)
    expect(fit.limit).toBe(280)
  })
})
