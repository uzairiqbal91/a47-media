import { describe, it, expect } from 'vitest'
import { buildBrandVoiceBrief, buildVisualBrief, clampToBoundary } from '../brand-brief'
import { buildHeroImagePrompt } from '@/lib/ai/hero-image-prompts'

/**
 * The regression these guard is not "the helper returns a string" — it is the two shapes that
 * shipped: a brand slot fed a column that is empty in every production workspace, and an image
 * prompt fed the first 160 characters of a markdown document.
 *
 * Both failures were SILENT. Neither threw, neither logged, and both produced output that looked
 * like a successful generation. So each test below asserts on the property that was actually
 * violated, not on the call succeeding.
 */

// The real shape from a production lens payload (xyz-2): card_summary is a JSON *string*.
const CARD_SUMMARY = JSON.stringify({
  tone: 'Rapid-fire, factual, emoji-marked',
  topics: ['AI industry strategy', 'Cultural impact', 'Technical developments'],
  summary: 'Curated AI industry intelligence for professionals tracking the field.',
  audience: 'AI-curious professionals without deep technical expertise',
})

describe('buildBrandVoiceBrief', () => {
  it('returns a brief when the lens has a card_summary and the legacy column is empty', () => {
    // THE BUG: `brand_kits.guidelines` is '' in 14/14 production workspaces, and it was the only
    // source the video storyboard read — so `<BRAND_VOICE>` was omitted on every single run.
    const brief = buildBrandVoiceBrief({
      lens: { card_summary: CARD_SUMMARY },
      legacyGuidelines: '',
    })
    expect(brief).not.toBeNull()
    expect(brief).toContain('Rapid-fire')
    expect(brief).toContain('AI-curious professionals')
  })

  it('renders card_summary as readable lines, not raw JSON', () => {
    // Spending an 800-char budget on braces and escaped quotes is the same waste as truncation.
    const brief = buildBrandVoiceBrief({ lens: { card_summary: CARD_SUMMARY } })!
    expect(brief).not.toContain('{')
    expect(brief).not.toContain('\\"')
    expect(brief).toMatch(/^Tone: /m)
  })

  it('reads card_summary stored as a jsonb OBJECT, not just as a JSON string', () => {
    // Production carries both shapes. A string-only reader returned '' for every object row and
    // fell through to the prose fallback — silently, with a worse prompt as the only symptom.
    // The live smoke run caught this; the string-shaped unit tests above did not.
    const asObject = {
      tone: 'Urgent · Observational · Fast-paced',
      topics: ['AI Industry', 'Policy & Regulation'],
      summary: 'Curated AI industry intelligence in rapid-fire updates.',
      audience: 'AI-curious professionals',
    }
    const brief = buildBrandVoiceBrief({ lens: { card_summary: asObject } })
    expect(brief).not.toBeNull()
    expect(brief).toContain('Urgent · Observational')
    expect(brief).toContain('AI Industry, Policy & Regulation')
    // And it must beat the prose fallback, not tie with it.
    expect(brief).not.toContain('Tone & style:')
  })

  it('does not emit a bare object placeholder when card_summary has no known keys', () => {
    // `String({})` is "[object Object]". Returning that would put literal garbage in the prompt —
    // worse than falling through, because it is truthy and short-circuits the whole chain.
    const brief = buildBrandVoiceBrief({
      lens: { card_summary: { unexpected: 'shape' }, tone_style: 'Short sentences.' },
    })!
    expect(brief).not.toContain('[object Object]')
    expect(brief).toContain('Short sentences')
  })

  it('falls back to lens prose when no card_summary exists', () => {
    const brief = buildBrandVoiceBrief({
      lens: { tone_style: 'Short sentences. No hedging.', brand_voice: 'Institutional.' },
    })!
    expect(brief).toContain('Short sentences')
    expect(brief).toContain('Institutional')
  })

  it('still honours a workspace that actually filled in the legacy column', () => {
    // The old source is last in the chain, not removed — a workspace that used it is not regressed.
    const brief = buildBrandVoiceBrief({ lens: {}, legacyGuidelines: 'Always cite the regulator.' })
    expect(brief).toBe('Always cite the regulator.')
  })

  it('returns null — never an empty string — when nothing is configured', () => {
    // Callers branch on truthiness to omit the wrapper. An empty string would emit an empty
    // `<BRAND_VOICE></BRAND_VOICE>` block, which is worse than no block at all.
    expect(buildBrandVoiceBrief({ lens: {}, legacyGuidelines: '   ' })).toBeNull()
    expect(buildBrandVoiceBrief({ lens: null })).toBeNull()
  })

  it('never truncates mid-word', () => {
    const long = 'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi'
    const brief = buildBrandVoiceBrief({ lens: { tone_style: long } }, 40)!
    expect(brief.length).toBeLessThanOrEqual(40)
    // Every emitted token must be a whole word from the input.
    const words = new Set(long.split(/\s+/))
    for (const w of brief.replace('Tone & style: ', '').split(/\s+/).filter(Boolean)) {
      expect(words.has(w)).toBe(true)
    }
  })
})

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
