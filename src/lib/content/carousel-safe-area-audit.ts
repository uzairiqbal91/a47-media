/**
 * Verification half of the ENG-416 safe-area contract: does what a renderer or exporter actually
 * placed obey the geometry `carousel-safe-areas` resolved?
 *
 * Kept separate from the resolver on purpose. The resolver answers "where may text go"; this
 * answers "where did it go, and is that allowed" — and only the second half is allowed to fail a
 * render. The safe area and visible clipping are the hard rules; a protected-region overlap is a
 * review note, because the selected style reference is what decides where a logo or pill sits.
 */
import {
  CAROUSEL_PROTECTED_OVERLAP_TOLERANCE,
  CAROUSEL_SAFE_AREA_CONTRACT_VERSION,
  carouselBoxInside,
  carouselBoxesOverlap,
  type CarouselCopyBudget,
  type CarouselProtectedRegion,
  type CarouselResolvedTextSlot,
  type CarouselSafeAreaContract,
  type CarouselSlotAdjustment,
  type CarouselTextSlotName,
} from '@/lib/content/carousel-safe-areas'
import type { CarouselNormalizedBox } from '@/lib/content/carousel-style-profile'

export type CarouselSafeAreaViolationCode =
  | 'text_outside_safe_area'
  | 'text_overlaps_protected_region'
  | 'text_clipped'
  | 'text_overlaps_text'
  | 'font_fallback_overflow'
  | 'copy_over_budget'

export interface CarouselTextPlacement {
  slot: CarouselTextSlotName
  /** The region the text actually occupies after layout — not the slot it was asked to use. */
  box: CarouselNormalizedBox
  lines?: number
  fontSizePx?: number
  truncated?: boolean
  fontFallback?: boolean
  /** Measured width of the widest painted line. Catches an export-time face substitution. */
  measuredWidthPx?: number
  wordCount?: number
}

export interface CarouselSafeAreaViolation {
  slot: CarouselTextSlotName
  code: CarouselSafeAreaViolationCode
  detail: string
  required: boolean
}

export interface CarouselSafeAreaAudit {
  version: typeof CAROUSEL_SAFE_AREA_CONTRACT_VERSION
  status: 'pass' | 'needs_review' | 'fail'
  margins: CarouselSafeAreaContract['margins']
  safeArea: CarouselNormalizedBox
  protectedRegions: CarouselProtectedRegion[]
  slots: Array<{
    name: CarouselTextSlotName
    presence: CarouselResolvedTextSlot['presence']
    box: CarouselNormalizedBox
    requestedBox: CarouselNormalizedBox
    budget: CarouselCopyBudget
    adjustments: CarouselSlotAdjustment[]
    lines: number | null
    fontSizePx: number | null
    truncated: boolean
  }>
  violations: CarouselSafeAreaViolation[]
}

/** Validate what a renderer or exporter actually placed against the resolved contract. */
export function evaluateCarouselSafeAreaFit(params: {
  contract: CarouselSafeAreaContract
  placements: CarouselTextPlacement[]
}): CarouselSafeAreaAudit {
  const { contract } = params
  const violations: CarouselSafeAreaViolation[] = []
  const placed = params.placements.filter((placement) => contract.slots[placement.slot])

  const add = (
    slot: CarouselTextSlotName,
    code: CarouselSafeAreaViolationCode,
    detail: string,
  ): void => {
    violations.push({ slot, code, detail, required: contract.slots[slot].presence === 'required' })
  }

  for (const placement of placed) {
    const slot = contract.slots[placement.slot]
    if (!carouselBoxInside(placement.box, contract.safeArea)) {
      add(placement.slot, 'text_outside_safe_area', 'Placed text crosses the resolved safe area.')
    }
    for (const region of contract.protectedRegions) {
      if (carouselBoxesOverlap(placement.box, region.box, CAROUSEL_PROTECTED_OVERLAP_TOLERANCE)) {
        add(placement.slot, 'text_overlaps_protected_region', `Placed text covers the protected ${region.kind}.`)
      }
    }
    if (placement.truncated) {
      add(placement.slot, 'text_clipped', 'Placed text was clipped to fit its box.')
    }
    if (
      placement.measuredWidthPx != null &&
      placement.measuredWidthPx > slot.box.width * contract.canvas.width + 1
    ) {
      add(
        placement.slot,
        'font_fallback_overflow',
        placement.fontFallback
          ? 'Substituted font typeset wider than the resolved slot.'
          : 'Typeset line is wider than the resolved slot.',
      )
    }
    if (placement.wordCount != null && slot.budget.maxWords > 0 && placement.wordCount > slot.budget.maxWords) {
      add(placement.slot, 'copy_over_budget', `Copy uses ${placement.wordCount} words against a ${slot.budget.maxWords}-word slot budget.`)
    }
  }

  for (let index = 0; index < placed.length; index += 1) {
    for (let other = index + 1; other < placed.length; other += 1) {
      const left = placed[index]
      const rightPlacement = placed[other]
      const aliased = contract.slots[left.slot].aliasOf === rightPlacement.slot ||
        contract.slots[rightPlacement.slot].aliasOf === left.slot
      if (aliased) continue
      if (carouselBoxesOverlap(left.box, rightPlacement.box, 0.0005)) {
        add(left.slot, 'text_overlaps_text', `Placed text overlaps the ${rightPlacement.slot} region.`)
      }
    }
  }

  // Only the safe area and visible clipping fail a render. A logo overlap is a review note: the
  // reference owns that placement, and a false hard failure there blocks a legitimate layout.
  const hardCodes = new Set<CarouselSafeAreaViolationCode>([
    'text_outside_safe_area',
    'text_clipped',
  ])
  const status: CarouselSafeAreaAudit['status'] = violations.length === 0
    ? 'pass'
    : violations.some((violation) => violation.required && hardCodes.has(violation.code))
      ? 'fail'
      : 'needs_review'

  return {
    version: CAROUSEL_SAFE_AREA_CONTRACT_VERSION,
    status,
    margins: contract.margins,
    safeArea: contract.safeArea,
    protectedRegions: contract.protectedRegions,
    slots: (Object.keys(contract.slots) as CarouselTextSlotName[]).map((name) => {
      const slot = contract.slots[name]
      const placement = placed.find((candidate) => candidate.slot === name)
      return {
        name,
        presence: slot.presence,
        box: slot.box,
        requestedBox: slot.requestedBox,
        budget: slot.budget,
        adjustments: slot.adjustments,
        lines: placement?.lines ?? null,
        fontSizePx: placement?.fontSizePx ?? null,
        truncated: placement?.truncated ?? false,
      }
    }),
    violations,
  }
}

/** Stable QA reason codes for the carousel audit harness. */
export function carouselSafeAreaReasonCodes(audit: CarouselSafeAreaAudit): string[] {
  const codes = new Set<string>()
  for (const violation of audit.violations) {
    codes.add(violation.code)
    if (violation.required && violation.code === 'text_outside_safe_area') {
      codes.add('required_copy_outside_safe_area')
    }
  }
  return [...codes]
}
