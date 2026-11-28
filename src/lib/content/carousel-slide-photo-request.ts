/**
 * ENG-921 (Andre, 30 Sep, Option D choices 3 and 4) — what the operator asked for ONE slide's photo
 * when a slide of a painted carousel is redone from chat:
 *  - `operator_photo`: their own photo, placed on THAT slide (the operator chose it, so the desk's
 *    relevance and identity checks record but never refuse it; its type and size are checked before
 *    anything is painted);
 *  - `search_again`: a fresh, wider photo search for the slide (a subject from the operator's words
 *    first, the queries the last search did not run, more photos from each library and the web), with
 *    the photos the last search recorded turning down for that slide left out.
 *
 * The request travels to the context load ON the render's copy (`slides[].photo_request`), the copy a
 * repaint renders before it is saved: the context load honours it only on a repaint's own copy, and
 * only for a slide that repaint paints. A stored copy never carries one (it is never saved).
 * No renderer import: the slide-change module reads it before anything is painted.
 */
import type { PhotoDeskRecord } from '@/lib/content/carousel-photo-desk'
import { slideListLabel } from '@/lib/content/carousel-qa-snapshot'
import { photoRefusalPhrase } from '@/lib/content/piece-review-sources'
import { BRAND_PRODUCT_CANDIDATE_ID } from '@/lib/content/brand-product-pictures'
import { OPERATOR_PHOTO_ID_PREFIX, SOURCE_VIDEO_STILL_ID_PREFIX } from '@/lib/content/carousel-subject-requirement'

export type SlidePhotoRequest =
  | { kind: 'operator_photo'; ref: string }
  | { kind: 'search_again'; subject?: string; excludePages: string[]; triedQueries: string[] }
  /**
   * ENG-1500 — the real photo the slide already showed, placed again untouched when the slide gets new
   * words ("change only the headline, keep everything else"); its credit travels with it, and so does its hold when it
   * is a portrait on an event slide (ENG-2385, `named_person_portrait`), or one its page named (ENG-2444, `pagePortrait`).
   * ENG-2459 — `swapped`: a runner-up the reviewer swapped in (`slideRunnerUp`), a found photo, so it may be extended
   * past its edges like a first-choice photo. Set by the server only.
   */
  | { kind: 'keep_photo'; imageUrl: string; sourceUrl: string; credit?: string; portrait?: true; pagePortrait?: true; shortName?: true; swapped?: true }

/** The key a request rides under on a render copy's slide. */
export const SLIDE_PHOTO_REQUEST_KEY = 'photo_request'
/** The longest subject the operator's words give a search ("MrBeast portrait"). */
export const PHOTO_SUBJECT_MAX_CHARS = 120
const MAX_EXCLUDED_PAGES = 40
const MAX_TRIED_QUERIES = 12

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function strings(value: unknown, max: number): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0).map((entry) => entry.trim().slice(0, 2_000)).slice(0, max)
    : []
}

/** A subject from the operator's words, cleaned for a search query; undefined when nothing is left. */
export function cleanPhotoSubject(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const cleaned = value.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, PHOTO_SUBJECT_MAX_CHARS)
  return cleaned || undefined
}

/** One slide's request, read back from a render copy's slide (anything malformed is no request). */
export function readSlidePhotoRequest(slide: unknown): SlidePhotoRequest | undefined {
  const raw = record(record(slide)[SLIDE_PHOTO_REQUEST_KEY])
  if (raw.kind === 'operator_photo' && typeof raw.ref === 'string' && raw.ref.trim()) return { kind: 'operator_photo', ref: raw.ref.trim() }
  if (raw.kind === 'keep_photo' && typeof raw.imageUrl === 'string' && /^https:\/\//.test(raw.imageUrl) && typeof raw.sourceUrl === 'string') {
    return {
      kind: 'keep_photo',
      imageUrl: raw.imageUrl,
      sourceUrl: raw.sourceUrl,
      ...(typeof raw.credit === 'string' && raw.credit.trim() ? { credit: raw.credit.trim().slice(0, 300) } : {}),
      ...(raw.portrait === true ? { portrait: true as const } : {}),
      ...(raw.pagePortrait === true ? { pagePortrait: true as const } : {}),
      ...(raw.shortName === true ? { shortName: true as const } : {}),
      ...(raw.swapped === true ? { swapped: true as const } : {}),
    }
  }
  if (raw.kind === 'search_again') {
    const subject = cleanPhotoSubject(raw.subject)
    return {
      kind: 'search_again',
      ...(subject ? { subject } : {}),
      excludePages: strings(raw.excludePages, MAX_EXCLUDED_PAGES),
      triedQueries: strings(raw.triedQueries, MAX_TRIED_QUERIES),
    }
  }
  return undefined
}

