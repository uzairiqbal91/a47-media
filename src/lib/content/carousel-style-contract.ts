import {
  isCarouselStyleContractReason,
  type CarouselStyleContractReason,
} from '@/lib/content/carousel-style-contract-reasons'
import { clampSlideCount, INTENT_BOUNDS, MAX_REQUESTED_CAROUSEL_SLIDES } from '@/lib/content/format-intent'
import type { CarouselFidelityMode } from '@/lib/content/format-intent'

export {
  CAROUSEL_STYLE_CONTRACT_REASONS,
  isCarouselStyleContractReason,
  type CarouselStyleContractReason,
} from '@/lib/content/carousel-style-contract-reasons'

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
    || !isCarouselStyleContractReason(reasonCode)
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

export interface CarouselStyleContractInput {
  selectedReferenceAssetIds?: unknown
  selectedReferenceSlideCount?: unknown
  selectedReferenceComplete?: unknown
  selectedReferenceKind?: unknown
  requestedSlideCount: number
  requestedSlideCountSource?: CarouselStyleContract['requestedSlideCountSource']
  fidelityMode?: CarouselFidelityMode
  mismatchAcknowledged?: boolean
  /**
   * ENG-974 — the deck is built from the operator's OWN copy. Their count (`operator_request`) then
   * decides the slide count up to the render band, past the preset ceiling, and a selected style
   * only decides the look: it never overrules that count.
   */
  ownCopy?: boolean
}

/**
 * ENG-427 — bound the REQUESTED count to what a `format_specs` preset can actually serve.
 *
 * Applied HERE rather than at the two agent intake seams because this is the one place every
 * downstream consumer reads its count from: `automation/pipeline.ts` uses `styleContract.slideCount`
 * for the copy prompt, for the "EXACTLY N slide(s)" rule, AND for the `parsed.slides.length !==
 * slideCount` assertion that THROWS. Demanding a count no preset can fill is therefore not a
 * cosmetic mismatch — it is a hard step failure that the workflow engine retries at the 300s
 * ceiling until the turn's 30-minute budget is gone.
 *
 * Applied ABOVE the branches, not inside them, and that is load-bearing: `single_image_seed_adapted`
 * and `selected_style_count_override_confirmed` both return `requestedSlideCount` AS the resolved
 * `slideCount`, so a per-branch clamp would leave two live paths still able to demand 13.
 *
 * Reference-derived counts are deliberately untouched — they come from `selectedReferenceSlideCount`
 * and are bounded by the render band, because a 12-slide reference has real per-slide evidence.
 */
export function resolveCarouselStyleContract(
  input: CarouselStyleContractInput,
): CarouselStyleContract {
  const ownCopy = ownCopyCount(input)
  const renderableSlideCount = clampSlideCount(input.requestedSlideCount)
  const ceiling = ownCopy ? INTENT_BOUNDS.maxSlides : MAX_REQUESTED_CAROUSEL_SLIDES
  const supportedSlideCount = Math.min(renderableSlideCount, ceiling)
  // ENG-974 — own copy is held only by the render band, so the count its copy laid out is the one named.
  const askedSlideCount = ownCopy && Number.isFinite(input.requestedSlideCount)
    ? Math.max(renderableSlideCount, Math.round(input.requestedSlideCount))
    : renderableSlideCount
  const contract = resolveAgainstSelectedStyle(input, supportedSlideCount)
  if (supportedSlideCount === askedSlideCount) return contract

  /**
   * Never clamp silently. QA-022 was this same shape — a preset default of 7 quietly replacing the
   * operator's stated count — and the fix was to make the number they actually get visible. The
   * agent is instructed to relay `carouselStyleContract.warning` verbatim, so this sentence is how
   * "you asked for 13, you are getting 10" reaches a human.
   *
   * The reason code is only overridden when nothing else claims it. With a selected style the
   * existing code (a partial reference, an unacknowledged override) explains more about the count
   * the operator got than the ceiling does, so it keeps its code and the notice leads its warning.
   */
  const notice =
    `A ${askedSlideCount}-slide carousel was requested, but ${ceiling} `
    + `slides is the most ${ownCopy ? 'a carousel can render' : 'any available carousel format supports'}. Generated `
    + `${supportedSlideCount} slide(s) instead.`
  return {
    ...contract,
    reasonCode: contract.source === 'request_or_preset'
      ? 'requested_count_exceeded_supported_max'
      : contract.reasonCode,
    // Bounded to the 1,000 chars both output layers declare. The strict layer REJECTS an over-long
    // warning rather than truncating it, and a rejected contract is one the agent never sees at
    // all — the same all-or-nothing failure the reasonCode enum has. The notice leads, so a future
    // longer branch warning loses its tail instead of costing the operator the count notice.
    warning: (contract.warning ? `${notice} ${contract.warning}` : notice).slice(0, 1_000),
  }
}

