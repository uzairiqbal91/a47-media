import { describe, expect, it } from 'vitest'
import {
  carouselStyleContractTitle,
  readCarouselStyleContractFromCopy,
  resolveCarouselStyleContract,
  type CarouselStyleContract,
} from './carousel-style-contract'

describe('resolveCarouselStyleContract', () => {
  it('keeps an explicit five-slide request when one image was selected as a style seed', () => {
    expect(resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['single-image'],
      selectedReferenceSlideCount: 1,
      selectedReferenceComplete: true,
      selectedReferenceKind: 'single_image_seed',
      requestedSlideCount: 5,
    })).toMatchObject({
      slideCount: 5,
      fidelityMode: 'brand_adapted',
      countMismatch: true,
      exactPositionMapping: false,
      reasonCode: 'single_image_seed_adapted',
      warning: expect.stringContaining('remaining 4 slide(s)'),
    })
  })

  it('treats a legacy one-image selection as a style seed before reference-kind metadata existed', () => {
    expect(resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['single-image'],
      selectedReferenceSlideCount: 1,
      selectedReferenceComplete: true,
      requestedSlideCount: 5,
    })).toMatchObject({
      slideCount: 5,
      fidelityMode: 'brand_adapted',
      reasonCode: 'single_image_seed_adapted',
    })
  })

  describe('ENG-609 — a seed set is not a deck, so it cannot dictate the slide count', () => {
    // The prod shape that shipped 3 slides whatever was asked: ONE image assigned to the cover
    // role. The route declares `slide_count: 3` (the number of ROLES) and `complete: false`
    // (two roles unfilled), which used to route it through the partial-deck branch.
    const oneCoverSeed = {
      selectedReferenceAssetIds: ['cover-seed'],
      selectedReferenceSlideCount: 3,
      selectedReferenceComplete: false,
      selectedReferenceKind: 'multi_seed_set',
    }

    it.each([2, 5, 8])('gives the operator %i slides from a one-image seed set, not the 3 roles', (requested) => {
      expect(resolveCarouselStyleContract({ ...oneCoverSeed, requestedSlideCount: requested })).toMatchObject({
        slideCount: requested,
        requestedSlideCount: requested,
        selectedReferenceCount: 1,
        referenceSlideCount: 3,
        referenceComplete: false,
        fidelityMode: 'brand_adapted',
        countMismatch: true,
        exactPositionMapping: false,
        reasonCode: 'single_image_seed_adapted',
        warning: expect.stringContaining(`design seeds for ${requested} slides`),
      })
    })

    it('a preset default of 7 against a one-image seed set is still 7, not 3', () => {
      expect(resolveCarouselStyleContract({
        ...oneCoverSeed,
        requestedSlideCount: 7,
        requestedSlideCountSource: 'format_preset',
      })).toMatchObject({ slideCount: 7, reasonCode: 'single_image_seed_adapted' })
    })

    it('a complete three-role seed set still yields the requested count', () => {
      expect(resolveCarouselStyleContract({
        selectedReferenceAssetIds: ['cover-seed', 'content-seed', 'closing-seed'],
        selectedReferenceSlideCount: 3,
        selectedReferenceComplete: true,
        selectedReferenceKind: 'multi_seed_set',
        requestedSlideCount: 5,
      })).toMatchObject({
        slideCount: 5,
        selectedReferenceCount: 3,
        fidelityMode: 'brand_adapted',
        reasonCode: 'single_image_seed_adapted',
        warning: expect.stringContaining('3 selected style image(s)'),
      })
    })

    it('never describes a seed set as a partial deck, even when the counts happen to agree', () => {
      expect(resolveCarouselStyleContract({ ...oneCoverSeed, requestedSlideCount: 3 })).toMatchObject({
        slideCount: 3,
        reasonCode: expect.not.stringMatching(/partial_style_reference_adapted/),
      })
    })

    it('keeps the single-image wording for a single_image_seed', () => {
      expect(resolveCarouselStyleContract({
        selectedReferenceAssetIds: ['single-image'],
        selectedReferenceSlideCount: 1,
        selectedReferenceComplete: true,
        selectedReferenceKind: 'single_image_seed',
        requestedSlideCount: 2,
      })).toMatchObject({
        slideCount: 2,
        reasonCode: 'single_image_seed_adapted',
        warning: expect.stringContaining('One selected image'),
      })
    })

    it('a partial imported DECK resolves to its own declared length when nobody asked for a count', () => {
      expect(resolveCarouselStyleContract({
        selectedReferenceAssetIds: ['cover', 'second'],
        selectedReferenceSlideCount: 5,
        selectedReferenceComplete: false,
        selectedReferenceKind: 'partial_carousel',
        requestedSlideCount: 2,
        requestedSlideCountSource: 'format_preset',
      })).toMatchObject({ slideCount: 5, reasonCode: 'partial_style_reference_adapted' })
    })

    it('ENG-890 (RC7) — the operator\'s count wins over a partial deck: THR\'s single cards were 8 slides', () => {
      // Prod n=11 / n=15 (28 Sept 2026): a 3-of-8 partial reference, a single card asked for
      // (2 slides), 8 rendered — the first three with no text at all.
      expect(resolveCarouselStyleContract({
        selectedReferenceAssetIds: ['a', 'b', 'c'],
        selectedReferenceSlideCount: 8,
        selectedReferenceComplete: false,
        selectedReferenceKind: 'partial_carousel',
        requestedSlideCount: 2,
        requestedSlideCountSource: 'operator_request',
        fidelityMode: 'brand_adapted',
      })).toMatchObject({
        slideCount: 2,
        requestedSlideCount: 2,
        referenceComplete: false,
        countMismatch: true,
        exactPositionMapping: false,
        reasonCode: 'partial_style_reference_adapted',
        warning: expect.stringContaining('Generated the requested 2 slide(s)'),
      })
    })
  })

  it('gives the operator the count they asked for, over the selected style', () => {
    // POLICY REVERSAL (Andre, 2026-08-30): what the operator states in chat supersedes a saved
    // brand default. This branch used to ship the reference's count and explain itself in
    // `warning` — "5 slides" against a saved 9-slide reference produced NINE on staging, and the
    // documented escape needed the model to ask first and set two flags. It never asked.
    //
    // The structural cost is not hidden, it is recorded: `exactPositionMapping` is false because
    // slides beyond the reference positions are extrapolated rather than matched.
    expect(resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['cover', 'second'],
      requestedSlideCount: 5,
    })).toEqual({
      slideCount: 5,
      requestedSlideCount: 5,
      requestedSlideCountSource: 'operator_request',
      source: 'selected_style',
      selectedReferenceCount: 2,
      referenceSlideCount: 2,
      referenceComplete: null,
      fidelityMode: 'brand_adapted',
      countMismatch: true,
      exactPositionMapping: false,
      reasonCode: 'selected_style_count_override_confirmed',
      warning: expect.stringContaining('the requested 5 were generated'),
    })
  })

  it('a matching count is still an exact position-for-position render', () => {
    const contract = resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['cover', 'second'],
      requestedSlideCount: 2,
    })
    expect(contract.slideCount).toBe(2)
    expect(contract.exactPositionMapping).toBe(true)
    expect(contract.fidelityMode).toBe('exact_reference')
    expect(contract.warning).toBeNull()
  })

  it('honors a different requested count only after the brand-adapted override is acknowledged', () => {
    expect(resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['cover', 'second'],
      requestedSlideCount: 5,
      fidelityMode: 'brand_adapted',
      mismatchAcknowledged: true,
    })).toEqual({
      slideCount: 5,
      requestedSlideCount: 5,
      requestedSlideCountSource: 'operator_request',
      source: 'selected_style',
      selectedReferenceCount: 2,
      referenceSlideCount: 2,
      referenceComplete: null,
      fidelityMode: 'brand_adapted',
      countMismatch: true,
      exactPositionMapping: false,
      reasonCode: 'selected_style_count_override_confirmed',
      warning: expect.stringContaining('not exact structural matches'),
    })
  })

  it('fails safely to the reference count when an adapted override is not acknowledged', () => {
    expect(resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['cover', 'second'],
      requestedSlideCount: 5,
      fidelityMode: 'brand_adapted',
    })).toMatchObject({
      slideCount: 2,
      fidelityMode: 'exact_reference',
      exactPositionMapping: true,
      reasonCode: 'brand_adapted_acknowledgement_missing',
    })
  })

  it('marks an incomplete imported carousel as adapted instead of claiming exact fidelity', () => {
    expect(resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['cover', 'second', 'third', 'fourth'],
      selectedReferenceSlideCount: 7,
      selectedReferenceComplete: false,
      requestedSlideCount: 5,
      requestedSlideCountSource: 'format_preset',
    })).toMatchObject({
      slideCount: 7,
      selectedReferenceCount: 4,
      referenceSlideCount: 7,
      referenceComplete: false,
      fidelityMode: 'brand_adapted',
      exactPositionMapping: false,
      reasonCode: 'partial_style_reference_adapted',
      warning: expect.stringContaining('Only 4 of 7'),
    })
  })

  it('records an exact reference match without a warning', () => {
    expect(resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['cover', 'second'],
      requestedSlideCount: 2,
    })).toMatchObject({
      slideCount: 2,
      countMismatch: false,
      exactPositionMapping: true,
      reasonCode: 'selected_style_count_matches',
      warning: null,
    })
  })

  it('ENG-1081 — a SHORTER style no longer cuts a preset-sized carousel: the style stretches', () => {
    expect(resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['cover', 'second', 'third', 'end'],
      selectedReferenceSlideCount: 4,
      selectedReferenceComplete: true,
      requestedSlideCount: 7,
      requestedSlideCountSource: 'format_preset',
    })).toMatchObject({
      slideCount: 7,
      requestedSlideCount: 7,
      requestedSlideCountSource: 'format_preset',
      fidelityMode: 'brand_adapted',
      exactPositionMapping: false,
      countMismatch: true,
      reasonCode: 'selected_style_stretched_to_story',
    })
  })

  it('a LONGER style still sets the count when the count came from an internal preset', () => {
    expect(resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
      selectedReferenceSlideCount: 9,
      selectedReferenceComplete: true,
      requestedSlideCount: 7,
      requestedSlideCountSource: 'format_preset',
    })).toMatchObject({
      slideCount: 9,
      fidelityMode: 'exact_reference',
      reasonCode: 'selected_style_count_defaulted',
      warning: null,
    })
  })

  it('uses only unique usable reference ids when counting the references', () => {
    // Duplicates and blanks must not inflate the reference count. Asserted on
    // `selectedReferenceCount` rather than `slideCount`, which now follows the operator's request —
    // the dedupe is what this test is actually about, and it kept working when the policy changed.
    const contract = resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['cover', 'cover', 'second', null, ''],
      requestedSlideCount: 7,
    })
    expect(contract.selectedReferenceCount).toBe(2)
    expect(contract.referenceSlideCount).toBe(2)
    expect(contract.slideCount).toBe(7)
  })

  it('preserves the requested or preset count when no style is selected', () => {
    expect(resolveCarouselStyleContract({
      selectedReferenceAssetIds: [],
      requestedSlideCount: 7,
    })).toMatchObject({
      slideCount: 7,
      source: 'request_or_preset',
      countMismatch: false,
      exactPositionMapping: false,
      reasonCode: 'no_selected_style_count',
      warning: null,
    })
  })

  it('reads a persisted contract for agent and UI diagnostics', () => {
    const contract = resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['cover', 'second'],
      requestedSlideCount: 5,
    })
    expect(readCarouselStyleContractFromCopy({ style_contract: contract })).toEqual(contract)
  })

  it('rejects malformed persisted contract metadata', () => {
    expect(readCarouselStyleContractFromCopy({
      style_contract: {
        slideCount: 99,
        requestedSlideCount: 5,
        selectedReferenceCount: 2,
      },
    })).toBeNull()
  })
})

