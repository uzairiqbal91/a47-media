import { describe, expect, it } from 'vitest'
import type { CarouselRenderSlide } from '@/lib/content/carousel-render-contract'
import {
  CAROUSEL_EYEBROW_MAX_CHARS,
  CAROUSEL_EYEBROW_MAX_WORDS,
  END_CARD_NARRATIVE_JOB,
  carouselEyebrowForPosition,
  compileCarouselGenerationCopyContracts,
  resolveCarouselCopySlots,
  evaluateCarouselCopyContract,
  evaluateCarouselCopyFit,
  hasHardCarouselCopyFailure,
  headlineSimilarity,
  isCompleteCarouselProse,
  normalizeCarouselCopyForSlots,
  formatCarouselGenerationCopyContracts,
  sanitizeCarouselEyebrow,
  shortenCarouselCopyToFit,
} from '@/lib/content/carousel-copy-fit'
import {
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  resolveCarouselSlideTextSlots,
} from '@/lib/content/carousel-style-profile'

const slide: CarouselRenderSlide = {
  position: 2,
  kind: 'news',
  headline: 'The Money Split',
  body: "Bahrain pays F1's hosting fee. Malaysia pays for track preparation.",
  resolvedImageUrl: 'data:image/png;base64,abc',
  asset: { assetType: 'real_photo', reasonCode: 'verified_source_relevant_image' },
}

