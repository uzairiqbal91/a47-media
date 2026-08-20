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

  it('enforces the selected two-slide carousel over a five-slide request', () => {
    expect(resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['cover', 'second'],
      requestedSlideCount: 5,
    })).toEqual({
      slideCount: 2,
      requestedSlideCount: 5,
      requestedSlideCountSource: 'operator_request',
      source: 'selected_style',
      selectedReferenceCount: 2,
      referenceSlideCount: 2,
      referenceComplete: null,
      fidelityMode: 'exact_reference',
      countMismatch: true,
      exactPositionMapping: true,
      reasonCode: 'selected_style_slide_count_enforced',
      warning: expect.stringContaining('Generated 2 instead of the requested 5'),
    })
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

  it('uses the selected style as the baseline when the count came from an internal preset', () => {
    expect(resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['cover', 'second'],
      selectedReferenceSlideCount: 2,
      selectedReferenceComplete: true,
      requestedSlideCount: 7,
      requestedSlideCountSource: 'format_preset',
    })).toMatchObject({
      slideCount: 2,
      requestedSlideCount: 7,
      requestedSlideCountSource: 'format_preset',
      countMismatch: false,
      reasonCode: 'selected_style_count_defaulted',
      warning: null,
    })
  })

  it('uses only unique usable reference ids for the contract count', () => {
    expect(resolveCarouselStyleContract({
      selectedReferenceAssetIds: ['cover', 'cover', 'second', null, ''],
      requestedSlideCount: 7,
    }).slideCount).toBe(2)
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