describe('carouselStyleContractTitle', () => {
  it('QA-022 regression: a zero-reference preset default is titled "Default slide count", never "Exact reference"', () => {
    // Verbatim contract persisted by the failed 2026-08-13 QA run (content_output d40fbd10).
    const qaDayContract: CarouselStyleContract = {
      source: 'request_or_preset',
      warning: null,
      reasonCode: 'no_selected_style_count',
      slideCount: 7,
      fidelityMode: 'exact_reference',
      countMismatch: false,
      referenceComplete: null,
      referenceSlideCount: 0,
      requestedSlideCount: 7,
      exactPositionMapping: false,
      selectedReferenceCount: 0,
      requestedSlideCountSource: 'format_preset',
    }
    const title = carouselStyleContractTitle(qaDayContract)
    expect(title).toBe('Default slide count')
    expect(title).not.toContain('reference')
  })

  it('an operator-requested count without a reference is titled "Requested slide count"', () => {
    const contract = resolveCarouselStyleContract({
      selectedReferenceAssetIds: [],
      requestedSlideCount: 5,
      requestedSlideCountSource: 'operator_request',
    })
    expect(carouselStyleContractTitle(contract)).toBe('Requested slide count')
  })

  it('keeps the reference titles when a style reference actually exists', () => {
    const exact = resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['a', 'b'],
      requestedSlideCount: 2,
    })
    expect(carouselStyleContractTitle(exact)).toBe('Exact reference slide count')

    const partial = resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['a'],
      selectedReferenceSlideCount: 7,
      selectedReferenceComplete: false,
      requestedSlideCount: 7,
    })
    expect(carouselStyleContractTitle(partial)).toBe('Partial reference style')
  })
})

