import {
  isSeedSetReferenceKind,
  type CarouselNormalizedBox,
  type CarouselReferenceLayout,
  type CarouselStyleProfile,
  type CarouselTextSlotContract,
} from '@/lib/content/carousel-style-profile'
import { DEFAULT_CAROUSEL_LOGO_BOX } from '@/lib/content/carousel-safe-areas'

/**
 * ENG-846 — "use real photos" on a style whose slides have nowhere to put one.
 *
 * ENG-762 (3) lets a slide take a picture only where its layout has a picture box, so a text card
 * on plain background stays a text card. That is right for ONE text card in a deck of pictures. It
 * is wrong when the operator asked for real photos and the chosen reference SET has no picture box
 * on any slide: Torchlight 10's Rest of World set (magenta cover, black text cards) placed no photo
 * at all on two tries (staging `c9e89ff3`, `0e2b418f`, every slide `layout_has_no_picture`).
 *
 * So, for that case only, each cover/content layout gets a picture box in its largest free band —
 * the vertical space no text slot, date pill, source line or logo uses. The set's text boxes,
 * type and colours are untouched, so the copy the writer fitted to them still fits. A layout with
 * no band tall enough keeps no picture. Decks whose set already places a picture somewhere are
 * returned unchanged (the ENG-762 text card keeps its plain background).
 */

/** The band a picture may use: inside the default 5% margin, clear of a bottom brand line. */
const PHOTO_BAND_TOP = 0.05
const PHOTO_BAND_BOTTOM = 0.92
/** Air between the picture and the text above/below it. */
const PHOTO_GAP_PADDING = 0.02
/** Shorter than this (270px on a 1350px slide) a photo reads as a strip, not a picture. */
export const PHOTO_ASK_MIN_BOX_HEIGHT = 0.2

type Box = CarouselNormalizedBox

function textBox(slot: CarouselTextSlotContract | undefined): Box | undefined {
  return slot && slot.presence !== 'forbidden' ? slot.box : undefined
}

/** The tallest free horizontal band of `layout`, as a picture box — or undefined when none fits. */
export function photoAskPictureBox(layout: CarouselReferenceLayout): Box | undefined {
  const texts = [
    textBox(layout.headlineSlot),
    textBox(layout.bodySlot),
    textBox(layout.secondaryBodySlot),
  ].filter((box): box is Box => Boolean(box))
  const occupied = [
    ...texts,
    layout.dateBadge?.box,
    layout.sourceFooter?.box,
    // No measured logo slot → the workspace default corner the renderer falls back to.
    layout.logoSlot?.box ?? DEFAULT_CAROUSEL_LOGO_BOX,
  ]
    .filter((box): box is Box => Boolean(box))
    .map((box) => ({
      top: Math.max(PHOTO_BAND_TOP, box.y),
      bottom: Math.min(PHOTO_BAND_BOTTOM, box.y + box.height),
    }))
    .filter((span) => span.bottom > span.top)
    .sort((left, right) => left.top - right.top)

  let best: { top: number; bottom: number } | undefined
  let cursor = PHOTO_BAND_TOP
  const consider = (top: number, bottom: number) => {
    if (bottom - top > (best ? best.bottom - best.top : 0)) best = { top, bottom }
  }
  for (const span of occupied) {
    if (span.top > cursor) consider(cursor, span.top)
    cursor = Math.max(cursor, span.bottom)
  }
  if (PHOTO_BAND_BOTTOM > cursor) consider(cursor, PHOTO_BAND_BOTTOM)
  if (!best) return undefined

  // A gap that touches the band edge needs no padding on that side.
  const top = best.top > PHOTO_BAND_TOP ? best.top + PHOTO_GAP_PADDING : best.top
  const bottom = best.bottom < PHOTO_BAND_BOTTOM ? best.bottom - PHOTO_GAP_PADDING : best.bottom
  const height = bottom - top
  if (height < PHOTO_ASK_MIN_BOX_HEIGHT) return undefined

  // Aligned with the text column's left edge, symmetric about the centre.
  const columnLeft = texts.length > 0 ? Math.min(...texts.map((box) => box.x)) : 0.1
  const x = Math.min(0.15, Math.max(0.05, columnLeft))
  const round = (value: number) => Math.round(value * 10_000) / 10_000
  return { x: round(x), y: round(top), width: round(1 - 2 * x), height: round(height) }
}

/**
 * The run's style profile when the operator asked for photos: unchanged unless the chosen style is
 * a reference set (or seed set) with NO picture box on any cover/content slide; then each such
 * layout gets `photoAskPictureBox`, marked `mediaBoxOrigin: 'photo_ask'`.
 */
export function withPhotoAskPictureBoxes(profile: CarouselStyleProfile): CarouselStyleProfile {
  if (!isSeedSetReferenceKind(profile.referenceKind)) return profile
  const story = profile.referenceSequence.filter(
    (entry) => entry.slideClass === 'cover' || entry.slideClass === 'content',
  )
  if (story.length === 0) return profile
  const setPlacesAPicture = story.some((entry) => entry.layout
    ? Boolean(entry.layout.mediaBox)
    : profile.slideArchetypes.find((archetype) => archetype.id === entry.archetypeId)?.mediaMode !== 'none')
  if (setPlacesAPicture) return profile

  let changed = false
  const referenceSequence = profile.referenceSequence.map((entry) => {
    if ((entry.slideClass !== 'cover' && entry.slideClass !== 'content') || !entry.layout) return entry
    const mediaBox = photoAskPictureBox(entry.layout)
    if (!mediaBox) return entry
    changed = true
    return { ...entry, layout: { ...entry.layout, mediaBox, mediaBoxOrigin: 'photo_ask' as const } }
  })
  return changed ? { ...profile, referenceSequence } : profile
}
