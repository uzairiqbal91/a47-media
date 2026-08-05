import { clampSlideCount } from '@/lib/content/format-intent'
import type { CarouselFidelityMode } from '@/lib/content/format-intent'

export type CarouselStyleContractReason =
  | 'selected_style_slide_count_enforced'
  | 'selected_style_count_defaulted'
  | 'selected_style_count_matches'
  | 'selected_style_count_override_confirmed'
  | 'brand_adapted_acknowledgement_missing'
  | 'partial_style_reference_adapted'
  | 'no_selected_style_count'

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

const CAROUSEL_STYLE_CONTRACT_REASONS = new Set<CarouselStyleContractReason>([
  'selected_style_slide_count_enforced',
  'selected_style_count_defaulted',
  'selected_style_count_matches',
  'selected_style_count_override_confirmed',
  'brand_adapted_acknowledgement_missing',
  'partial_style_reference_adapted',
  'no_selected_style_count',
])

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

export function readCarouselStyleContractFromCopy(copy: unknown): CarouselStyleContract | null {
  if (!copy || typeof copy !== 'object' || Array.isArray(copy)) return null
  return readCarouselStyleContract((copy as Record<string, unknown>).style_contract)
}

export function resolveCarouselStyleContract(input: {
  selectedReferenceAssetIds?: unknown
  selectedReferenceSlideCount?: unknown
  selectedReferenceComplete?: unknown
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

  if (selectedReferenceCount > 0) {
    const resolvedReferenceSlideCount = clampSlideCount(referenceSlideCount)
    const countMismatch = resolvedReferenceSlideCount !== requestedSlideCount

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