describe('evaluateCarouselCopyFit', () => {
  it('does not hard-block a word-budget warning when measured copy fits the reference box', () => {
    expect(hasHardCarouselCopyFailure(
      ['headline_overfilled'],
      {
        headlineLines: 3,
        bodyLines: 0,
        headlineOverflow: false,
        bodyOverflow: false,
      },
      { headlineMaxLines: 4, bodyMaxLines: 0 },
    )).toBe(false)
  })

  it('still hard-blocks physical overflow and reference line-limit violations', () => {
    expect(hasHardCarouselCopyFailure(
      ['headline_overfilled'],
      {
        headlineLines: 3,
        bodyLines: 0,
        headlineOverflow: true,
        bodyOverflow: false,
      },
      { headlineMaxLines: 4, bodyMaxLines: 0 },
    )).toBe(true)

    expect(hasHardCarouselCopyFailure(
      ['headline_overfilled'],
      {
        headlineLines: 5,
        bodyLines: 0,
        headlineOverflow: false,
        bodyOverflow: false,
      },
      { headlineMaxLines: 4, bodyMaxLines: 0 },
    )).toBe(true)
  })

  it('rejects pre-truncated prose instead of treating a browser-safe box as valid copy', () => {
    expect(isCompleteCarouselProse("Elon Musk criticised the casting and posted dozens of")).toBe(false)
    expect(isCompleteCarouselProse("Elon Musk criticised the casting in several posts.")).toBe(true)

    const verdict = evaluateCarouselCopyContract(
      { ...slide, body: "Elon Musk criticised the casting and posted dozens of" },
      DEFAULT_CAROUSEL_STYLE_PROFILE,
    )
    expect(verdict.reasons).toContain('body_incomplete')
  })

  it('compiles position-specific template budgets before copy generation', () => {
    const contracts = compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 3)
    expect(contracts).toHaveLength(3)
    expect(contracts[0]).toMatchObject({ position: 1, kind: 'cover' })
    expect(contracts[1].headline.maxWords).toBeGreaterThan(0)
    expect(contracts[1].body.textMode).toBe('complete_prose')
    expect(contracts[2].kind).toBe('receipt')
  })

  it('ENG-609 — with endCard the last contract is the close_cta closer and the cover carries the whole fact', () => {
    const contracts = compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 2, { endCard: true })
    expect(contracts).toHaveLength(2)
    expect(contracts[0]).toMatchObject({ position: 1, kind: 'cover' })
    expect(contracts[0].narrativeJob).toMatch(/COMPLETE fact/)
    expect(contracts[1]).toMatchObject({ position: 2, kind: 'close', archetypeRole: 'close_cta' })
    expect(contracts[1].narrativeJob).toBe(END_CARD_NARRATIVE_JOB)
    expect(contracts[1].body.textMode).toBe('cta')

    // Without the flag, the same two-slide deck is an ordinary story carousel.
    const plain = compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 2)
    expect(plain[1].narrativeJob).not.toBe(END_CARD_NARRATIVE_JOB)
    expect(plain[0].narrativeJob).not.toMatch(/COMPLETE fact/)
  })

  it('ENG-609 — a one-slide deck has no room for an end card and gets none', () => {
    const contracts = compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 1, { endCard: true })
    expect(contracts).toHaveLength(1)
    expect(contracts[0].kind).toBe('cover')
    expect(contracts[0].narrativeJob).not.toBe(END_CARD_NARRATIVE_JOB)
  })

  it('passes reference information patterns to copy generation without reference facts', () => {
    const cover = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.find(
      (candidate) => candidate.role === 'cover',
    )!
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceKind: 'single_image_seed' as const,
      referenceSequence: [{
        position: 1,
        archetypeId: cover.id,
        slideClass: 'cover' as const,
        layout: {
          source: 'reconciled_component_analysis' as const,
          confidence: 0.94,
          warnings: [],
          headlineSlot: {
            ...cover.slots.headline,
            colorSemantics: {
              baseColor: '#ffffff', emphasisColor: '#e6bd32', emphasisMode: 'phrase' as const,
              confidence: 0.92, observedRuns: [],
            },
          },
          semanticElements: [{
            componentId: 'speaker_name',
            role: 'headline' as const,
            box: { x: 0.07, y: 0.45, width: 0.25, height: 0.04 },
            kind: 'person_name' as const,
            intent: 'identify' as const,
            entityType: 'person' as const,
            observedText: 'Habib Akiki',
            canonicalValue: 'Habib Akiki',
            relations: [],
            confidence: 0.94,
          }],
        },
      }],
      semanticStyleSystem: {
        version: 1 as const,
        paletteGroups: [],
        textStyles: [{
          id: 'cover-person-name',
          slideClass: 'cover' as const,
          archetypeRole: 'cover' as const,
          visualRole: 'headline' as const,
          contentKind: 'person_name' as const,
          colorSemantics: {
            baseColor: '#e6bd32',
            emphasisMode: 'none' as const,
            confidence: 0.94,
            observedRuns: [{ text: 'Habib Akiki', color: '#e6bd32', role: 'base' as const }],
          },
          confidence: 0.94,
          evidenceComponentIds: ['speaker_name'],
        }],
      },
    }

    const formatted = formatCarouselGenerationCopyContracts(
      compileCarouselGenerationCopyContracts(profile, 5),
    )
    expect(formatted).toContain('headline=person_name (identify)')
    expect(formatted).toContain('Use equivalent article facts only')
    expect(formatted).toContain('base #ffffff; emphasis #e6bd32; phrase emphasis')
    expect(formatted).toContain('headline=person_name base #e6bd32')
    expect(formatted).toContain('category-specific base colour')
    expect(formatted).toContain("new story's most meaningful entity, outcome, statistic, or action")
    expect(formatted).not.toContain('Habib Akiki')
  })

  it('flags copy that leaves a selected middle-slide archetype underfilled', () => {
    const verdict = evaluateCarouselCopyFit(
      slide,
      { headlineLines: 1, bodyLines: 2, fitScale: 1 },
      DEFAULT_CAROUSEL_STYLE_PROFILE,
    )

    expect(verdict.status).toBe('rewrite')
    expect(verdict.reasons).toContain('headline_underfilled')
    expect(verdict.reasons).toContain('body_underfilled')
  })

  it('accepts copy whose rendered geometry and word density match the archetype', () => {
    const verdict = evaluateCarouselCopyFit(
      {
        ...slide,
        headline: 'How Malaysia and Bahrain Split Formula One Revenue',
        body: 'Bahrain pays the hosting fee while Malaysia funds track preparation. Bahrain then receives ticket revenue and controls pricing under the proposed arrangement.',
      },
      { headlineLines: 2, bodyLines: 3, fitScale: 1 },
      DEFAULT_CAROUSEL_STYLE_PROFILE,
    )

    expect(verdict).toEqual({ status: 'pass', reasons: [] })
  })

  it('enforces cover capacity instead of silently shrinking oversized copy', () => {
    const cover = {
      ...slide,
      kind: 'cover' as const,
      headline: 'Malaysia to offer free AI subscriptions to one hundred thousand young people today',
    }
    const verdict = evaluateCarouselCopyFit(
      cover,
      { headlineLines: 5, bodyLines: 1, fitScale: 1, headlineOverflow: true },
      DEFAULT_CAROUSEL_STYLE_PROFILE,
    )
    expect(verdict.status).toBe('rewrite')
    expect(verdict.reasons).toContain('headline_overfilled')

    expect(evaluateCarouselCopyFit(
      { ...slide, resolvedImageUrl: undefined },
      { headlineLines: 1, bodyLines: 1, fitScale: 1 },
      DEFAULT_CAROUSEL_STYLE_PROFILE,
    ).status).toBe('rewrite')
  })

  it('enforces body-only slide contracts without inventing a headline', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      slideArchetypes: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.map((archetype) =>
        archetype.id === 'photo-explainer'
          ? {
              ...archetype,
              slots: {
                ...archetype.slots,
                headline: { ...archetype.slots.headline, presence: 'forbidden' as const },
                body: {
                  ...archetype.slots.body,
                  presence: 'required' as const,
                  targetLines: 3,
                  minLines: 2,
                  maxLines: 5,
                  minWords: 10,
                  maxWords: 36,
                },
              },
            }
          : archetype,
      ),
    }

    expect(evaluateCarouselCopyFit(
      slide,
      { headlineLines: 1, bodyLines: 3, fitScale: 1 },
      profile,
    ).reasons).toContain('headline_forbidden')

    expect(evaluateCarouselCopyFit(
      {
        ...slide,
        headline: '',
        body: 'Malaysia will provide eligible young people with temporary access to selected artificial intelligence tools.',
      },
      { headlineLines: 0, bodyLines: 3, fitScale: 1 },
      profile,
    )).toEqual({ status: 'pass', reasons: [] })

    expect(normalizeCarouselCopyForSlots(slide, profile)).toEqual({
      headline: '',
      body: "The Money Split. Bahrain pays F1's hosting fee. Malaysia pays for track preparation.",
      highlightPhrase: undefined,
      changed: true,
    })
  })

  it('detects near-duplicate headlines across slides', () => {
    expect(headlineSimilarity(
      'Bahrain Keeps Revenue While Malaysia Hosts 2026 Grand Prix',
      'Bahrain Keeps All Revenue While Malaysia Hosts 2026 Grand Prix',
    )).toBeGreaterThan(0.72)

    const verdict = evaluateCarouselCopyFit(
      {
        ...slide,
        headline: 'Bahrain Keeps Revenue While Malaysia Hosts 2026 Grand Prix',
        body: 'Bahrain retains ticket proceeds while Malaysia covers local operating costs under the proposed race arrangement.',
      },
      { headlineLines: 2, bodyLines: 4, fitScale: 1 },
      DEFAULT_CAROUSEL_STYLE_PROFILE,
      ['Bahrain Keeps All Revenue While Malaysia Hosts 2026 Grand Prix'],
    )

    expect(verdict.reasons).toContain('duplicate_headline')
  })

  it('ENG-762 — a reference layout keeps the archetype word range; the sample count is only a target', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceSequence: [{
        position: 2,
        archetypeId: 'photo-explainer',
        layout: {
          source: 'reconciled_component_analysis' as const,
          confidence: 0.9,
          warnings: [],
          headlineSlot: {
            ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.headline,
            presence: 'required' as const,
            observedWords: 8,
            minWords: 7,
            maxWords: 8,
          },
        },
      }],
    }

    expect(evaluateCarouselCopyFit(
      { ...slide, headline: 'Malaysia invests in practical AI access for youths' },
      { headlineLines: 2, bodyLines: 4, fitScale: 1 },
      profile,
    ).reasons).not.toContain('headline_overfilled')
    // 5 words: inside the archetype's 4–14, so NOT underfilled although the sample had 8.
    expect(evaluateCarouselCopyFit(
      { ...slide, headline: 'Malaysia invests in AI access' },
      { headlineLines: 1, bodyLines: 4, fitScale: 1 },
      profile,
    ).reasons).not.toContain('headline_underfilled')
    expect(evaluateCarouselCopyFit(
      { ...slide, headline: 'AI access' },
      { headlineLines: 1, bodyLines: 4, fitScale: 1 },
      profile,
    ).reasons).toContain('headline_underfilled')
    // 10 words: inside 4–14, so NOT overfilled although the sample had 8; the measured box, not
    // the sample, is the ceiling.
    expect(evaluateCarouselCopyFit(
      { ...slide, headline: 'Malaysia invests in practical nationwide AI access for young people' },
      { headlineLines: 2, bodyLines: 4, fitScale: 1 },
      profile,
    ).reasons).not.toContain('headline_overfilled')
  })
})

