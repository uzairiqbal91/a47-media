import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, it, expect } from 'vitest'
import {
  isContentModality,
  operatorDirectionBlock,
  CRAFT_PRECEDENCE_SENTENCE,
  presetSpecNameForMediaModality,
  categoryForModality,
  CONTENT_MODALITIES,
  INTENT_BOUNDS,
  clampIntentInt,
  clampSlideCount,
  extractSlideCountFromDescription,
  readFormatIntent,
} from '@/lib/content/format-intent'

describe('format-intent (#369)', () => {
  it('recognizes exactly the five modalities', () => {
    expect(CONTENT_MODALITIES).toEqual(['text', 'carousel', 'video', 'audio', 'image'])
    for (const m of CONTENT_MODALITIES) expect(isContentModality(m)).toBe(true)
    expect(isContentModality('infographic')).toBe(false)
    expect(isContentModality('hologram')).toBe(false)
    expect(isContentModality(undefined)).toBe(false)
  })

  it('maps modality to the format_specs category', () => {
    expect(categoryForModality('text')).toBe('text')
    expect(categoryForModality('audio')).toBe('audio')
    expect(categoryForModality('video')).toBe('video')
    expect(categoryForModality('carousel')).toBe('graphic')
    expect(categoryForModality('image')).toBe('graphic')
  })

  it('ENG-708 — a Graphic keeps its shape on the way back out; a carousel never gains one', () => {
    expect(
      readFormatIntent({ format_intent: { modality: 'image', description: 'a diagram', slides: 1, aspectRatio: '9:16' } }),
    ).toMatchObject({ modality: 'image', aspectRatio: '9:16' })
    // runs.metadata is client-writable: an unknown shape is dropped, not passed to the painter.
    expect(
      readFormatIntent({ format_intent: { modality: 'image', description: 'a diagram', aspectRatio: '3:7' } }),
    ).not.toHaveProperty('aspectRatio')
    expect(
      readFormatIntent({ format_intent: { modality: 'carousel', description: 'five slides', slides: 5, aspectRatio: '1:1' } }),
    ).not.toHaveProperty('aspectRatio')
  })

  it('resolves carousel presets by slide count', () => {
    expect(presetSpecNameForMediaModality('carousel', { slides: 1 })).toBe('Single-page carousel')
    expect(presetSpecNameForMediaModality('carousel', { slides: 5 })).toBe('Carousel 5')
    expect(presetSpecNameForMediaModality('carousel', { slides: 7 })).toBe('Carousel 7')
    expect(presetSpecNameForMediaModality('carousel', { slides: 10 })).toBe('Carousel 10')
    // No hint → sensible default.
    expect(presetSpecNameForMediaModality('carousel', {})).toBe('Carousel 7')
  })

  it('resolves video presets by duration', () => {
    expect(presetSpecNameForMediaModality('video', { seconds: 30 })).toBe('30-second video')
    expect(presetSpecNameForMediaModality('video', { seconds: 45 })).toBe('30-60 second video')
    expect(presetSpecNameForMediaModality('video', { seconds: 75 })).toBe('60-90 second video')
    expect(presetSpecNameForMediaModality('video', { seconds: 120 })).toBe('1-3 minute video')
    expect(presetSpecNameForMediaModality('video', { seconds: 200 })).toBe('Long-form video (> 3 min)')
    expect(presetSpecNameForMediaModality('video', {})).toBe('30-60 second video')
  })

  it('resolves audio presets by duration — long requests anchor Audio Essay', () => {
    // 'Audio Short' hard-locks 1-3 minutes / 4096 tokens; anything longer must
    // anchor the long-form preset or the system prompt contradicts the hint.
    expect(presetSpecNameForMediaModality('audio', {})).toBe('Audio Short')
    expect(presetSpecNameForMediaModality('audio', { seconds: 90 })).toBe('Audio Short')
    expect(presetSpecNameForMediaModality('audio', { seconds: 180 })).toBe('Audio Short')
    expect(presetSpecNameForMediaModality('audio', { seconds: 181 })).toBe('Audio Essay')
    expect(presetSpecNameForMediaModality('audio', { seconds: 600 })).toBe('Audio Essay')
  })

  it('resolves image to its preset', () => {
    expect(presetSpecNameForMediaModality('image', {})).toBe('Graphic')
  })

  it('clampIntentInt: positive ints within bounds; garbage and overshoot handled', () => {
    expect(clampIntentInt(120, INTENT_BOUNDS.maxWords)).toBe(120)
    expect(clampIntentInt('7', INTENT_BOUNDS.maxSlides)).toBe(7)
    expect(clampIntentInt(7.9, INTENT_BOUNDS.maxSlides)).toBe(8)
    expect(clampIntentInt(50_000, INTENT_BOUNDS.maxWords)).toBe(INTENT_BOUNDS.maxWords)
    expect(clampIntentInt(0, INTENT_BOUNDS.maxWords)).toBeUndefined()
    expect(clampIntentInt(-5, INTENT_BOUNDS.maxWords)).toBeUndefined()
    expect(clampIntentInt(NaN, INTENT_BOUNDS.maxWords)).toBeUndefined()
    expect(clampIntentInt('lots', INTENT_BOUNDS.maxWords)).toBeUndefined()
    expect(clampIntentInt(undefined, INTENT_BOUNDS.maxWords)).toBeUndefined()
  })

  it('clampSlideCount: hard 1-20 render band', () => {
    expect(clampSlideCount(undefined)).toBe(7)
    expect(clampSlideCount(0)).toBe(1)
    expect(clampSlideCount(1)).toBe(1)
    expect(clampSlideCount(6)).toBe(6)
    expect(clampSlideCount(20)).toBe(20)
    expect(clampSlideCount(21)).toBe(20)
    expect(clampSlideCount(50)).toBe(20)
  })

  it('readFormatIntent: valid intent passes through with clamped numbers', () => {
    expect(
      readFormatIntent({
        format_intent: {
          modality: 'text',
          description: '  an article about Python scripts  ',
          textKind: 'article',
          words: 120,
        },
      }),
    ).toEqual({
      modality: 'text',
      description: 'an article about Python scripts',
      textKind: 'article',
      words: 120,
    })
    expect(
      readFormatIntent({ format_intent: { modality: 'carousel', description: 'bold', slides: 99 } }),
    ).toEqual({ modality: 'carousel', description: 'bold', slides: INTENT_BOUNDS.maxSlides })
  })

  it('readFormatIntent: preserves only supported text kinds for text modality', () => {
    expect(readFormatIntent({
      format_intent: {
        modality: 'text',
        description: 'a video script',
        textKind: 'non_article',
      },
    })).toMatchObject({ textKind: 'non_article' })
    expect(readFormatIntent({
      format_intent: {
        modality: 'text',
        description: 'an essay',
        textKind: 'essay',
      },
    })).not.toHaveProperty('textKind')
    expect(readFormatIntent({
      format_intent: {
        modality: 'carousel',
        description: 'a graphic',
        textKind: 'article',
      },
    })).not.toHaveProperty('textKind')
  })

  it('readFormatIntent: malformed or tampered metadata degrades to undefined, never into prompts', () => {
    expect(readFormatIntent(null)).toBeUndefined()
    expect(readFormatIntent({})).toBeUndefined()
    expect(readFormatIntent({ format_intent: { modality: 'hologram', description: 'x' } })).toBeUndefined()
    expect(readFormatIntent({ format_intent: { modality: 'text' } })).toBeUndefined()
    expect(readFormatIntent({ format_intent: { modality: 'text', description: '   ' } })).toBeUndefined()
    expect(readFormatIntent({ format_intent: { modality: 'text', description: 42 } })).toBeUndefined()
    const long = readFormatIntent({
      format_intent: { modality: 'text', description: 'x'.repeat(5000), words: -3, seconds: 'soon' },
    })
    expect(long?.description).toHaveLength(INTENT_BOUNDS.descriptionMaxChars)
    expect(long?.words).toBeUndefined()
    expect(long?.seconds).toBeUndefined()
  })

  it('extractSlideCountFromDescription recovers a stated count and ignores outline headings', () => {
    // The verbatim QA-021/022 description shape: count in prose plus "Slide N:" outline lines.
    expect(extractSlideCountFromDescription(
      '5-slide Instagram carousel. Slide 1: hook. Slide 2: explain. Slide 5: CTA.',
    )).toBe(5)
    expect(extractSlideCountFromDescription('a carousel with 10 slides about gold')).toBe(10)
    expect(extractSlideCountFromDescription('Slide 1: hook. Slide 2: body.')).toBeUndefined()
    expect(extractSlideCountFromDescription('an Instagram carousel about gold')).toBeUndefined()
    expect(extractSlideCountFromDescription('99-slide carousel')).toBe(INTENT_BOUNDS.maxSlides)
    expect(extractSlideCountFromDescription(undefined)).toBeUndefined()
  })
})

