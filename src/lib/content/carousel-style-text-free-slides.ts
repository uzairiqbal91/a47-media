/**
 * ENG-706 — which reference slides of a selected CAROUSEL style carry NO text, so the operator can
 * be told on the Look screen that the matching output slides will be picture-only.
 *
 * The style scan maps each output slide to the reference slide in the same position (complete or
 * partial carousel kinds only — a single seed or a seed set maps by slide CLASS, and that is a
 * different sentence, not this one). A reference slide that is a photo with no words resolves to
 * headline AND body slots `presence: 'forbidden'`; the writer then stores `""` for that slot and
 * the piece silently loses one of its points (proven on prod 2026-09-16: Saqib, Lovin Dubai
 * 5-slide post, slide 2). Andre's decision (2026-09-17): warn, do not change the output.
 *
 * The rule mirrors what the renderer resolves (`resolveCarouselSlideTextSlots`): the entry's own
 * analysed `layout` slot wins when it is present, else the archetype's slot — and the compiler
 * emits NO layout slot for a slide in which it found no text, so the real prod shape is "layout
 * present, slotless, archetype forbidden/forbidden". A slide is picture-only only when BOTH slots
 * resolve to forbidden: a body-only card has `headline: forbidden, body: required` and the writer
 * merges the headline into the body, losing nothing. A closing slide is left out, as the ticket
 * decided ("on a non-closing slide"): a text-free end card is a design, not a lost point. Only a
 * READY profile (every entry carries a layout) is read.
 *
 * Structural input, not the zod-inferred profile type: this runs in the browser off the
 * `visual_identity` JSON the assets endpoint returns, and must not pull the schema module in.
 */

type Presence = 'required' | 'optional' | 'forbidden'

export interface TextFreeSlideProfileLike {
  referenceKind?: 'none' | 'single_image_seed' | 'multi_seed_set' | 'reference_set' | 'complete_carousel' | 'partial_carousel'
  /** The exact selection the profile describes. */
  referenceAssetIds?: ReadonlyArray<string>
  /** ENG-2238 — the picture at each position (the selected ones that loaded); absent, the selection's order. */
  referencePositionAssetIds?: ReadonlyArray<string>
  referenceSequence?: ReadonlyArray<{
    position: number
    archetypeId: string
    slideClass?: 'cover' | 'content' | 'closing'
    layout?: {
      headlineSlot?: { presence?: Presence }
      bodySlot?: { presence?: Presence }
    } | null
  }>
  slideArchetypes?: ReadonlyArray<{
    id: string
    role?: string
    slots?: { headline?: { presence?: Presence }; body?: { presence?: Presence } }
  }>
}

const CAROUSEL_KINDS = new Set(['complete_carousel', 'partial_carousel'])

/**
 * Reference slide positions (1-based, as the profile numbers the SELECTED slides — which is also
 * the OUTPUT slide that inherits the slot) whose resolved headline and body slots are both
 * forbidden, closing slides excluded, ascending. Empty for a seed kind, an unready profile, or no
 * profile.
 */
export function textFreeReferenceSlidePositions(profile: TextFreeSlideProfileLike | null | undefined): number[] {
  if (!profile?.referenceSequence?.length) return []
  if (!profile.referenceKind || !CAROUSEL_KINDS.has(profile.referenceKind)) return []
  if (!profile.referenceSequence.every((entry) => entry.layout != null)) return []
  const byId = new Map((profile.slideArchetypes ?? []).map((archetype) => [archetype.id, archetype]))
  const positions: number[] = []
  for (const entry of profile.referenceSequence) {
    const archetype = byId.get(entry.archetypeId)
    if (entry.slideClass === 'closing' || archetype?.role === 'close_cta') continue
    // The renderer honours an entry's analysed layout even when its archetype id is unknown.
    const headline = entry.layout?.headlineSlot?.presence ?? archetype?.slots?.headline?.presence
    const body = entry.layout?.bodySlot?.presence ?? archetype?.slots?.body?.presence
    if (headline === 'forbidden' && body === 'forbidden') positions.push(entry.position)
  }
  return [...new Set(positions)].sort((a, b) => a - b)
}

/** One text-free slide: the profile position (= the output slide) and, when known, the picture's place in the row. */
export interface TextFreeSlideRef {
  position: number
  /** 1-based index in the carousel's full row of pictures (switched-off ones included); absent when unknown. */
  tile?: number
}

/**
 * The Look screen's sentence, or null when there is nothing to say. Names the picture the operator
 * can see AND the output slide it costs, when the two differ (a switched-off earlier picture shifts
 * the numbering); otherwise the ticket's own wording.
 */
export function textFreeSlidesNote(slides: readonly TextFreeSlideRef[]): string | null {
  if (slides.length === 0) return null
  const shifted = slides.some((slide) => slide.tile !== undefined && slide.tile !== slide.position)
  if (!shifted) {
    const numbers = slides.map((slide) => slide.position)
    if (numbers.length === 1) {
      return `Slide ${numbers[0]} of this style carries no text, so the matching output slide will be picture-only.`
    }
    return `Slides ${joinNumbers(numbers)} of this style carry no text, so the matching output slides will be picture-only.`
  }
  const pictures = slides.map((slide) => slide.tile ?? slide.position)
  const outputs = slides.map((slide) => slide.position)
  if (slides.length === 1) {
    return `Picture ${pictures[0]} of this style carries no text, so output slide ${outputs[0]} will be picture-only.`
  }
  return `Pictures ${joinNumbers(pictures)} of this style carry no text, so output slides ${joinNumbers(outputs)} will be picture-only.`
}

function joinNumbers(numbers: readonly number[]): string {
  if (numbers.length === 1) return String(numbers[0])
  return `${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]}`
}