/**
 * The requests a render honours: read ONLY off a repaint's own copy (`fromOverride`), and only for a
 * slide that repaint paints. A stored copy is client-editable and never carries one on purpose.
 */
export function slidePhotoRequestsFor(params: {
  slides: ReadonlyArray<unknown>
  fromOverride: boolean
  repaintOnly: ReadonlySet<number> | undefined
}): Map<number, SlidePhotoRequest> {
  const out = new Map<number, SlidePhotoRequest>()
  if (!params.fromOverride || !params.repaintOnly) return out
  params.slides.forEach((slide, index) => {
    const position = typeof record(slide).position === 'number' ? record(slide).position as number : index + 1
    if (!params.repaintOnly!.has(position)) return
    const request = readSlidePhotoRequest(slide)
    if (request) out.set(position, request)
  })
  return out
}

/** The piece's copy with each named slide carrying its request (the copy itself is not changed). */
export function copyWithSlidePhotoRequests(copy: Record<string, unknown>, requests: ReadonlyMap<number, SlidePhotoRequest>): Record<string, unknown> {
  const slides = Array.isArray(copy.slides) ? copy.slides : []
  return {
    ...copy,
    slides: slides.map((slide, index) => {
      const position = typeof record(slide).position === 'number' ? record(slide).position as number : index + 1
      const request = requests.get(position)
      return request ? { ...record(slide), [SLIDE_PHOTO_REQUEST_KEY]: request } : slide
    }),
  }
}

/** A render's per-slide record at `position` (its `slides[]` entry). */
function slideRecord(renderMetadata: unknown, position: number): Record<string, unknown> {
  const slides = record(renderMetadata).slides
  return record((Array.isArray(slides) ? slides : []).find((slide) => record(slide).position === position))
}

/**
 * What the last search for a slide turned down, and the library queries it ran — read off the source
 * render, so `search_again` leaves those photos out and runs other queries first.
 */
export function lastSearchForSlide(renderMetadata: unknown, position: number): { excludePages: string[]; triedQueries: string[] } {
  const desk = record(slideRecord(renderMetadata, position).photo_desk) as Partial<PhotoDeskRecord>
  const rejected = desk.outcome === 'no_photo_passed' && Array.isArray(desk.rejected) ? desk.rejected : []
  const excludePages = Array.from(new Set(rejected.map((entry) => entry?.source_url).filter((url): url is string => typeof url === 'string' && url.length > 0)))
  const deck = record(record(renderMetadata).photo_desk)
  const triedQueries = Array.from(new Set([
    ...strings(record(deck.commons).queries, MAX_TRIED_QUERIES),
    ...strings(record(deck.openverse).queries, MAX_TRIED_QUERIES),
    // ENG-1358 — and the wider round's.
    ...strings(record(deck.try_harder).queries, MAX_TRIED_QUERIES),
  ]))
  return { excludePages: excludePages.slice(0, MAX_EXCLUDED_PAGES), triedQueries: triedQueries.slice(0, MAX_TRIED_QUERIES) }
}

/** How a photo request ended on the new render's slide. */
export type SlidePhotoResult =
  | { position: number; placed: true; operatorSupplied: boolean; sourceUrl?: string; outlet?: string }
  | { position: number; placed: false; considered: number; reasons: string[] }

/** Read the new render's record for each requested slide: was a real photo placed, and if not, why not. */
export function slidePhotoResults(renderMetadata: unknown, positions: readonly number[]): SlidePhotoResult[] {
  return positions.map((position) => {
    const desk = record(slideRecord(renderMetadata, position).photo_desk)
    if (desk.outcome === 'placed') {
      return {
        position,
        placed: true as const,
        operatorSupplied: desk.operator_supplied === true,
        ...(typeof desk.source_url === 'string' && desk.source_url ? { sourceUrl: desk.source_url } : {}),
        ...(typeof desk.outlet === 'string' && desk.outlet ? { outlet: desk.outlet } : {}),
      }
    }
    const rejected = Array.isArray(desk.rejected) ? desk.rejected as Array<{ failed?: unknown }> : []
    const counts = new Map<string, number>()
    for (const entry of rejected) {
      for (const check of strings(entry?.failed, 20)) if (photoRefusalPhrase(check)) counts.set(check, (counts.get(check) ?? 0) + 1)
    }
    const reasons = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([check, count]) => `${count} ${count === 1 ? photoRefusalPhrase(check)!.replace(/^were /, 'was ') : photoRefusalPhrase(check)}`)
    return { position, placed: false as const, considered: typeof desk.considered === 'number' ? desk.considered : rejected.length, reasons }
  })
}

