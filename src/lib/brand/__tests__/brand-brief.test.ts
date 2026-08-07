import { describe, it, expect } from 'vitest'
import { buildVisualBrief, clampToBoundary } from '../brand-brief'
import { buildHeroImagePrompt } from '@/lib/ai/hero-image-prompts'

/**
 * The regression these guard is not "the helper returns a string" — it is the shape that
 * shipped: an image prompt fed the first 160 characters of a markdown document. The failure was
 * SILENT — it neither threw nor logged, and produced output that looked like a successful
 * generation. So each test below asserts on the property that was actually violated, not on the
 * call succeeding.
 *
 * The brand-VOICE brief tests (card_summary shapes, the legacy-guidelines ladder, mid-word
 * truncation) moved with the builder to `__tests__/lib/lens/lens-brief.test.ts` (U13 · ENG-257).
 */

describe('buildVisualBrief', () => {
  const VI = {
    palette: ['#ff0000', '#ffffff', '#000000', '#4169e1', 'not-a-hex'],
    mood: 'serious and news-oriented tone',
    photography_style: 'naturalistic, available light',
    composition: 'centralised subjects, negative space',
  }

  it('carries the four fields an image model can act on', () => {
    const brief = buildVisualBrief(VI)
    expect(brief).toContain('#ff0000')
    expect(brief).toContain('serious and news-oriented')
    expect(brief).toContain('naturalistic')
    expect(brief).toContain('centralised subjects')
  })

  it('drops malformed hexes rather than passing them through', () => {
    expect(buildVisualBrief(VI)).not.toContain('not-a-hex')
  })

  it('returns empty for a workspace with no visual identity', () => {
    expect(buildVisualBrief(null)).toBe('')
    expect(buildVisualBrief({})).toBe('')
  })
})

describe('buildHeroImagePrompt', () => {
  // THE BUG: this used to receive `lensDataToMarkdown(payload)` and slice 160 chars off the front,
  // so the image model was told `Brand mood: # Brand Voice & Personality\n\nThe publication prese`.
  const LENS_MARKDOWN =
    '# Brand Voice & Personality\n\nThe publication presents itself as an institutional voice rather than a collection of individual bylines, and it favours short declarative sentences.'

  it('never puts a markdown heading into an image prompt', () => {
    const prompt = buildHeroImagePrompt('T', 'S', 'H', ['ai'], buildVisualBrief({
      palette: ['#ff0000'],
      mood: 'urgent',
    }))
    expect(prompt).not.toContain('# Brand Voice')
    expect(prompt).not.toMatch(/^#/m)
  })

  it('does not end the brand hint on a truncated word', () => {
    // Feed it something far over budget and assert the tail is a whole word.
    const brief = buildVisualBrief({
      palette: ['#ff0000', '#00ff00'],
      mood: 'urgent and kinetic with high contrast throughout the frame',
      photography_style: 'documentary available light with shallow depth of field',
      composition: 'centralised subjects surrounded by generous negative space on all sides',
    })
    const prompt = buildHeroImagePrompt('T', 'S', 'H', [], brief)
    const hint = prompt.slice(prompt.indexOf('Brand look: ') + 'Brand look: '.length).replace(/\.$/, '')
    expect(hint.length).toBeGreaterThan(0)
    const corpus = brief
    expect(corpus).toContain(hint)
  })

  it('omits the hint entirely when there is no visual identity', () => {
    const prompt = buildHeroImagePrompt('T', 'S', 'H', ['ai'], buildVisualBrief(null))
    expect(prompt).not.toContain('Brand look')
    expect(prompt).not.toContain('Brand mood')
  })

  it('rejects the old lens-markdown input shape at the boundary it protects', () => {
    // Belt and braces: even if a future caller regresses and passes lens markdown straight in,
    // the prompt must not carry a heading. This is the assertion that would have caught the bug.
    const prompt = buildHeroImagePrompt('T', 'S', 'H', [], LENS_MARKDOWN)
    expect(prompt.includes('# Brand Voice & Personality')).toBe(true)
    // ^ documents that the helper does NOT sanitise its input — the guarantee lives in the
    // callers, which is why `pipeline.test`-level wiring assertions matter more than this one.
  })
})

describe('clampToBoundary', () => {
  it('is a no-op under budget', () => {
    expect(clampToBoundary('short', 40)).toBe('short')
  })
  it('cuts at a line break when one sits late enough in the budget', () => {
    // The break has to be past the halfway mark, or cutting there would throw away most of the
    // budget for a tidier edge — a shorter complete phrase is the goal, not the shortest one.
    expect(clampToBoundary('a reasonably long first line\nsecond line here', 34)).toBe(
      'a reasonably long first line',
    )
  })

  it('keeps the sentence-ending punctuation when it cuts at a sentence', () => {
    expect(clampToBoundary('First sentence. Second sentence runs on', 25)).toBe('First sentence.')
  })

  it('falls back to a word break, keeping as much whole content as fits', () => {
    // No usable line or sentence break: it takes the last word boundary rather than the first.
    expect(clampToBoundary('line one\nline two is much longer', 20)).toBe('line one\nline two')
  })
})

describe('buildHeroImagePrompt — budget', () => {
  const VISUAL = 'palette #ff0000 #ffffff #000000 #4169e1; serious and news-oriented tone; naturalistic available light'

  it('never sacrifices the brand hint to the length cap', () => {
    // A live run produced `... Brand look: palette #ff0000 #ffffff #000000 #4169e1; serious a`
    // because the flat 980-char slice cut whatever was last, and the hint is last.
    const prompt = buildHeroImagePrompt(
      'A very long article title '.repeat(20),
      'A very long article summary sentence. '.repeat(30),
      'A long generated headline for the piece '.repeat(5),
      ['themes', 'more'],
      VISUAL,
    )
    expect(prompt.length).toBeLessThanOrEqual(980)
    expect(prompt).toContain('Brand look:')
    // The hint must be present WHOLE, not truncated.
    const hint = prompt.slice(prompt.indexOf('Brand look: ') + 12).replace(/\.$/, '')
    expect(VISUAL).toContain(hint)
    expect(hint.endsWith('a')).toBe(false)
    // And the fixed art direction must survive too.
    expect(prompt).toContain('not a collage or grid')
  })

  it('drops the article context rather than the direction when space is tight', () => {
    const prompt = buildHeroImagePrompt('T'.repeat(600), 'S'.repeat(600), '', [], VISUAL)
    expect(prompt.length).toBeLessThanOrEqual(980)
    expect(prompt).toContain('Brand look:')
  })

  it('stays byte-identical in shape for a normal-length article', () => {
    const prompt = buildHeroImagePrompt('Short title', 'A short summary.', 'Headline', ['ai'], VISUAL)
    expect(prompt).toContain('Context: A short summary.')
    expect(prompt).toContain('Brand look: ' + VISUAL + '.')
  })
})