/** ENG-974 — an own-copy deck whose count the operator gave (their copy's slides, or their number). */
function ownCopyCount(input: CarouselStyleContractInput): boolean {
  return input.ownCopy === true && (input.requestedSlideCountSource ?? 'operator_request') === 'operator_request'
}

function resolveAgainstSelectedStyle(
  input: CarouselStyleContractInput,
  requestedSlideCount: number,
): CarouselStyleContract {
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
    || input.selectedReferenceKind === 'multi_seed_set'
    || input.selectedReferenceKind === 'reference_set'
    || input.selectedReferenceKind === 'complete_carousel'
    || input.selectedReferenceKind === 'partial_carousel'
    ? input.selectedReferenceKind
    : null
  const referenceKind = explicitReferenceKind
    ?? (selectedReferenceCount === 1 && referenceSlideCount === 1
      ? 'single_image_seed'
      : null)
  /**
   * ENG-609 — a SEED is not a deck, so it never decides how many slides the client gets.
   *
   * `single_image_seed` is one image the operator chose to derive a carousel from. `multi_seed_set`
   * is up to three images assigned to the cover / content / closing ROLES, and its declared
   * `style_reference_slide_count` is always 3 because that is the number of roles
   * (`brand-kit/assets/route.ts`), not a count of anything a client posts; its `complete` flag only
   * says whether every role has an image. Neither carries a position-for-position structure, so
   * neither has a count to preserve — the requested count wins, whatever the seed's flags say.
   *
   * Before this, `multi_seed_set` was unknown here (read as null), so a one-image seed set with
   * `complete: false` fell through to the PARTIAL-DECK branch below, which returns the reference's
   * count. Measured on prod 2026-09-11: nine pieces across Myco Sports, Aurum Story and Daman
   * Markets (prod) shipped exactly 3 slides whatever was asked — 2→3, 5→3, 8→3.
   */
  //
  // ENG-785 — a `reference_set` is the same shape with many middle slides: its stored slide count
  // is how many slides are switched on in the set, not a deck length, so it is a seed too and the
  // requested count wins. Even when the counts happen to match, a set without a Cover or an
  // Ending has no position-for-position structure to preserve, so it always takes the role path.
  const referenceIsSeed = referenceKind === 'single_image_seed'
    || referenceKind === 'multi_seed_set'
    || referenceKind === 'reference_set'

  if (selectedReferenceCount > 0) {
    const resolvedReferenceSlideCount = clampSlideCount(referenceSlideCount)
    const countMismatch = resolvedReferenceSlideCount !== requestedSlideCount

    if (referenceIsSeed && (countMismatch || referenceKind === 'reference_set')) {
      return {
        slideCount: requestedSlideCount,
        requestedSlideCount,
        requestedSlideCountSource,
        source: 'selected_style',
        selectedReferenceCount,
        referenceSlideCount,
        referenceComplete,
        fidelityMode: 'brand_adapted',
        countMismatch,
        exactPositionMapping: false,
        reasonCode: 'single_image_seed_adapted',
        warning: referenceKind === 'reference_set'
          ? `The selected reference set (${selectedReferenceCount} slide${selectedReferenceCount === 1 ? '' : 's'}) is being used as design seeds for ${requestedSlideCount} slides. `
            + 'The cover and ending follow their reference slides where the set has them; the middle slides rotate through the set\'s content slides in order; a role the set lacks uses a brand-safe fallback layout.'
          : referenceKind === 'multi_seed_set'
          ? `${selectedReferenceCount} selected style image(s) are being used as design seeds for ${requestedSlideCount} slides. `
            + 'Slides whose role (cover, content, closing) has a seed follow its layout; the remaining slides use derived layouts in the same design language.'
          : `One selected image is being used as a design seed for ${requestedSlideCount} slides. `
            + `One matching slide can follow its layout; the remaining ${requestedSlideCount - 1} slide(s) use derived cover, content, or closing layouts.`,
      }
    }

    // A seed set with a role still unfilled is not a partial DECK: the branch below exists for an
    // imported carousel whose stored slides stop short of its declared length, and would hand a seed
    // set that declared length as its slide count. `referenceIsSeed` keeps the two apart.
    if (referenceComplete === false && !referenceIsSeed) {
      // ENG-890 (RC7) — the operator's count wins over a PARTIAL deck too. THR asked for single cards
      // (2 slides) against a 3-of-8 reference and got 8-slide decks whose first three slides had no
      // text at all (prod n=11, n=15, 28 Sept 2026). A partial deck has no position-for-position
      // structure to preserve — that is what this branch already says — so, like a seed, the
      // requested count is generated from its design language.
      if (requestedSlideCountSource === 'operator_request' && countMismatch) {
        return {
          slideCount: requestedSlideCount,
          requestedSlideCount,
          requestedSlideCountSource,
          source: 'selected_style',
          selectedReferenceCount,
          referenceSlideCount,
          referenceComplete: false,
          fidelityMode: 'brand_adapted',
          countMismatch: true,
          exactPositionMapping: false,
          reasonCode: 'partial_style_reference_adapted',
          warning:
            `Only ${selectedReferenceCount} of ${referenceSlideCount} reference slide(s) are available. `
            + `Generated the requested ${requestedSlideCount} slide(s) from the available brand design evidence; exact position-by-position fidelity is not possible until the missing references are ingested.`,
        }
      }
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
    // ENG-1081 (Andre, 6 Oct: "story wins, style stretches") — a style with FEWER slides than the
    // carousel was given no longer cuts it. On production a 4-slide style cut the Dubai–Abu Dhabi
    // guide from 7 slides to 4, and car and taxi were left out. The extra slides reuse the style's
    // design language, exactly as an acknowledged operator override does; a style with MORE slides
    // still sets the count, as before.
    if (requestedSlideCountSource !== 'operator_request' && requestedSlideCount > resolvedReferenceSlideCount) {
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
        reasonCode: 'selected_style_stretched_to_story',
        warning:
          `The selected style has ${resolvedReferenceSlideCount} slide(s); this carousel needs ${requestedSlideCount}. `
          + 'The extra slides reuse the style\'s design language, so they are not exact structural matches.',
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

    // ENG-974 — never for own copy: an unacknowledged override is not a reason to cut their slides.
    if (requestedFidelityMode === 'brand_adapted' && countMismatch && !ownCopyCount(input)) {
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

    // THE OPERATOR'S COUNT WINS (Andre, 2026-08-30). It used to lose: this branch shipped the
    // reference's count and merely explained itself in `warning`, so "5 slides" against a saved
    // 9-slide reference produced NINE. The documented escape needed the model to ask first and then
    // set two flags; it did not ask, and an operator should not have to negotiate with a default
    // they never set.
    //
    // The structural cost is real and still recorded rather than hidden: with fewer slides than
    // reference positions there is no position-for-position match, so `exactPositionMapping` is
    // false and the extra slides are extrapolated from the same design language. That is a worse
    // STRUCTURAL match and a better answer to what was actually asked for.
    // Compare like with like. `requestedSlideCount` here is already clamped to the FORMAT ceiling,
    // so a deck deeper than that ceiling (12 references, 10-slide max) would otherwise read as the
    // operator wanting fewer and lose its deliberate deeper-deck render. The operator only wants
    // something different when their own clamped ask differs from the reference's own count.
    const operatorWantsDifferentCount =
      clampSlideCount(input.requestedSlideCount) !== resolvedReferenceSlideCount
    if (countMismatch && operatorWantsDifferentCount) {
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
          `Selected style has ${referenceSlideCount} reference slide(s); the requested ${requestedSlideCount} were generated. `
          + 'Slides without a matching reference position are extrapolated from the same design language.',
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
      countMismatch: false,
      exactPositionMapping: true,
      reasonCode: 'selected_style_count_matches',
      warning: null,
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
