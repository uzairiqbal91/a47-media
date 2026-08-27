import { clampSlideCount } from '@/lib/content/format-intent'
import type { CarouselFidelityMode } from '@/lib/content/format-intent'

/**
 * THE list of style-contract reason codes.
 *
 * Exported as a tuple so every consumer DERIVES from it — the union type, the runtime guard below,
 * and `TOOL_OUTPUT_SCHEMAS.generate_full_pipeline`'s zod enum. It used to be restated by hand in
 * three places; `single_image_seed_adapted` was added here and never reached the agent contract, so
 * every single-seed workspace generated a complete carousel and then had the whole result rejected
 * at `finalize` (ENG-420). Nothing failed at build or test time, because a hand-copied list cannot.
 */
export const CAROUSEL_STYLE_CONTRACT_REASON_VALUES = [
  'selected_style_slide_count_enforced',
  'selected_style_count_defaulted',
  'selected_style_count_matches',
  'selected_style_count_override_confirmed',
  'brand_adapted_acknowledgement_missing',
  'partial_style_reference_adapted',
  'single_image_seed_adapted',
  'no_selected_style_count',
] as const

export type CarouselStyleContractReason = typeof CAROUSEL_STYLE_CONTRACT_REASON_VALUES[number]

export interface CarouselStyleContract {
  slideCount: number
  requestedSlideCount: number
  requestedSlideCountSource: 'operator_request' | 'format_preset' | 'system_default'
  source: 'selected_style' | 'request_or_preset'
  selectedReferenceCount: number
  referenceSlideCount: number
  referenceComplete: boolean | null
  fidelityMode: CarouselFidelityMode
  countMismatch: boolean
  exactPositionMapping: boolean
  reasonCode: CarouselStyleContractReason
  warning: string | null
}

const CAROUSEL_STYLE_CONTRACT_REASONS = new Set<CarouselStyleContractReason>(
  CAROUSEL_STYLE_CONTRACT_REASON_VALUES,
)

/** Read persisted JSON without letting malformed client-writable metadata reach agent/UI output. */
export function readCarouselStyleContract(value: unknown): CarouselStyleContract | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const slideCount = Number(record.slideCount)
  const requestedSlideCount = Number(record.requestedSlideCount)
  const selectedReferenceCount = Number(record.selectedReferenceCount)
  const referenceSlideCount = Number(record.referenceSlideCount)
  const source = record.source
  const fidelityMode = record.fidelityMode
  const reasonCode = record.reasonCode
  const warning = record.warning
  const requestedSlideCountSource = record.requestedSlideCountSource
  if (
    !Number.isInteger(slideCount) || slideCount < 1 || slideCount > 20
    || !Number.isInteger(requestedSlideCount) || requestedSlideCount < 1 || requestedSlideCount > 20
    || !['operator_request', 'format_preset', 'system_default'].includes(
      String(requestedSlideCountSource),
    )
    || !Number.isInteger(selectedReferenceCount) || selectedReferenceCount < 0 || selectedReferenceCount > 20
    || !Number.isInteger(referenceSlideCount) || referenceSlideCount < 0 || referenceSlideCount > 100
    || (source !== 'selected_style' && source !== 'request_or_preset')
    || (fidelityMode !== 'exact_reference' && fidelityMode !== 'brand_adapted')
    || typeof reasonCode !== 'string'
    || !CAROUSEL_STYLE_CONTRACT_REASONS.has(reasonCode as CarouselStyleContractReason)
    || typeof record.countMismatch !== 'boolean'
    || typeof record.exactPositionMapping !== 'boolean'
    || (record.referenceComplete !== null && typeof record.referenceComplete !== 'boolean')
    || (warning !== null && typeof warning !== 'string')
  ) return null

  return {
    slideCount,
    requestedSlideCount,
    requestedSlideCountSource: requestedSlideCountSource as CarouselStyleContract['requestedSlideCountSource'],
    selectedReferenceCount,
    referenceSlideCount,
    referenceComplete: record.referenceComplete,
    source,
    fidelityMode,
    countMismatch: record.countMismatch,
    exactPositionMapping: record.exactPositionMapping,
    reasonCode: reasonCode as CarouselStyleContractReason,
    warning: typeof warning === 'string' ? warning.slice(0, 1_000) : null,
  }
}