describe('resolveCarouselCopySlots', () => {
  it('reduces a declared line budget to what the slot geometry can actually show', () => {
    const declared = resolveCarouselSlideTextSlots(DEFAULT_CAROUSEL_STYLE_PROFILE, slide)
    const resolved = resolveCarouselCopySlots(DEFAULT_CAROUSEL_STYLE_PROFILE, slide)

    expect(declared.body.maxLines).toBeGreaterThan(resolved.body.maxLines)
    expect(resolved.body.maxWords).toBeLessThanOrEqual(declared.body.maxWords)
    expect(resolved.body.maxCharacters).toBeGreaterThan(0)
  })

  it('keeps every tightened range internally consistent', () => {
    for (const position of [1, 2, 3, 4, 5]) {
      const resolved = resolveCarouselCopySlots(DEFAULT_CAROUSEL_STYLE_PROFILE, {
        position,
        kind: position === 1 ? 'cover' : 'news',
      })
      for (const slot of [resolved.headline, resolved.body]) {
        expect(slot.minLines).toBeLessThanOrEqual(slot.targetLines)
        expect(slot.targetLines).toBeLessThanOrEqual(slot.maxLines)
        expect(slot.minWords).toBeLessThanOrEqual(slot.maxWords)
      }
    }
  })

  it('states the measured character budget in the generation contract', () => {
    const formatted = formatCarouselGenerationCopyContracts(
      compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 5),
    )

    expect(formatted).toMatch(/headline: .*at most \d+ characters/)
    expect(formatted).toMatch(/body: .*at most \d+ characters/)
  })
})