describe('ENG-427 — requested counts above the preset ceiling', () => {
  /**
   * The production incident, reproduced from the run rows. Workspace andre-trungphan asked only for
   * "a carousel"; the agent invented 13. Runs 26940904 / a7b18acf / f2d09933 / a0477784 / 097f5feb
   * all carried `format_intent.slides = 13`, all anchored the 10-slide `Carousel 10` preset, and
   * none produced a content_output. The assertion that matters is on `slideCount`, because that is
   * the number `automation/pipeline.ts` puts in the copy prompt AND asserts the model's reply
   * against — a mismatch there throws, and the killed step is retried until the turn's budget dies.
   */
  it('resolves a 13-slide request to the 10 slides a preset can actually serve', () => {
    expect(resolveCarouselStyleContract({ requestedSlideCount: 13 })).toMatchObject({
      slideCount: 10,
      source: 'request_or_preset',
      reasonCode: 'requested_count_exceeded_supported_max',
      warning: expect.stringContaining('13-slide carousel was requested'),
    })
  })

  it('names both counts, so the operator is never silently given a different deck', () => {
    const { warning } = resolveCarouselStyleContract({ requestedSlideCount: 20 })
    expect(warning).toContain('20-slide carousel was requested')
    expect(warning).toContain('Generated 10 slide(s)')
  })

  it('leaves a count the ladder can serve completely alone', () => {
    expect(resolveCarouselStyleContract({ requestedSlideCount: 10 })).toMatchObject({
      slideCount: 10,
      reasonCode: 'no_selected_style_count',
      warning: null,
    })
  })

  /**
   * The two branches that return `requestedSlideCount` AS `slideCount`. A clamp written inside the
   * no-reference branch alone would pass the tests above and still ship 13 down both of these.
   */
  it('binds the single-image-seed branch, which returns the requested count as the resolved count', () => {
    expect(resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['single-image'],
      selectedReferenceSlideCount: 1,
      selectedReferenceComplete: true,
      selectedReferenceKind: 'single_image_seed',
      requestedSlideCount: 13,
    })).toMatchObject({
      slideCount: 10,
      reasonCode: 'single_image_seed_adapted',
    })
  })

  it('binds the acknowledged brand-adapted override, the other requested-count-wins branch', () => {
    expect(resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['cover', 'second', 'third'],
      selectedReferenceSlideCount: 3,
      selectedReferenceComplete: true,
      requestedSlideCount: 13,
      fidelityMode: 'brand_adapted',
      mismatchAcknowledged: true,
    })).toMatchObject({
      slideCount: 10,
      reasonCode: 'selected_style_count_override_confirmed',
    })
  })

  it('keeps the selected-style reason code and leads with the ceiling notice', () => {
    const contract = resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['cover'],
      selectedReferenceSlideCount: 4,
      selectedReferenceComplete: false,
      requestedSlideCount: 13,
    })
    expect(contract.reasonCode).toBe('partial_style_reference_adapted')
    expect(contract.warning?.startsWith('A 13-slide carousel was requested')).toBe(true)
    expect(contract.warning).toContain('reference slide(s) are available')
  })

  it('a reference deck deeper than the preset ceiling still renders every reference slide', () => {
    // Not bound by the ceiling on purpose: 12 references carry per-slide evidence for all 12.
    expect(resolveCarouselStyleContract({
      selectedReferenceAssetIds: Array.from({ length: 12 }, (_, i) => `slide-${i}`),
      selectedReferenceSlideCount: 12,
      selectedReferenceComplete: true,
      requestedSlideCount: 12,
    })).toMatchObject({ slideCount: 12, fidelityMode: 'exact_reference' })
  })

  it('keeps the combined warning inside the 1,000 chars both output layers declare', () => {
    // The strict output layer rejects an over-long warning outright rather than truncating, and a
    // rejected contract reaches the agent as nothing at all.
    const contract = resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['cover'],
      selectedReferenceSlideCount: 4,
      selectedReferenceComplete: false,
      requestedSlideCount: 13,
    })
    expect(contract.warning!.length).toBeLessThanOrEqual(1_000)
  })

  it('survives a round-trip through the persisted-contract reader', () => {
    const contract = resolveCarouselStyleContract({ requestedSlideCount: 13 })
    expect(readCarouselStyleContractFromCopy({ style_contract: contract })).toEqual(contract)
  })
})

