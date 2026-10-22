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
  type InstagramCarouselSafeZone,
  type InstagramSafeZoneEnforcement,
} from '@/lib/content/carousel-safe-areas'
import type { CarouselNormalizedBox } from '@/lib/content/carousel-style-profile'

export type CarouselSafeAreaViolationCode =
  | 'text_outside_safe_area'
  | 'text_overlaps_protected_region'
  | 'text_clipped'
  | 'text_overlaps_text'
  | 'font_fallback_overflow'
  | 'copy_over_budget'
  | 'text_outside_instagram_safe_zone'
  | 'text_in_slide_counter'

export type InstagramSafeZoneSubject = CarouselTextSlotName | 'logo'

export interface InstagramSafeZoneBreach {
  subject: InstagramSafeZoneSubject
  where: 'margin' | 'slide_counter'
}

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
  /**
   * ENG-1539. Always recorded. Advisory breaches do not change `status` and do not become reason
   * codes — an existing set must not be held for a zone it was not built against. Hard breaches fail.
   */
  instagram: {
    version: InstagramCarouselSafeZone['version']
    enforcement: InstagramSafeZoneEnforcement
    videoSlide: boolean
    breaches: InstagramSafeZoneBreach[]
  }
}

/** Text or a logo that leaves the Instagram zone. Pure. The audit and the tests share this. */
export function instagramSafeZoneBreaches(params: {
  zone: InstagramCarouselSafeZone
  boxes: ReadonlyArray<{ subject: InstagramSafeZoneSubject; box: CarouselNormalizedBox }>
}): InstagramSafeZoneBreach[] {
  const breaches: InstagramSafeZoneBreach[] = []
  for (const item of params.boxes) {
    if (item.box.width <= 0 || item.box.height <= 0) continue
    if (!carouselBoxInside(item.box, params.zone.safeArea)) {
      breaches.push({ subject: item.subject, where: 'margin' })
    }
    if (carouselBoxesOverlap(item.box, params.zone.counter)) {
      breaches.push({ subject: item.subject, where: 'slide_counter' })
    }
  }
  return breaches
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

  const instagramBreaches = instagramSafeZoneBreaches({
    zone: contract.instagram,
    boxes: [
      ...placed.map((placement) => ({ subject: placement.slot, box: placement.box })),
      ...contract.protectedRegions
        .filter((region) => region.kind === 'logo')
        .map((region) => ({ subject: 'logo' as const, box: region.box })),
    ],
  })
  // Generated sets: a breach fails the slide. Existing sets: the breach is recorded and status is unchanged.
  if (contract.instagram.enforcement === 'hard') {
    for (const breach of instagramBreaches) {
      if (breach.subject === 'logo') continue
      const code: CarouselSafeAreaViolationCode = breach.where === 'slide_counter'
        ? 'text_in_slide_counter'
        : 'text_outside_instagram_safe_zone'
      violations.push({
        slot: breach.subject,
        code,
        detail: breach.where === 'slide_counter'
          ? 'Placed text covers the Instagram slide counter.'
          : 'Placed text crosses the Instagram carousel safe zone.',
        required: true,
      })
    }
  }

  // Only the safe area, visible clipping, and (for a generated set) the Instagram zone fail a
  // render. A logo overlap with a reference's own mark is a review note: the reference owns that
  // placement, and a false hard failure there blocks a legitimate layout. A generated set's logo
  // that leaves the Instagram zone is not that case.
  const hardCodes = new Set<CarouselSafeAreaViolationCode>([
    'text_outside_safe_area',
    'text_clipped',
    'text_outside_instagram_safe_zone',
    'text_in_slide_counter',
  ])
  const logoOutsideInstagram = contract.instagram.enforcement === 'hard'
    && instagramBreaches.some((breach) => breach.subject === 'logo')
  const status: CarouselSafeAreaAudit['status'] = violations.length === 0 && !logoOutsideInstagram
    ? 'pass'
    : logoOutsideInstagram || violations.some((violation) => violation.required && hardCodes.has(violation.code))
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
    instagram: {
      version: contract.instagram.version,
      enforcement: contract.instagram.enforcement,
      videoSlide: contract.instagram.videoSlide,
      breaches: instagramBreaches,
    },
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
  if (audit.instagram.enforcement === 'hard') {
    for (const breach of audit.instagram.breaches) {
      if (breach.subject === 'logo') codes.add('logo_outside_instagram_safe_zone')
    }
  }
  return [...codes]
}