describe('sanitizeCarouselEyebrow (ENG-688)', () => {
  it('keeps a short signpost, in any language, trimmed of wrapping punctuation', () => {
    expect(sanitizeCarouselEyebrow('The evidence')).toBe('The evidence')
    expect(sanitizeCarouselEyebrow('Apa yang berlaku')).toBe('Apa yang berlaku')
    expect(sanitizeCarouselEyebrow('  "Myth two:"  ')).toBe('Myth two')
    expect(sanitizeCarouselEyebrow('The   fix —')).toBe('The fix')
  })

  it('stores nothing when the writer sent nothing, or not a string', () => {
    expect(sanitizeCarouselEyebrow('')).toBe('')
    expect(sanitizeCarouselEyebrow('   ')).toBe('')
    expect(sanitizeCarouselEyebrow(undefined)).toBe('')
    expect(sanitizeCarouselEyebrow(null)).toBe('')
    expect(sanitizeCarouselEyebrow(42)).toBe('')
  })

  it('refuses a digit — a number on a slide is a claim no gate has seen', () => {
    // The Saqib sleep piece: "34,000 people", "65°F". "Myth 2" goes too; the prompt asks for
    // "Myth two", and the rule cannot tell a structural number from a statistic.
    expect(sanitizeCarouselEyebrow('34,000 people')).toBe('')
    expect(sanitizeCarouselEyebrow('65°F target')).toBe('')
    expect(sanitizeCarouselEyebrow('Myth 2')).toBe('')
    expect(sanitizeCarouselEyebrow('٣ mitos')).toBe('')
  })

  it('refuses anything longer than a signpost', () => {
    expect(sanitizeCarouselEyebrow('What happened next in court')).toBe('')
    expect(sanitizeCarouselEyebrow('a'.repeat(CAROUSEL_EYEBROW_MAX_CHARS + 1))).toBe('')
    expect(sanitizeCarouselEyebrow('Why it matters')).toBe('Why it matters')
    expect(CAROUSEL_EYEBROW_MAX_WORDS).toBe(3)
  })
})

describe('carouselEyebrowForPosition (ENG-688)', () => {
  it('never stores one on the cover or the brand end card, whatever the writer returned', () => {
    expect(carouselEyebrowForPosition({ value: 'Breaking', position: 1, totalSlides: 5, endCard: false })).toBe('')
    expect(carouselEyebrowForPosition({ value: 'Follow us', position: 5, totalSlides: 5, endCard: true })).toBe('')
  })

  it('keeps a story slide\'s label, including the last slide when it is not an end card', () => {
    expect(carouselEyebrowForPosition({ value: 'The evidence', position: 3, totalSlides: 5, endCard: false })).toBe('The evidence')
    expect(carouselEyebrowForPosition({ value: 'The takeaway', position: 5, totalSlides: 5, endCard: false })).toBe('The takeaway')
    expect(carouselEyebrowForPosition({ value: 'The takeaway', position: 4, totalSlides: 5, endCard: true })).toBe('The takeaway')
  })

  it('applies the sanitiser on the slides that may carry one', () => {
    expect(carouselEyebrowForPosition({ value: 'Myth 2', position: 2, totalSlides: 5, endCard: false })).toBe('')
    expect(carouselEyebrowForPosition({ value: undefined, position: 2, totalSlides: 5, endCard: false })).toBe('')
  })
})

describe('ENG-757 — a forbidden slot prints no numbers', () => {
  it('says FORBIDDEN and nothing about words or characters', async () => {
    const { compileCarouselGenerationCopyContracts, formatCarouselGenerationCopyContracts } = await import('@/lib/content/carousel-copy-fit')
    const { DEFAULT_CAROUSEL_STYLE_PROFILE } = await import('@/lib/content/carousel-style-profile')
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceSequence: [{
        position: 2,
        archetypeId: 'quote-card-dark',
        layout: {
          source: 'reconciled_component_analysis' as const,
          confidence: 0.9,
          warnings: [],
          headlineSlot: { ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.headline, presence: 'required' as const, minWords: 5, maxWords: 7, observedWords: 7 },
          bodySlot: { ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.body, presence: 'forbidden' as const, minWords: 25, maxWords: 80 },
        },
      }],
    }
    const text = formatCarouselGenerationCopyContracts(compileCarouselGenerationCopyContracts(profile as never, 3))
    const slide2 = text.split('Slide 2 ')[1]
    expect(slide2).toContain('- body: FORBIDDEN — return an empty string')
    expect(slide2).not.toMatch(/- body: forbidden; \d+-\d+ words/)
  })
})