describe('ENG-785 — a reference SET is a seed: the requested count wins, always by role', () => {
  const fiveSlideSet = {
    selectedReferenceAssetIds: ['cover', 'c1', 'c2', 'c3', 'ending'],
    selectedReferenceSlideCount: 5,
    selectedReferenceComplete: true,
    selectedReferenceKind: 'reference_set',
  }

  it.each([3, 7, 10])('gives the operator %i slides from a five-slide set', (requested) => {
    expect(resolveCarouselStyleContract({ ...fiveSlideSet, requestedSlideCount: requested })).toMatchObject({
      slideCount: requested,
      selectedReferenceCount: 5,
      fidelityMode: 'brand_adapted',
      countMismatch: true,
      exactPositionMapping: false,
      reasonCode: 'single_image_seed_adapted',
      warning: expect.stringContaining('rotate through the set'),
    })
  })

  it('even when the counts agree it stays a role mapping, never position-for-position', () => {
    expect(resolveCarouselStyleContract({ ...fiveSlideSet, requestedSlideCount: 5 })).toMatchObject({
      slideCount: 5,
      fidelityMode: 'brand_adapted',
      countMismatch: false,
      exactPositionMapping: false,
      reasonCode: 'single_image_seed_adapted',
    })
  })

  it('a preset default against a set is still the preset', () => {
    expect(resolveCarouselStyleContract({ ...fiveSlideSet, requestedSlideCount: 7, requestedSlideCountSource: 'format_preset' }))
      .toMatchObject({ slideCount: 7, reasonCode: 'single_image_seed_adapted' })
  })
})