/**
 * Operator-facing title for the slide-count notice. QA-022 (2026-08-13): with ZERO selected
 * references the old UI still titled the badge "Exact reference slide count" — the fidelity-mode
 * name — over a preset default of 7 that had silently replaced the operator's request. The title
 * must never claim a reference that does not exist.
 */
export function carouselStyleContractTitle(contract: CarouselStyleContract): string {
  if (contract.source !== 'selected_style') {
    return contract.requestedSlideCountSource === 'operator_request'
      ? 'Requested slide count'
      : 'Default slide count'
  }
  if (contract.referenceComplete === false) return 'Partial reference style'
  if (contract.fidelityMode === 'brand_adapted') return 'Brand-adapted slide count'
  return 'Exact reference slide count'
}

export function readCarouselStyleContractFromCopy(copy: unknown): CarouselStyleContract | null {
  if (!copy || typeof copy !== 'object' || Array.isArray(copy)) return null
  return readCarouselStyleContract((copy as Record<string, unknown>).style_contract)
}

export function resolveCarouselStyleContract(input: {
  selectedReferenceAssetIds?: unknown
  selectedReferenceSlideCount?: unknown
  selectedReferenceComplete?: unknown
  selectedReferenceKind?: unknown
  requestedSlideCount: number
  requestedSlideCountSource?: CarouselStyleContract['requestedSlideCountSource']
  fidelityMode?: CarouselFidelityMode
  mismatchAcknowledged?: boolean
}): CarouselStyleContract {
  const requestedSlideCount = clampSlideCount(input.requestedSlideCount)
  const requestedSlideCountSource = input.requestedSlideCountSource ?? 'operator_request'
  const requestedFidelityMode = input.fidelityMode ?? 'exact_reference'
  const selectedIds = Array.isArray(input.selectedReferenceAssetIds)
    ? Array.from(new Set(
        input.selectedReferenceAssetIds.filter(
          (id): id is string => typeof id === 'string' && id.length > 0,
        ),
      ))
    : []
  const selectedReferenceCount = selectedIds.length
  const rawReferenceSlideCount = Number(input.selectedReferenceSlideCount)
  const referenceSlideCount = Number.isInteger(rawReferenceSlideCount)
    && rawReferenceSlideCount >= selectedReferenceCount
    && rawReferenceSlideCount <= 100
    ? rawReferenceSlideCount
    : selectedReferenceCount
  const referenceComplete = typeof input.selectedReferenceComplete === 'boolean'
    ? input.selectedReferenceComplete
    : null
  const explicitReferenceKind = input.selectedReferenceKind === 'single_image_seed'
    || input.selectedReferenceKind === 'complete_carousel'
    || input.selectedReferenceKind === 'partial_carousel'
    ? input.selectedReferenceKind
    : null
  const referenceKind = explicitReferenceKind
    ?? (selectedReferenceCount === 1 && referenceSlideCount === 1
      ? 'single_image_seed'
      : null)

  if (selectedReferenceCount > 0) {
    const resolvedReferenceSlideCount = clampSlideCount(referenceSlideCount)
    const countMismatch = resolvedReferenceSlideCount !== requestedSlideCount

    if (referenceKind === 'single_image_seed' && countMismatch) {
      return {
        slideCount: requestedSlideCount,
        requestedSlideCount,
        requestedSlideCountSource,
        source: 'selected_style',
        selectedReferenceCount,
        referenceSlideCount,
        referenceComplete,
        fidelityMode: 'brand_adapted',
        countMismatch: true,
        exactPositionMapping: false,
        reasonCode: 'single_image_seed_adapted',
        warning:
          `One selected image is being used as a design seed for ${requestedSlideCount} slides. `
          + `One matching slide can follow its layout; the remaining ${requestedSlideCount - 1} slide(s) use derived cover, content, or closing layouts.`,
      }
    }

    if (referenceComplete === false) {
      return {
        slideCount: resolvedReferenceSlideCount,
        requestedSlideCount,
        requestedSlideCountSource,
        source: 'selected_style',
        selectedReferenceCount,
        referenceSlideCount,
        referenceComplete: false,
        fidelityMode: 'brand_adapted',
        countMismatch: requestedSlideCountSource === 'operator_request' && countMismatch,
        exactPositionMapping: false,
        reasonCode: 'partial_style_reference_adapted',
        warning:
          `Only ${selectedReferenceCount} of ${referenceSlideCount} reference slide(s) are available. `
          + `Generated ${resolvedReferenceSlideCount} slide(s) using the available brand design evidence, but exact position-by-position fidelity is not possible until the missing references are ingested.`,
      }
    }
    if (requestedSlideCountSource !== 'operator_request') {
      return {
        slideCount: resolvedReferenceSlideCount,
        requestedSlideCount,
        requestedSlideCountSource,
        source: 'selected_style',
        selectedReferenceCount,
        referenceSlideCount,
        referenceComplete,
        fidelityMode: 'exact_reference',
        countMismatch: false,
        exactPositionMapping: true,
        reasonCode: 'selected_style_count_defaulted',
        warning: null,
      }
    }
    const canApplyAdaptedOverride =
      requestedFidelityMode === 'brand_adapted'
      && input.mismatchAcknowledged === true
      && countMismatch

    if (canApplyAdaptedOverride) {
      return {
        slideCount: requestedSlideCount,
        requestedSlideCount,
        requestedSlideCountSource,
        source: 'selected_style',
        selectedReferenceCount,
        referenceSlideCount,
        referenceComplete,
        fidelityMode: 'brand_adapted',
        countMismatch: true,
        exactPositionMapping: false,
        reasonCode: 'selected_style_count_override_confirmed',
        warning:
          `Selected style has ${referenceSlideCount} reference slide(s), but ${requestedSlideCount} were requested. `
          + `The ${requestedSlideCount}-slide output adapts the brand design language; slides without a matching reference are extrapolated and are not exact structural matches.`,
      }
    }

    if (requestedFidelityMode === 'brand_adapted' && countMismatch) {
      return {
        slideCount: resolvedReferenceSlideCount,
        requestedSlideCount,
        requestedSlideCountSource,
        source: 'selected_style',
        selectedReferenceCount,
        referenceSlideCount,
        referenceComplete,
        fidelityMode: 'exact_reference',
        countMismatch: true,
        exactPositionMapping: true,
        reasonCode: 'brand_adapted_acknowledgement_missing',
        warning:
          `The requested ${requestedSlideCount}-slide brand-adapted override was not acknowledged. `
          + `Generated ${resolvedReferenceSlideCount} slide(s) to match the selected style exactly.`,
      }
    }

    return {
      slideCount: resolvedReferenceSlideCount,
      requestedSlideCount,
      requestedSlideCountSource,
      source: 'selected_style',
      selectedReferenceCount,
      referenceSlideCount,
      referenceComplete,
      fidelityMode: 'exact_reference',
      countMismatch,
      exactPositionMapping: true,
      reasonCode: countMismatch
        ? 'selected_style_slide_count_enforced'
        : 'selected_style_count_matches',
      warning: countMismatch
        ? `Selected style has ${referenceSlideCount} reference slide(s). Generated ${resolvedReferenceSlideCount} instead of the requested ${requestedSlideCount} to preserve exact position-by-position structure.`
        : null,
    }
  }

  return {
    slideCount: requestedSlideCount,
    requestedSlideCount,
    requestedSlideCountSource,
    source: 'request_or_preset',
    selectedReferenceCount: 0,
    referenceSlideCount: 0,
    referenceComplete: null,
    fidelityMode: requestedFidelityMode,
    countMismatch: false,
    exactPositionMapping: false,
    reasonCode: 'no_selected_style_count',
    warning: null,
  }
}