/** The operator-facing sentence about a search-again, slide by slide. */
export function searchAgainNote(results: readonly SlidePhotoResult[]): string {
  const found = results.filter((result): result is Extract<SlidePhotoResult, { placed: true }> => result.placed)
  const missed = results.filter((result): result is Extract<SlidePhotoResult, { placed: false }> => !result.placed)
  const parts: string[] = []
  if (found.length > 0) {
    parts.push(`A new search found a real photo that passed the checks for ${slideListLabel(found.map((result) => result.position))?.label}${found.length === 1 && found[0].outlet ? ` (from ${found[0].outlet})` : ''}.`)
  }
  for (const miss of missed) {
    const why = miss.considered > 0
      ? `of the ${miss.considered} photo${miss.considered === 1 ? '' : 's'} checked${miss.reasons.length > 0 ? `, ${miss.reasons.join('; ')}` : ''}`
      : 'the search found no new photo to check'
    parts.push(`Slide ${miss.position}: still no real photo passed the checks (${why}).`)
  }
  return parts.join(' ')
}

/** ENG-2061 — the slide's picture note could not be followed: its review line says so. */
export { PHOTO_NOTE_NOT_FOLLOWED_CODE } from '@/lib/content/piece-review-sources'

/**
 * ENG-2061 (production 6982aaae, 12 Nov) — did the shipped slide follow the operator's picture note?
 * Yes when its picture was made from the note: a real photo (the matcher refuses one that does not show
 * what the note asks, `photoWanted`), a rescue photo or AI picture found or drawn from the note, a story
 * picture drawn from it, or artwork painted to it (`picture_subject.target`, or `picture_note` on a
 * slide painted before the deck had an anchor). No when the slide shipped
 * with no picture, or with one made from its words alone. Read off the slide's render record. PURE.
 */
export function photoNoteFollowed(record: Record<string, unknown>, note: string): boolean {
  const codes = Array.isArray(record.reason_codes) ? record.reason_codes as string[] : []
  const asset = record.content_asset && typeof record.content_asset === 'object' ? record.content_asset as Record<string, unknown> : {}
  if (asset.rendered === false) return false
  // ENG-2326 — the brand's saved product photo is nobody's answer to a note.
  if (asset.reason_code === 'brand_product_photo') return false
  if (asset.asset_type === 'real_photo' || asset.asset_type === 'ai_fallback') return true
  if (codes.includes('rescue_stock_photo') || codes.includes('rescue_ai_picture')) return true
  if (record.picture_note === note) return true
  const subject = record.picture_subject && typeof record.picture_subject === 'object' ? record.picture_subject as Record<string, unknown> : {}
  return subject.target === note && subject.style_picture !== false
}

/**
 * ENG-2447 — the runner-up `candidateId` the selected render kept for slide `position` (its painted slide record's
 * `photo_desk.runner_ups`), as a `keep_photo`; null when that render did not offer it. PURE.
 */