describe('ENG-974 — own copy decides the count; the style set decides only the look', () => {
  // Stephanie's founder post (prod run 872c5653): eleven slides of copy against a complete ten-slide set.
  const tenSlideSet = {
    selectedReferenceAssetIds: Array.from({ length: 10 }, (_, index) => `ref-${index + 1}`),
    selectedReferenceSlideCount: 10,
    selectedReferenceComplete: true,
    selectedReferenceKind: 'complete_carousel',
  }

  it('gives eleven slides of own copy eleven slides, past the preset ceiling and the set\'s ten', () => {
    const contract = resolveCarouselStyleContract({ ...tenSlideSet, requestedSlideCount: 11, ownCopy: true })
    expect(contract).toMatchObject({
      slideCount: 11,
      requestedSlideCount: 11,
      source: 'selected_style',
      fidelityMode: 'brand_adapted',
      countMismatch: true,
      exactPositionMapping: false,
      reasonCode: 'selected_style_count_override_confirmed',
    })
    expect(contract.warning).not.toContain('most any available carousel format supports')
  })

  it('the same eleven without own copy keeps today\'s ten-slide ceiling', () => {
    expect(resolveCarouselStyleContract({ ...tenSlideSet, requestedSlideCount: 11 })).toMatchObject({
      slideCount: 10,
      warning: expect.stringContaining('11-slide carousel was requested'),
    })
  })

  it('an unacknowledged brand-adapted override never cuts own copy back to the set\'s count', () => {
    expect(resolveCarouselStyleContract({ ...tenSlideSet, requestedSlideCount: 11, fidelityMode: 'brand_adapted', ownCopy: true }))
      .toMatchObject({ slideCount: 11, reasonCode: 'selected_style_count_override_confirmed' })
  })

  it('own copy runs up to the render band of 20, and no further', () => {
    expect(resolveCarouselStyleContract({ requestedSlideCount: 20, ownCopy: true })).toMatchObject({ slideCount: 20, warning: null })
    // Never silently: the reviewer is told the copy had more slides than a carousel renders.
    expect(resolveCarouselStyleContract({ requestedSlideCount: 25, ownCopy: true })).toMatchObject({
      slideCount: 20,
      warning: 'A 25-slide carousel was requested, but 20 slides is the most a carousel can render. Generated 20 slide(s) instead.',
    })
  })

  it('own copy that states no count still takes the set\'s count as its default', () => {
    expect(resolveCarouselStyleContract({ ...tenSlideSet, requestedSlideCount: 7, requestedSlideCountSource: 'format_preset', ownCopy: true }))
      .toMatchObject({ slideCount: 10, reasonCode: 'selected_style_count_defaulted' })
  })

  it('survives the persisted-contract reader at eleven slides', () => {
    const contract = resolveCarouselStyleContract({ ...tenSlideSet, requestedSlideCount: 11, ownCopy: true })
    expect(readCarouselStyleContractFromCopy({ style_contract: contract })).toEqual(contract)
  })
})