describe('ENG-760 — shorten to fit, never drop', () => {
  const slots = (headline: Partial<{ maxWords: number; presence: 'required' | 'optional' | 'forbidden' }>, body: Partial<{ maxWords: number; presence: 'required' | 'optional' | 'forbidden' }>) => ({
    headline: { presence: 'required', minWords: 1, maxWords: 6, ...headline } as never,
    body: { presence: 'optional', minWords: 0, maxWords: 20, ...body } as never,
  })

  it('a 10-word headline against a 6-word cap keeps its first clause and says so', () => {
    const out = shortenCarouselCopyToFit(
      { headline: "The Sh244B deal closed before the court said it couldn't", body: 'Peter Ndegwa', highlightPhrase: 'Sh244B deal' },
      slots({ maxWords: 6 }, { maxWords: 3 }),
    )
    // Six words would end on "the"; the dangling connective is trimmed, so five ship.
    expect(out.headline).toBe('The Sh244B deal closed before')
    // "Peter Ndegwa" is a name, not prose, in a complete-prose slot: it is closed, not dropped.
    expect(out.body).toBe('Peter Ndegwa.')
    expect(out.changes).toEqual(['headline_shortened_to_fit', 'body_shortened_to_fit'])
    expect(out.highlightPhrase).toBe('Sh244B deal')
    expect(out.droppedFigures).toEqual([])
  })

  it('a headline with a clause break keeps the clause, not a word count', () => {
    const out = shortenCarouselCopyToFit(
      { headline: 'Pardon hinges on the fine — and on the Board keeping quiet', body: '' },
      slots({ maxWords: 6 }, {}),
    )
    expect(out.headline).toBe('Pardon hinges on the fine')
    expect(out.changes).toEqual(['headline_shortened_to_fit'])
  })

  it('a body over the cap keeps its leading complete sentences and names the figures it lost', () => {
    const out = shortenCarouselCopyToFit(
      { headline: 'Costs', body: 'RM1.69 billion tax bill for 2011-2017. RM5.25 billion civil suit fine. RM11.38 billion fine from 1MDB, under appeal. These obligations exist alongside the pardon.' },
      slots({ maxWords: 6 }, { maxWords: 14 }),
    )
    expect(out.body).toBe('RM1.69 billion tax bill for 2011-2017. RM5.25 billion civil suit fine.')
    expect(out.changes).toEqual(['body_shortened_to_fit', 'figures_dropped_for_fit'])
    expect(out.droppedFigures).toEqual(['11.38', '1'])
    // A figure that survives with different punctuation after it is not "dropped" (staging da4b830a: "June 2026.").
    const kept = shortenCarouselCopyToFit({ headline: 'Costs', body: 'Freeze lifted June 2026, then the deal closed.' }, slots({}, { maxWords: 3 }))
    expect(kept.body).toBe('Freeze lifted June.')
    expect(kept.droppedFigures).toEqual(['2026'])
    const punct = shortenCarouselCopyToFit({ headline: 'Costs', body: 'Court of Appeal lifted the freeze in June 2026, weeks before.' }, slots({}, { maxWords: 9 }))
    expect(punct.body).toBe('Court of Appeal lifted the freeze in June 2026.')
    expect(punct.droppedFigures).toEqual([])
  })

  it('a body whose first sentence alone is over the cap keeps its first clause, closed', () => {
    const out = shortenCarouselCopyToFit(
      { headline: 'Costs', body: 'Legal status of the stake is unresolved, enforceability is untested, and who absorbs reversal costs if ordered is unknown.' },
      slots({ maxWords: 6 }, { maxWords: 8 }),
    )
    expect(out.body).toBe('Legal status of the stake is unresolved.')
    expect(isCompleteCarouselProse(out.body)).toBe(true)
  })

  it('never cuts inside a name — staging 424fa908 shipped "Safaricom CEO Peter."', () => {
    // ENG-762 (5): a run of capitalised words that OPENS the text is a name and ships whole, over
    // the cap, rather than as its tail ("Wei Jiet." for Lim Wei Jiet on staging 43e7c6f8).
    const named = shortenCarouselCopyToFit({ headline: 'Deal closed', body: 'Safaricom CEO Peter Ndegwa' }, slots({ maxWords: 6 }, { maxWords: 3 }))
    expect(named.body).toBe('Safaricom CEO Peter Ndegwa.')
    const beforeName = shortenCarouselCopyToFit({ headline: 'Court voids Vodacom Group deal', body: '' }, slots({ maxWords: 3 }, {}))
    expect(beforeName.headline).toBe('Court voids')
    const noName = shortenCarouselCopyToFit({ headline: 'Deal closed before the court ruled', body: '' }, slots({ maxWords: 3 }, {}))
    expect(noName.headline).toBe('Deal closed before')
  })

  it('copy already inside every cap is returned untouched with no changes', () => {
    const out = shortenCarouselCopyToFit({ headline: 'Short and clear', body: 'One sentence.' }, slots({}, {}))
    expect(out).toMatchObject({ headline: 'Short and clear', body: 'One sentence.', changes: [], droppedFigures: [] })
  })

  it('a highlight that no longer sits in the shortened headline is dropped, never invented', () => {
    const out = shortenCarouselCopyToFit(
      { headline: 'Seven words that lead into the crucial ending phrase', body: '', highlightPhrase: 'ending phrase' },
      slots({ maxWords: 4 }, {}),
    )
    expect(out.headline).toBe('Seven words that lead')
    expect(out.highlightPhrase).toBeUndefined()
  })
})