/**
 * ENG-343 U2 — the operator's craft direction has to survive every seam.
 *
 * `runs.metadata` is client-writable under the `runs_update_own` RLS policy, so `readFormatIntent`
 * is not decoding trusted data: it is the boundary between a workspace member's JSON and a writer
 * prompt. It already clamps `description` and every numeric target for that reason; `instructions`
 * is the newest string to cross it and gets the same treatment.
 */
const BASE_INTENT = { modality: 'text', description: 'A short commentary piece' }

describe('readFormatIntent — instructions (ENG-343)', () => {
  it('carries the operator direction through', () => {
    expect(readFormatIntent({
      format_intent: { ...BASE_INTENT, instructions: 'Conversational tone, open on a hook.' },
    })?.instructions).toBe('Conversational tone, open on a hook.')
  })

  it('clamps an oversized stored value instead of passing it into a prompt', () => {
    // The write seam clamps too. This one exists because the write seam is not the only writer:
    // the row is reachable from the browser with the member's own credentials.
    const oversized = 'x'.repeat(INTENT_BOUNDS.instructionsMaxChars + 500)
    const intent = readFormatIntent({ format_intent: { ...BASE_INTENT, instructions: oversized } })

    expect(intent?.instructions).toHaveLength(INTENT_BOUNDS.instructionsMaxChars)
    expect(intent?.instructions).not.toBe(oversized)
  })

  it('drops a non-string value rather than stringifying it', () => {
    for (const value of [{ nested: true }, ['a'], 42, true, null]) {
      const intent = readFormatIntent({ format_intent: { ...BASE_INTENT, instructions: value } })
      expect(intent?.instructions, JSON.stringify(value)).toBeUndefined()
    }
  })

  it('drops a whitespace-only value, so no empty section is rendered', () => {
    expect(readFormatIntent({ format_intent: { ...BASE_INTENT, instructions: '   \n  ' } })?.instructions)
      .toBeUndefined()
  })

  it('reads a legacy intent that predates the field, unchanged', () => {
    // Every run recorded before this change has no `instructions` key. They must decode exactly as
    // they did, or the field would have broken the pipeline for every existing run.
    const intent = readFormatIntent({
      format_intent: { modality: 'text', description: 'A short article', textKind: 'article', words: 800 },
    })

    expect(intent).toEqual({ modality: 'text', description: 'A short article', textKind: 'article', words: 800 })
    expect(intent).not.toHaveProperty('instructions')
  })

  it('keeps direction on non-text modalities too', () => {
    // A carousel or an audio piece gets craft direction the same way an article does; the tool has
    // one `instructions` field, not one per modality.
    expect(readFormatIntent({
      format_intent: { modality: 'carousel', description: 'A five-slide explainer', instructions: 'Punchy, no jargon.' },
    })?.instructions).toBe('Punchy, no jargon.')
  })
})