export function slideRunnerUp(renderMetadata: unknown, position: number, candidateId: string): Extract<SlidePhotoRequest, { kind: 'keep_photo' }> | null {
  const slides = (renderMetadata as { slides?: unknown } | null | undefined)?.slides
  if (!Array.isArray(slides)) return null
  const slide = slides.find((entry) => (entry as { position?: unknown } | null)?.position === position) as { photo_desk?: { runner_ups?: unknown } } | undefined
  const runnerUps = slide?.photo_desk?.runner_ups
  if (!Array.isArray(runnerUps)) return null
  const found = runnerUps.find((entry) => (entry as { candidate_id?: unknown } | null)?.candidate_id === candidateId) as { image_url?: unknown; source_url?: unknown; credit?: unknown } | undefined
  if (!found || typeof found.image_url !== 'string' || typeof found.source_url !== 'string' || !/^https:\/\//.test(found.image_url)) return null
  // ENG-2459 review — only a found or cited photo may be extended: never the brand's product photo, a still of the deck's
  // video or the operator's own, which a render made before the runners-up left them out may still offer.
  const extendable = candidateId !== BRAND_PRODUCT_CANDIDATE_ID && !candidateId.startsWith(SOURCE_VIDEO_STILL_ID_PREFIX) && !candidateId.startsWith(OPERATOR_PHOTO_ID_PREFIX)
  return { kind: 'keep_photo', imageUrl: found.image_url, sourceUrl: found.source_url, ...(typeof found.credit === 'string' && found.credit ? { credit: found.credit } : {}), ...(extendable ? { swapped: true as const } : {}) }
}

/**
 * ENG-2447 review — the slides of a render whose placed photo (main or a further panel) is this photo: the same image
 * address or the same page. PURE.
 */
export function slidesShowingPhoto(renderMetadata: unknown, photo: { imageUrl: string; sourceUrl: string }): number[] {
  const slides = (renderMetadata as { slides?: unknown } | null | undefined)?.slides
  if (!Array.isArray(slides)) return []
  return slides.flatMap((entry) => {
    const slide = (entry ?? {}) as { position?: unknown; content_asset?: { asset_type?: unknown; source_url?: unknown }; photo_desk?: { image_url?: unknown; source_url?: unknown; extra_photos?: unknown } }
    if (typeof slide.position !== 'number') return []
    const desk = slide.photo_desk ?? {}
    const shown = [
      ...(slide.content_asset?.asset_type === 'real_photo' ? [slide.content_asset.source_url] : []),
      desk.image_url,
      desk.source_url,
      ...(Array.isArray(desk.extra_photos) ? desk.extra_photos.flatMap((extra) => [(extra as { image_url?: unknown }).image_url, (extra as { source_url?: unknown }).source_url]) : []),
    ].filter((value): value is string => typeof value === 'string' && value.length > 0)
    return shown.includes(photo.imageUrl) || shown.includes(photo.sourceUrl) ? [slide.position] : []
  })
}

/**
 * ENG-2447 (phase 5; Dhoni: 7 painted edits in 2 h 10 min, Sharjah: a fake HQ building) — the words ask for a REAL photo:
 * "real", "real-life", "authentic", "archival", "genuine" or "actual" with photo/picture/image/shot (up to three words
 * between: "a real Sharjah HQ photo"), a "photo of the real X", a photo that is "not AI", or the same ask in Spanish,
 * French, Arabic or Urdu. Such an ask is searched for and never painted: if no real photo passes, nothing is applied and
 * the person is told. PURE.
 *
 * Review of #2888 — never words about the picture already there: a negated ask ("not a real photo, just paint it"), a
 * look ("make it look like a real photo"), an edit with nothing to fetch ("make the actual image brighter"), or "real"
 * that is not about a photo ("the real problem is still the logo", "real estate").
 */
export function asksForRealPhoto(text: string | undefined): boolean {
  const words = (text ?? '').toLowerCase()
  if (!words.trim()) return false
  const photo = '(?:photo|photograph|picture|pic|image|shot)s?'
  const real = '(?:real-life|real-world|real|authentic|archival|archive|genuine|actual)'
  if (new RegExp(`\\b(?:not|no|don'?t|never|without)\\s+(?:need\\s+|want\\s+|use\\s+)?(?:an?\\s+|the\\s+)?${real}\\b`).test(words)) return false
  if (new RegExp(`\\blooks?\\s+(?:more\\s+)?(?:like\\s+)?(?:an?\\s+)?${real}\\b`).test(words)) return false
  const edits = /\b(?:bright|brighter|brighten|dark|darker|darken|warm|warmer|cool|cooler|sharpen|sharper|blurry|blur|crop|zoom|enlarge|recolou?r|saturat\w*|contrast)\b/.test(words)
  const fetches = /\b(?:use|find|get|put|replace|swap|search|source|pull|need|want|show|instead|only|please|add)\b/.test(words)
  if (edits && !fetches) return false
  const gap = `(?:(?!(?:is|are|was|were|still|looks?|seems?|estate|problem|issue|face)\\b)[\\w'-]+\\s+){0,3}`
  return new RegExp(`\\b${real}\\s+${gap}${photo}\\b`).test(words)
    || new RegExp(`\\b${photo}\\s+of\\s+(?:the\\s+)?real\\b`).test(words)
    || new RegExp(`\\b${photo}\\b[^.]{0,40}\\bnot\\s+(?:an?\\s+)?(?:ai|ai-generated|generated|painting|drawing|illustration)\\b`).test(words)
    || new RegExp(`\\bnot\\s+(?:an?\\s+)?(?:ai|ai-generated|generated)\\b[^.]{0,40}\\b${photo}\\b`).test(words)
    || /(?:fotograf[ií]a|foto)\s+(?:real|aut[eé]ntica|verdadera)|(?:photo|photographie)\s+(?:r[ée]elle|authentique)|vraie\s+photo|صورة\s+(?:حقيقية|أصلية)|(?:اصلی|حقیقی)\s+تصویر|تصویر\s+(?:اصلی|حقیقی)/.test(words)
}