describe('ENG-762 — a legacy one-word window is widened on read', () => {
  it('a stored reference layout with minWords = observed − 1 / maxWords = observed takes the archetype range', async () => {
    const { widenObservedWordWindow } = await import('@/lib/content/carousel-style-profile')
    const archetypeBody = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.body
    const legacy = { ...archetypeBody, presence: 'required' as const, observedWords: 28, minWords: 27, maxWords: 28 }
    const widened = widenObservedWordWindow(legacy, archetypeBody)
    expect(widened.minWords).toBe(Math.min(archetypeBody.minWords, widened.maxWords))
    expect(widened.maxWords).toBe(Math.max(archetypeBody.maxWords, 28))
    expect(widened.observedWords).toBe(28)
    // A range someone set on purpose is left alone.
    const deliberate = { ...legacy, minWords: 10, maxWords: 30 }
    expect(widenObservedWordWindow(deliberate, archetypeBody)).toEqual(deliberate)
    // A forbidden slot stays forbidden.
    expect(widenObservedWordWindow({ ...legacy, presence: 'forbidden' as const }, archetypeBody).presence).toBe('forbidden')
  })

  it('the writer is told the sample count as a target inside the range', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceSequence: [{
        position: 2,
        archetypeId: 'photo-explainer',
        layout: {
          source: 'reconciled_component_analysis' as const,
          confidence: 0.9,
          warnings: [],
          bodySlot: {
            ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.body,
            presence: 'required' as const,
            observedWords: 28,
            minWords: 27,
            maxWords: 28,
          },
        },
      }],
    }
    const slots = resolveCarouselCopySlots(profile, { position: 2, kind: 'content' })
    expect(slots.body.minWords).toBeLessThan(20)
    expect(slots.body.maxWords).toBeGreaterThan(28)
    expect(slots.body.observedWords).toBe(28)
  })
})

describe('ENG-762 — the second text block is bounded, never rewritten', () => {
  it('keeps whole rows while they fit, drops the rest; no slot means nothing', async () => {
    const { boundCarouselSecondaryBody } = await import('@/lib/content/carousel-copy-fit')
    const slot = { presence: 'optional' as const, maxWords: 8, maxLines: 4 }
    expect(boundCarouselSecondaryBody('Fine: RM50 million\nTerm: to August 2028\nBreach: immediate return to prison', slot))
      .toBe('Fine: RM50 million\nTerm: to August 2028')
    expect(boundCarouselSecondaryBody('Fine: RM50 million', slot)).toBe('Fine: RM50 million')
    expect(boundCarouselSecondaryBody('Fine: RM50 million', undefined)).toBeUndefined()
    expect(boundCarouselSecondaryBody('   ', slot)).toBeUndefined()
  })

  it('the writer contract names secondary_body only where the reference has a second block', () => {
    const withSecondary = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceSequence: [{
        position: 2,
        archetypeId: 'photo-explainer',
        layout: {
          source: 'reconciled_component_analysis' as const,
          confidence: 0.9,
          warnings: [],
          secondaryBodySlot: {
            ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.body,
            presence: 'optional' as const,
            observedWords: 20,
            minWords: 19,
            maxWords: 20,
          },
        },
      }],
    }
    const contracts = compileCarouselGenerationCopyContracts(withSecondary, 3)
    expect(contracts[1].secondaryBody).toBeDefined()
    // ENG-762 (1): the legacy ±1 window is widened on read for this slot too.
    expect(contracts[1].secondaryBody!.minWords).toBeLessThan(19)
    expect(contracts[0].secondaryBody).toBeUndefined()
    const prompt = formatCarouselGenerationCopyContracts(contracts)
    expect(prompt).toMatch(/Slide 2[\s\S]*secondary_body: this position has a SECOND text block/)
    expect(prompt).toMatch(/Slide 1[\s\S]*secondary_body: none/)
  })
})