describe('operatorDirectionBlock (ENG-343)', () => {
  it('renders a labelled block when direction exists, and nothing when it does not', () => {
    const withDirection = operatorDirectionBlock({
      modality: 'text', description: 'd', instructions: 'Follow the money.',
    })

    expect(withDirection).toContain('OPERATOR DIRECTION')
    expect(withDirection).toContain('Follow the money.')
    expect(operatorDirectionBlock({ modality: 'text', description: 'd' })).toBe('')
    expect(operatorDirectionBlock(undefined)).toBe('')
  })
})

describe('craft precedence: per-piece direction beats the lens defaults (ENG-366)', () => {
  it('states the precedence beside the operator direction, and still renders their words verbatim', () => {
    const withDirection = operatorDirectionBlock({
      modality: 'text',
      description: 'd',
      instructions: 'Write it for specialists. Keep the jargon.',
    })

    expect(withDirection).toContain(CRAFT_PRECEDENCE_SENTENCE)
    // The operator's own words survive the addition untouched — the sentence is appended beside
    // them, never merged into or paraphrasing them.
    expect(withDirection).toContain('Write it for specialists. Keep the jargon.')
    expect(withDirection.indexOf('Write it for specialists. Keep the jargon.'))
      .toBeLessThan(withDirection.indexOf(CRAFT_PRECEDENCE_SENTENCE))
  })

  it('names the lens craft dimensions the direction outranks, and scopes the win to this piece', () => {
    // Asserting the CONTENT of the sentence, not just that some sentence is present: a future edit
    // that dropped "reading level" would leave the ENG-366 case — a client's standing reading-level
    // default vs. a per-piece "write it technical" — decided by prompt order again, and every
    // structural test here would stay green.
    expect(CRAFT_PRECEDENCE_SENTENCE).toContain('reading level')
    expect(CRAFT_PRECEDENCE_SENTENCE).toContain('this direction wins')
    expect(CRAFT_PRECEDENCE_SENTENCE).toContain('for this piece')
  })

  it('renders no precedence sentence when the operator gave no direction', () => {
    // There is no conflict to resolve, and a standing "your direction wins" with nothing under it
    // would read as licence to overrule the lens on nothing at all.
    expect(operatorDirectionBlock({ modality: 'text', description: 'd' })).toBe('')
    expect(operatorDirectionBlock(undefined)).toBe('')
  })

  it('gives the storyboard arm the same clause, inside its own direction guard', () => {
    // The storyboard arm is the one seam that does not call the block helper — it interpolates a
    // one-line label inline (see the ENG-343 counting test below for why that shape is pinned). So
    // the clause has to be checked at the source, and checked as GUARDED: appended to the label
    // inside `storyboardIntent?.instructions ? … : ''`, never rendered unconditionally.
    const source = readFileSync(join(process.cwd(), 'src/lib/automation/pipeline.ts'), 'utf8')
    const guardedLabel =
      /storyboardIntent\?\.instructions \? `[^`]*\$\{storyboardIntent\.instructions\}[^`]*\$\{CRAFT_PRECEDENCE_SENTENCE\}[^`]*` : ''/

    expect(source).toMatch(guardedLabel)
    // ...and it reads the one shared constant rather than a hand-rolled second copy that could
    // drift into saying something weaker.
    expect(source).not.toMatch(/this direction wins for this piece/)
  })
})

describe('every prompt seam that reads the description also reads the direction (ENG-343)', () => {
  it('leaves no generation arm where the operator direction is silently dropped', () => {
    // The whole incident is a value that existed at one seam and not the next. `pipeline.ts` renders
    // the intent into four prompts — storyboard, carousel copy, audio/video, free-form text — and a
    // fifth added later without direction would reproduce the bug in a new arm, silently.
    //
    // So this counts the live interpolation sites rather than trusting that a helper is called
    // somewhere: a read site is not a live caller.
    const source = readFileSync(join(process.cwd(), 'src/lib/automation/pipeline.ts'), 'utf8')
    const descriptionSites = source.match(/\$\{(?:storyboard)?[Ii]ntent[?]?\.description\}/g) ?? []
    const directionSites = source.match(/operatorDirectionBlock\(intent\)|storyboardIntent\?\.instructions/g) ?? []

    expect(descriptionSites).toHaveLength(4)
    expect(directionSites).toHaveLength(4)
  })
})