describe('ENG-762 (5) — a name is never cut', () => {
  it('a body that IS a name longer than the cap ships whole, over the cap', () => {
    const slots = {
      headline: { ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.headline, presence: 'required' as const, maxWords: 8, maxCharacters: 60 },
      body: { ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.body, presence: 'required' as const, maxWords: 2, maxCharacters: 20 },
    }
    const out = shortenCarouselCopyToFit({ headline: 'I really do not know the details', body: 'Lim Wei Jiet' }, slots)
    expect(out.body).toBe('Lim Wei Jiet.')
    // The words BEFORE a name still win when there are any.
    const before = shortenCarouselCopyToFit({ headline: 'Deal closed', body: 'The lawyer is Lim Wei Jiet' }, { ...slots, body: { ...slots.body, maxWords: 4 } })
    expect(before.body).toBe('The lawyer is.')
  })
})

describe('ENG-762 (6) — a quotation headline carries quotation marks', () => {
  it('wraps a headline the article contains verbatim, leaves a paraphrase and an already-quoted line alone', async () => {
    const { quoteHeadlineWhenReferenceQuotes } = await import('@/lib/content/carousel-copy-fit')
    const quotes = { semanticPattern: [{ visualRole: 'headline', contentKind: 'quotation' }] }
    const article = 'Lim Wei Jiet told reporters: "I really do not know the details or limitations imposed," adding that the law was silent.'
    expect(quoteHeadlineWhenReferenceQuotes('I really do not know the details or limitations imposed', quotes, article))
      .toBe('“I really do not know the details or limitations imposed”')
    expect(quoteHeadlineWhenReferenceQuotes('The lawyer does not know the details', quotes, article))
      .toBe('The lawyer does not know the details')
    expect(quoteHeadlineWhenReferenceQuotes('“Already quoted”', quotes, article)).toBe('“Already quoted”')
    expect(quoteHeadlineWhenReferenceQuotes('I really do not know the details or limitations imposed', { semanticPattern: [] }, article))
      .toBe('I really do not know the details or limitations imposed')
  })
})

describe('ENG-762 (7) — the re-test findings', () => {
  it('a hard box cap lowers the floor too, so a byline box is never a 5–5 window', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceSequence: [{
        position: 1,
        archetypeId: 'cover',
        layout: {
          source: 'reconciled_component_analysis' as const,
          confidence: 0.9,
          warnings: [],
          bodySlot: {
            ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].slots.body,
            presence: 'required' as const,
            box: { x: 0.1, y: 0.888, width: 0.42, height: 0.026 },
            maxLines: 1, targetLines: 1, minLines: 1,
            observedWords: 3, minWords: 2, maxWords: 3,
            typography: { family: 'sans' as const, sizePx: 24, weight: 400, lineHeight: 1.2, letterSpacingEm: 0 },
          },
        },
      }],
    }
    const slots = resolveCarouselCopySlots(profile, { position: 1, kind: 'cover' }, { canvas: { width: 1080, height: 1350 } })
    expect(slots.body.minWords).toBeLessThan(slots.body.maxWords)
  })

  it('a shortened quotation keeps its closing mark, and a firm name with "&" is never cut', () => {
    const slots = {
      headline: { ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.headline, presence: 'required' as const, maxWords: 6, maxCharacters: 60 },
      body: { ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.body, presence: 'required' as const, maxWords: 2, maxCharacters: 20 },
    }
    const out = shortenCarouselCopyToFit({ headline: '"A significant part of Najib\'s assets remained frozen under enforcement orders"', body: 'Shafee & Co.' }, slots)
    expect(out.headline).toMatch(/^".*"$/)
    expect(out.headline.split('"').length).toBe(3)
    expect(out.body).toBe('Shafee & Co.')
  })

  it('a second block is described by its observed shape, and a one-line slot keeps the first row only', async () => {
    const { boundCarouselSecondaryBody, secondaryShapeFor } = await import('@/lib/content/carousel-copy-fit')
    const rows = { box: { x: 0.15, y: 0.18, width: 0.7, height: 0.17 }, maxLines: 5 }
    expect(secondaryShapeFor(rows, [{ box: rows.box, observedText: 'AI Model: ChatGPT\nUse Case: Writing lyrics\nMonthly cost: $18' }])).toBe('rows')
    expect(secondaryShapeFor(rows, [{ box: rows.box, observedText: 'For years, Trishika taught young children to dance.\nThere was no shortage of music.' }])).toBe('paragraph')
    expect(secondaryShapeFor({ box: { x: 0.1, y: 0.852, width: 0.78, height: 0.028 }, maxLines: 1 }, [])).toBe('line')
    expect(boundCarouselSecondaryBody('King granted house arrest pardon\nCondition: pay RM50 million\nProblem: money frozen', { presence: 'optional', maxWords: 16, maxLines: 1 }))
      .toBe('King granted house arrest pardon')
  })
})

describe('ENG-764 — a quotation is never cut', () => {
  // Cap 9: the 11-word quote is within the ~1.4× the compositor can shrink to, so it ships whole.
  const slots = {
    headline: { ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.headline, presence: 'required' as const, maxWords: 9, maxCharacters: 60 },
    body: { ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.body, presence: 'required' as const, maxWords: 30, maxCharacters: 200 },
  }

  it('the shortener ships a quotation headline whole, over the cap, and flags it', async () => {
    const { isQuotationHeadline } = await import('@/lib/content/carousel-copy-fit')
    const quote = '“A significant part of Najib’s assets remained frozen under enforcement orders”'
    const out = shortenCarouselCopyToFit({ headline: quote, body: 'Shafee & Co. said so in a statement.' }, slots)
    expect(out.headline).toBe(quote)
    expect(out.changes).toContain('quote_kept_over_cap')
    expect(out.changes).not.toContain('headline_shortened_to_fit')
    expect(isQuotationHeadline(quote)).toBe(true)
    expect(isQuotationHeadline('Assets frozen, fine unpaid')).toBe(false)
    // A plain headline is still shortened as before.
    const plain = shortenCarouselCopyToFit({ headline: 'The deal closed before the court said it could not', body: 'Body text here.' }, slots)
    expect(plain.changes).toContain('headline_shortened_to_fit')
  })

  it('a rewritten quotation must be a verbatim passage of the original or the article', async () => {
    const { isVerbatimQuotePassage } = await import('@/lib/content/carousel-copy-fit')
    const original = '"A significant part of Najib\'s assets remained frozen under enforcement orders"'
    const article = 'Shafee & Co. said: "A significant part of Najib\'s assets remained frozen under enforcement orders, and their disposal is not within his sole control."'
    expect(isVerbatimQuotePassage('“Assets remained frozen under enforcement orders”', original, article)).toBe(true)
    expect(isVerbatimQuotePassage('“Their disposal is not within his sole control”', original, article)).toBe(true)
    expect(isVerbatimQuotePassage('“Najib\'s assets are frozen”', original, article)).toBe(false)
    expect(isVerbatimQuotePassage('“Assets”', original, article)).toBe(false)
  })
})

describe('ENG-764 — a quotation the slot cannot hold even when shrunk is abridged visibly', () => {
  it('within ~1.4× the cap it ships whole; beyond that it gets a visible ellipsis inside the marks', () => {
    const slots = {
      headline: { ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.headline, presence: 'required' as const, maxWords: 7, maxCharacters: 60 },
      body: { ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.body, presence: 'required' as const, maxWords: 30, maxCharacters: 200 },
    }
    const nine = '"Until the fine is paid our client remains in Kajang"'
    expect(shortenCarouselCopyToFit({ headline: nine, body: 'Body.' }, slots).headline).toBe(nine)
    const twelve = '"A significant part of his assets remains subject to freezing orders today"'
    const out = shortenCarouselCopyToFit({ headline: twelve, body: 'Body.' }, slots)
    expect(out.headline).toBe('"A significant part of his assets…"')
    expect(out.changes).toContain('quote_abridged_with_ellipsis')
    expect(out.changes).not.toContain('headline_shortened_to_fit')
    const curly = shortenCarouselCopyToFit({ headline: '“A significant part of his assets remains subject to freezing orders today”', body: 'Body.' }, slots)
    expect(curly.headline).toBe('“A significant part of his assets…”')
  })
})

describe('ENG-995 — the brand end card is never rewritten to fill a box', () => {
  const endCard = (body: string): CarouselRenderSlide => ({
    position: 5,
    kind: 'close',
    styleArchetypeRole: 'close_cta',
    headline: 'Follow A47 for more',
    body,
    asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' },
  })
  const overlong = Array.from({ length: 60 }, () => 'word').join(' ')

  it('passes the fixed follow line whatever the borrowed layout asks of it', () => {
    expect(evaluateCarouselCopyContract(endCard(overlong), DEFAULT_CAROUSEL_STYLE_PROFILE, [], { totalSlides: 5, endCard: true, painted: true }))
      .toEqual({ status: 'pass', reasons: [] })
  })

  it('still checks a story slide that ends up last (slides added after the card in chat)', () => {
    const story = { ...endCard(overlong), styleArchetypeRole: 'photo_explainer' as const }
    expect(evaluateCarouselCopyContract(story, DEFAULT_CAROUSEL_STYLE_PROFILE, [], { totalSlides: 5, endCard: true, painted: true }).status).toBe('rewrite')
  })

  it('still checks the style\'s own call-to-action closer, which the writer words', () => {
    expect(evaluateCarouselCopyContract(endCard(overlong), DEFAULT_CAROUSEL_STYLE_PROFILE, [], { totalSlides: 5, endCard: false, closesOnCallToAction: true, painted: true }).reasons)
      .toContain('body_overfilled')
  })
})
