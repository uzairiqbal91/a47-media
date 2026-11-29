import sharp from 'sharp'

import {
  assignCarouselImages,
  type CarouselImageAnalysis,
  type CarouselImageAssignment,
  type CarouselImageCandidate,
  type CarouselImageMatchSlide,
  type CarouselSlideImageScore,
} from '@/lib/content/carousel-image-matcher'
import {
  ARTICLE_PAGE_NAMES_PERSON,
  entityNamesAlign,
  isSourceVideoStillCandidate,
  MIN_PERSON_IDENTITY_ENTITY_MATCH,
  isPortraitPlacement,
  NAMED_PERSON_PAGE_PORTRAIT,
  PAGE_NAMES_PERSON_IN_PART,
  NAMED_PERSON_PORTRAIT,
  NAME_ONLY_ON_OBJECT_IN_FRAME,
  PERSON_NAMED_BY_SHORT_NAME,
  readableAddress,
  identityNames,
  QUOTED_SPEAKER_AT_THIS_MOMENT,
  SOURCE_VIDEO_FRAME_UNCONFIRMED,
  pageAndReadingName,
  textNamesPerson,
  type CarouselSubjectRequirement,
} from '@/lib/content/carousel-subject-requirement'
import { fitPhotoToWindow, PHOTO_MAX_UPSCALE } from '@/lib/content/carousel-photo-window'
import type { PictureBriefKind } from '@/lib/content/carousel-picture-brief'

/**
 * ENG-891 — the PHOTO DESK: the checks a real photo passes before it is placed on a slide, and the
 * record of why it was chosen. It runs for every slide that needs a real image (Andre, 29 Sep): every
 * picture slide on a photo ask ("real photos", "no illustrations", the operator's own slide photos),
 * and on any other deck each slide whose style reference shows a photograph.
 *
 * The matcher (`carousel-image-matcher.ts`) already scores relevance, refuses watermarks and runs
 * the subject gate. The desk adds what it cannot see from a 1280 px thumbnail and one call:
 *  - big enough for its window (at least 70% of the window's pixel width, never below 600 px on the
 *    short side, never upscaled past 2x by the cover fit);
 *  - not blurry: a Laplacian-variance sharpness score of the photo AS IT WILL APPEAR in the window;
 *  - a photograph, not a logo, screenshot or chart (the matcher's `editorialPhoto`);
 *  - right person: on a slide that names a person, a frame with people in it is used only when its
 *    own page text names that person AND the matcher's entity check agrees; otherwise the slide
 *    takes a faceless related image (the building, the place);
 *  - not a near-duplicate of another slide's photo (64-bit dHashes of the frame and centred crops,
 *    Hamming ≤ 10), and not the same subject over and over (a soft penalty);
 *  - nothing unsafe (the matcher's `unsafe` flag), no paid stock library;
 *  - ENG-2444 phase 2b: no collage (the matcher's `collage` flag); a photo refused on one slide for WHO it
 *    shows is refused on every slide but a named-person slide whose own check passes it; and a photo of people
 *    never goes on a slide that names no one and whose picture brief is not of a person, a scene or an event;
 *  - ENG-2444 phase 2c: no violence (the matcher's `violence` flag: a weapon aimed or fired, blood, a fight, an
 *    explosion with people, game and film scenes included) unless the brand allows game and film violence.
 */

/**
 * The reason code on a picture slide no photo passed the desk for: the painter drew the set's
 * picture as artwork (no real face, never a photograph) — never a blank or text-only slide.
 */
export const PHOTO_DESK_NO_PHOTO_ARTWORK = 'photo_desk_no_photo_artwork'

/**
 * A photo must be at least this share of its window's pixel WIDTH (Andre, 29 Sep). Not of both
 * sides after the cover fit: the standard 1200x630 og:image needs 1.5x on its height to fill a
 * 1080x945 full-bleed window, and that bar refused the best photo of the first real run (Le
 * Figaro's DXB cover photo, matcher 0.996). The 2x upscale cap and the sharpness check, measured
 * on the photo as fitted, still hold it.
 */
export const PHOTO_DESK_MIN_WINDOW_SHARE = 0.7
/** Never below this on the photo's short side, whatever the window. */
export const PHOTO_DESK_MIN_SHORT_SIDE_PX = 600
/**
 * Laplacian variance (greyscale, 3x3 kernel) of the photo AS IT WILL APPEAR — cover-fitted to a
 * 1080x950 window, upscaled and sharpened where it must be — below which it reads as blurry.
 * Calibrated 29 Sep on 14 real candidates (6 Commons photos from the feasibility run, 8 from a live
 * Commons search for "Abu Dhabi Corniche"): every original scored 152–5,325. The same six photos
 * with a 4 px blur scored 9–51; downscaled to 450 px and blown back up (2.4–3.2x) 12–51, one
 * busy-textured frame 260 (which the size check refuses anyway). The score is content-dependent
 * (a sky-heavy frame scores low), so the bar sits just above the blurred band, not near the
 * originals. JPEG at quality 20 does not lower it: blockiness is not blur.
 */
export const PHOTO_DESK_MIN_SHARPNESS = 90
/**
 * ENG-1893 — the bar for a still cut from the deck's OWN source video (`isSourceVideoStillCandidate`).
 * We decode it ourselves from the video's best file (1440 px, never a web thumbnail blown up), so
 * the low-resolution case the bar above guards against does not arise; what is left is motion blur.
 * Studio podcast footage scores low on Laplacian variance because its background is out of focus and
 * its lighting flat, not because it is blurry. Measured 5 Nov on staging run f3603985 (Kenn Ricci,
 * D76BdIPTfGw): three clean frames scored 37–43 at a 1080x507 panel, and every one of them failed the
 * bar above. The same frames with a 1.5 px blur scored 4–6, with a 3 px blur 2. Other videos'
 * stills scored 165–1,799 (Aurum, 2–4 Nov). The bar sits well above the blurred band.
 */
export const PHOTO_DESK_MIN_SHARPNESS_VIDEO_STILL = 20
/**
 * Two photos whose closest region hashes (`photoDHash`) differ in at most this many bits are the same
 * photo. Measured 29 Sep on 14 real photos: a re-encode, a centred 10% crop or a 10% crop off one
 * edge 0–1 bits; a 1200x630 share-image recrop 0–4 on 12 of 14 (14 and 19 on the other two); two
 * DIFFERENT photos, eight of them of the same place (Abu Dhabi Corniche), never under 14 (median 24).
 * The same Commons photo reached through two searches matched at 0.
 */
export const PHOTO_DESK_DUPLICATE_HAMMING = 10
/** Beyond this many slides with one subject, the next photo of it is marked down (soft). */
export const PHOTO_DESK_MAX_SAME_SUBJECT = 2
export const PHOTO_DESK_SUBJECT_REPEAT_PENALTY = 0.1

/**
 * Paid stock libraries: never a candidate (Andre, 29 Sep: "NO paid stock"). A news page that
 * embeds an agency photo is still refused by the watermark gate when the mark is printed on it.
 */
const PAID_STOCK_HOSTS = [
  'gettyimages', 'shutterstock', 'alamy', 'istockphoto', 'stock.adobe', 'dreamstime', 'depositphotos',
  '123rf', 'pond5', 'agefotostock', 'bigstockphoto', 'stocksy', 'masterfile', 'superstock', 'eyeem',
]

export function isPaidStockUrl(url: string | undefined): boolean {
  if (!url) return false
  let host = ''
  try { host = new URL(url).hostname.toLowerCase() } catch { return false }
  return PAID_STOCK_HOSTS.some((stock) => host.includes(stock))
}

// ───────────────────────────── measurements ─────────────────────────────

/** Laplacian variance of a greyscale raw buffer (one byte per pixel). */
export function laplacianVariance(grey: Uint8Array | Buffer, width: number, height: number): number {
  if (width < 3 || height < 3) return 0
  let sum = 0, sumSq = 0, n = 0
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = y * width + x
      const v = grey[p - width] + grey[p + width] + grey[p - 1] + grey[p + 1] - 4 * grey[p]
      sum += v
      sumSq += v * v
      n++
    }
  }
  const mean = sum / n
  return sumSq / n - mean * mean
}

/**
 * A step between neighbours smaller than this (grey levels at 9x8) says nothing: clear sky, a wall.
 * Such bits are "don't care" in {@link dHashDistance}, so two different skylines under the same
 * clear sky are compared on their skylines, not merged on their sky (review, 1 Oct).
 */
const DHASH_MIN_STEP = 3
/** A region with fewer confident bits than this is too flat to hash: it is skipped. */
const DHASH_MIN_CONFIDENT_BITS = 16

/**
 * One 64-bit difference hash of a 9x8 raw image (first channel) and its confidence mask (the bits
 * whose step is at least {@link DHASH_MIN_STEP}), as `hash/mask`, 16 hex chars each.
 */
function dHash64(data: Buffer, channels: number): { hash: string; mask: string; confident: number } {
  const at = (x: number, y: number) => data[(y * 9 + x) * channels]
  let hash = '', mask = ''
  let nibble = 0, maskNibble = 0, confident = 0
  for (let bit = 0; bit < 64; bit++) {
    const y = Math.floor(bit / 8), x = bit % 8
    nibble = (nibble << 1) | (at(x, y) > at(x + 1, y) ? 1 : 0)
    const sure = Math.abs(at(x, y) - at(x + 1, y)) >= DHASH_MIN_STEP ? 1 : 0
    maskNibble = (maskNibble << 1) | sure
    confident += sure
    if (bit % 4 === 3) { hash += nibble.toString(16); mask += maskNibble.toString(16); nibble = 0; maskNibble = 0 }
  }
  return { hash, mask, confident }
}

/**
 * The regions a photo is hashed on: the whole frame, then centred crops, so a re-published copy
 * trimmed at the edges still meets its original at SOME scale. On 29 Sep a single whole-frame hash
 * put a 10%-cropped copy of the same photo 8–18 bits away (6 real photos) — past any threshold that
 * also keeps different photos apart (26–39 bits).
 */
type DHashRegion = { square: boolean; share: number; anchor?: 'left' | 'right' | 'top' | 'bottom' }
const DHASH_REGIONS: DHashRegion[] = [
  { square: false, share: 1 },
  { square: false, share: 0.9 },
  // A copy trimmed along one edge only.
  { square: false, share: 0.9, anchor: 'left' },
  { square: false, share: 0.9, anchor: 'right' },
  { square: false, share: 0.9, anchor: 'top' },
  { square: false, share: 0.9, anchor: 'bottom' },
  { square: true, share: 1 },
  { square: true, share: 0.9 },
  { square: true, share: 0.8 },
  { square: true, share: 0.7 },
]

/**
 * 64-bit difference hashes (9x8 greyscale, each pixel against its right neighbour) of the photo's
 * {@link DHASH_REGIONS}, 16 hex chars each, joined with ':'. The centred squares let a copy recropped
 * to another shape (a 1200x630 share image of a 3:2 photo) meet its original too.
 */
export async function photoDHash(image: Buffer): Promise<string> {
  const oriented = await sharp(image).rotate().greyscale().raw().toBuffer({ resolveWithObject: true })
  const { width, height } = oriented.info
  const raw = { raw: { width, height, channels: oriented.info.channels } }
  const hashes = await Promise.all(DHASH_REGIONS.map(async ({ square, share, anchor }) => {
    const baseW = square ? Math.min(width, height) : width
    const baseH = square ? Math.min(width, height) : height
    // An edge-anchored region is trimmed on one side only, and only across that side.
    const w = Math.max(9, Math.min(width, Math.round(baseW * (anchor === 'top' || anchor === 'bottom' ? 1 : share))))
    const h = Math.max(8, Math.min(height, Math.round(baseH * (anchor === 'left' || anchor === 'right' ? 1 : share))))
    const left = anchor === 'left' ? 0 : anchor === 'right' ? width - w : Math.floor((width - w) / 2)
    const top = anchor === 'top' ? 0 : anchor === 'bottom' ? height - h : Math.floor((height - h) / 2)
    const { data, info } = await sharp(oriented.data, raw)
      .extract({ left, top, width: w, height: h })
      .resize(9, 8, { fit: 'fill', kernel: 'lanczos3' })
      .raw()
      .toBuffer({ resolveWithObject: true })
    return dHash64(data, info.channels)
  }))
  // A region too flat to say anything is left out; a photo that is flat everywhere keeps its whole frame.
  const kept = hashes.filter((region) => region.confident >= DHASH_MIN_CONFIDENT_BITS)
  return (kept.length > 0 ? kept : hashes.slice(0, 1)).map((region) => `${region.hash}/${region.mask}`).join(':')
}

function popcount4(value: number): number {
  let count = 0
  let x = value & 15
  while (x) { count += x & 1; x >>= 1 }
  return count
}

/**
 * The distance between two region hashes (`hash` or `hash/mask`), scaled to 64 bits: only the bits
 * at least one of them is confident about are compared. With too few of those (two flat regions),
 * every bit counts, as a plain Hamming distance.
 */
function regionDistance(a: string, b: string): number {
  const [ha, ma = 'ffffffffffffffff'] = a.split('/')
  const [hb, mb = 'ffffffffffffffff'] = b.split('/')
  let differ = 0, compared = 0, plain = 0
  for (let i = 0; i < 16; i++) {
    const x = parseInt(ha[i] ?? '0', 16) ^ parseInt(hb[i] ?? '0', 16)
    const sure = parseInt(ma[i] ?? 'f', 16) | parseInt(mb[i] ?? 'f', 16)
    plain += popcount4(x)
    differ += popcount4(x & sure)
    compared += popcount4(sure)
  }
  return compared < DHASH_MIN_CONFIDENT_BITS ? plain : Math.round((differ * 64) / compared)
}

/** The smallest Hamming distance between any region hash of `a` and any of `b` (a single hash works too). */
export function dHashDistance(a: string, b: string): number {
  let best = 64
  for (const left of a.split(':')) for (const right of b.split(':')) best = Math.min(best, regionDistance(left, right))
  return best
}

export interface CandidatePhotoMeasurement {
  width: number
  height: number
  dhash: string
  /** Sharpness of the photo cover-fitted (and, when needed, upscaled + sharpened) to `window`. */
  sharpness: number
  /**
   * The same, per window size the deck has (`photoWindowKey`): a photo sharp enough for a small
   * window can be too soft once enlarged for a large one, and the other way round (review, 1 Oct).
   */
  sharpnessByWindow?: Record<string, number>
  /** The window it was measured against (the deck's largest picture window). */
  window: { width: number; height: number }
  /** The cover scale that fit needed. */
  coverScale: number
}

/** The key a window size is filed under in `sharpnessByWindow`. */
export function photoWindowKey(window: { width: number; height: number }): string {
  return `${Math.round(window.width)}x${Math.round(window.height)}`
}

/** Sharpness of the photo as it will appear in a window of this size (cover-fitted, ≤ 2x). */
async function sharpnessAt(bytes: Buffer, window: { width: number; height: number }): Promise<{ sharpness: number; coverScale: number }> {
  const fitted = await fitPhotoToWindow(bytes, window.width, window.height)
  const grey = await sharp(fitted.raw, { raw: { width: fitted.width, height: fitted.height, channels: 3 } }).greyscale().raw().toBuffer()
  return { sharpness: Math.round(laplacianVariance(grey, fitted.width, fitted.height)), coverScale: Math.round(fitted.neededScale * 100) / 100 }
}

/**
 * Measure one downloaded candidate: its size and dHash, and its sharpness in the largest window it
 * could be placed in and in each other window size the deck has (`windows`).
 */
export async function measureCandidatePhoto(
  bytes: Buffer,
  window: { width: number; height: number },
  windows: Array<{ width: number; height: number }> = [],
): Promise<CandidatePhotoMeasurement> {
  const meta = await sharp(bytes).rotate().metadata()
  const width = (meta.autoOrient?.width ?? meta.width) ?? 0
  const height = (meta.autoOrient?.height ?? meta.height) ?? 0
  const sizes = Array.from(new Map([window, ...windows].map((size) => [photoWindowKey(size), size])).values())
  const [dhash, ...measured] = await Promise.all([photoDHash(bytes), ...sizes.map((size) => sharpnessAt(bytes, size))])
  const largest = measured[0]
  return {
    width,
    height,
    dhash,
    sharpness: largest.sharpness,
    sharpnessByWindow: Object.fromEntries(sizes.map((size, index) => [photoWindowKey(size), measured[index].sharpness])),
    window,
    coverScale: largest.coverScale,
  }
}

// ───────────────────────────── checks ─────────────────────────────

/** Is the photo big enough for this window? */
export function photoFitsWindow(photo: { width: number; height: number }, window: { width: number; height: number }): {
  pass: boolean
  coverScale: number
  reason?: 'short_side_below_600px' | 'too_small_for_window' | 'upscale_past_2x'
} {
  const coverScale = Math.max(window.width / Math.max(1, photo.width), window.height / Math.max(1, photo.height))
  const rounded = Math.round(coverScale * 100) / 100
  if (Math.min(photo.width, photo.height) < PHOTO_DESK_MIN_SHORT_SIDE_PX) return { pass: false, coverScale: rounded, reason: 'short_side_below_600px' }
  if (coverScale > PHOTO_MAX_UPSCALE) return { pass: false, coverScale: rounded, reason: 'upscale_past_2x' }
  if (photo.width < PHOTO_DESK_MIN_WINDOW_SHARE * window.width) return { pass: false, coverScale: rounded, reason: 'too_small_for_window' }
  return { pass: true, coverScale: rounded }
}

/** True when every token of `name` appears in `text` (the page's caption / alt / description). */
export const pageTextNames = textNamesPerson

export type RightPersonVerdict =
  | { pass: true; code: 'no_person_named' | 'faceless_related_image' | 'page_text_and_matcher_agree' | 'operator_supplied' | typeof SOURCE_VIDEO_FRAME_UNCONFIRMED | typeof QUOTED_SPEAKER_AT_THIS_MOMENT | typeof PERSON_NAMED_BY_SHORT_NAME | typeof NAMED_PERSON_PAGE_PORTRAIT | typeof ARTICLE_PAGE_NAMES_PERSON }
  | { pass: false; code: 'page_text_does_not_name_person' | 'matcher_does_not_confirm_person' }

/**
 * Right person. On a slide that names a person, a frame showing people is used only when its own
 * page text names that person AND the matcher read that person in the frame with confidence. A frame
 * with no identifiable person (the company's building, the place) makes no identity claim.
 * ENG-1893 — a still from the deck's own video the subject gate let through unconfirmed
 * (`sourceVideoFrameUnconfirmed`) still needs its page text to name the person; the matcher's
 * confirmation is what it may lack, and its slide is held for a person's check.
 * ENG-1893 (staging 6b882550, 5 Nov: two stills of Kenn Ricci cut at his own quote passed the gate
 * as ENG-1907's `quoted_speaker_at_this_moment` and were then refused here as
 * "matcher_does_not_confirm_person", so a 3-panel slide showed one still three times) — a still the
 * gate passed as cut at the named person's own quote (`quotedSpeakerAtThisMoment`) is them, as the
 * gate found; it still needs its page text to name them, and it is not held.
 */
export function rightPersonCheck(params: {
  requirement: (Pick<CarouselSubjectRequirement, 'kind' | 'identityEntities' | 'entityKinds' | 'protectedEntities' | 'matchNames'> & Partial<Pick<CarouselSubjectRequirement, 'storyEntities'>>) | undefined
  analysis: Pick<CarouselImageAnalysis, 'entities' | 'depictsIdentifiablePeople'> | undefined
  entityMatch: number
  pageText?: string
  /** ENG-2402 — the photo's own page and file addresses: read only for a name a short form runs on into ("rupa-biswas-roy"). */
  addresses?: string
  operatorSupplied?: boolean
  sourceVideoFrameUnconfirmed?: boolean
  quotedSpeakerAtThisMoment?: boolean
  /**
   * ENG-2385 — the gate passed this frame as a portrait of the named person alone: the matcher was asked outright how
   * sure it is of them, as `entityMatch` (a share of everyone the slide names) cannot say.
   */
  namedPersonPortrait?: boolean
  /**
   * ENG-2444 — the gate passed this frame as a plain portrait on a slide naming no event, found by its own page
   * (`named_person_page_portrait`): no name was read off it, so its page naming the person is all there is. Held.
   */
  namedPersonPagePortrait?: boolean
  /**
   * ENG-2456 — and its own source names the person only in part (`page_names_person_in_part`): its page cannot name them,
   * so it rests on a second site's photo of the same face, compared before it is placed (`settlePagePortraits`). Held.
   */
  pagePortraitInPart?: boolean
  /**
   * ENG-2478 — the gate passed the story's own article photo because its page names the person in full, over the matcher's
   * face guess of someone the story does not name (`article_page_names_person`). Its page must name them here too. Not held.
   */
  articlePageNamesPerson?: boolean
}): RightPersonVerdict {
  if (params.operatorSupplied) return { pass: true, code: 'operator_supplied' }
  // ENG-889 — the classifier's identity names (a person, or a name it could not rule out): the
  // photo gate's side of its split, so an unsure name is still held to the right-person rule.
  const people = params.requirement?.identityEntities ?? []
  if (params.requirement?.kind !== 'named_person' || people.length === 0) return { pass: true, code: 'no_person_named' }
  const detected = identityNames(params.analysis?.entities ?? [], params.requirement.entityKinds)
  const showsPeople = params.analysis ? (params.analysis.depictsIdentifiablePeople || detected.length > 0) : true
  if (!showsPeople) return { pass: true, code: 'faceless_related_image' }
  const requirement = params.requirement
  const named = people.map((person) => pageAndReadingName(requirement, person, params.pageText, detected, params.addresses)).filter((entry) => entry.named)
  if (named.length === 0) {
    return params.namedPersonPagePortrait && params.pagePortraitInPart
      ? { pass: true, code: NAMED_PERSON_PAGE_PORTRAIT }
      : { pass: false, code: 'page_text_does_not_name_person' }
  }
  const sure = params.namedPersonPortrait === true || params.entityMatch >= MIN_PERSON_IDENTITY_ENTITY_MATCH
  if (sure && named.some((entry) => entry.confirmed && !entry.shortNameOnly)) return { pass: true, code: 'page_text_and_matcher_agree' }
  // ENG-2402 — page and reading agree only by a short form of the name: placed, and held for a person's check.
  if (sure && named.some((entry) => entry.confirmed)) return { pass: true, code: PERSON_NAMED_BY_SHORT_NAME }
  // ENG-2444 — a portrait its own page names, nothing read off it: placed, and held for a person's check.
  if (params.namedPersonPagePortrait) return { pass: true, code: NAMED_PERSON_PAGE_PORTRAIT }
  if (params.quotedSpeakerAtThisMoment) return { pass: true, code: QUOTED_SPEAKER_AT_THIS_MOMENT }
  // ENG-2478 — the story's own article page names them in full: the page wins over the face guess.
  if (params.articlePageNamesPerson) return { pass: true, code: ARTICLE_PAGE_NAMES_PERSON }
  return params.sourceVideoFrameUnconfirmed
    ? { pass: true, code: SOURCE_VIDEO_FRAME_UNCONFIRMED }
    : { pass: false, code: 'matcher_does_not_confirm_person' }
}

/** The subject a photo is "of", for the repetition penalty: its first named entity, else first subject. */
export function photoSubjectKey(analysis: Pick<CarouselImageAnalysis, 'entities' | 'subjects'> | undefined): string | undefined {
  const raw = analysis?.entities.find((entity) => entity.trim()) ?? analysis?.subjects.find((subject) => subject.trim())
  const key = raw?.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  return key || undefined
}

/** Query parameters that carry the real picture's address on an image proxy or resizer. */
const PROXIED_IMAGE_PARAMS = ['url', 'src', 'image', 'img']
/**
 * Query parameters that only size, crop, encode or sign a picture: the same picture with or without
 * them. Every other parameter is kept — it may BE the address (`image.php?id=2`, `watch?v=…`).
 */
const RENDITION_PARAMS = new Set([
  'w', 'h', 'width', 'height', 'size', 'resize', 'fit', 'crop', 'fill', 'mode', 'q', 'quality', 'auto', 'dpr',
  'format', 'fm', 'output', 'ogimage', 'smart', 'scale', 'sharpen', 'strip', 'ssl', 'v', 'ver', 'version', 'itok',
  'auth', 'token', 'expires', 'signature', 'sig', 'x-amz-algorithm', 'x-amz-credential', 'x-amz-date',
  'x-amz-expires', 'x-amz-signedheaders', 'x-amz-signature', 'imgsize', 'ixlib', 'cs', 'fl',
])

/** A rendition parameter on an image file, but possibly the address itself elsewhere (`watch?v=…`, `images?q=tbn:…`). */
const AMBIGUOUS_PARAMS = new Set(['v', 'ver', 'version', 'q', 'size', 'mode'])

/**
 * ENG-983 — the address a photo is filed under: host, path and the query parameters that name the
 * picture, lower case, without `www.` or the fragment, so one picture fetched at two sizes or with a
 * fresh signature (`?width=1200&height=630`, `?w=800`, `?token=…`) is one photo. An image proxy
 * (`/_next/image?url=…`) keeps the picture it carries. Undefined for a URL that does not parse.
 * A `v` or `q` parameter is a cache-buster or quality on an image file, but may be the address itself
 * elsewhere (`watch?v=…`): it is kept where the path has no image extension.
 */
export function photoUrlKey(url: string | undefined): string | undefined {
  if (!url) return undefined
  let parsed: URL
  try { parsed = new URL(url) } catch { return undefined }
  const proxied = PROXIED_IMAGE_PARAMS.map((name) => parsed.searchParams.get(name)).find((value) => value && /^(https?:)?\/\//i.test(value))
  if (proxied) return photoUrlKey(proxied.startsWith('//') ? `https:${proxied}` : proxied)
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  const path = (() => { try { return decodeURIComponent(parsed.pathname) } catch { return parsed.pathname } })().replace(/\/+$/, '').toLowerCase()
  const imageFile = /\.(?:jpe?g|png|webp|gif|avif|heic|tiff?)$/.test(path)
  const named = [...parsed.searchParams.entries()]
    .map(([name, value]) => [name.toLowerCase(), value] as const)
    .filter(([name]) => !RENDITION_PARAMS.has(name) || (!imageFile && AMBIGUOUS_PARAMS.has(name)))
    .sort(([a, x], [b, y]) => a.localeCompare(b) || x.localeCompare(y))
  return `${host}${path}${named.length ? `?${named.map(([name, value]) => `${name}=${value}`).join('&')}` : ''}`
}

/**
 * Candidates that are the same photo, each mapped to the first of its group in pool order, so the
 * assignment can use a group once. A candidate joins the first earlier group when:
 *  - its dHash is within {@link PHOTO_DESK_DUPLICATE_HAMMING} of the group's first measured photo;
 *  - ENG-983: its image URL is the address of a photo in the group ({@link photoUrlKey}: one picture
 *    at two sizes), whatever the dHashes say (a blurred-fill letterbox hashes far from its original);
 *  - ENG-983: it comes from a page a photo in the group comes from, and one side was not measured, so
 *    nothing can tell them apart: an unmeasured photo joins its page's group; a measured one joins a
 *    page's group only while that group holds no measured photo. Two measured photos from one page are
 *    judged by their dHashes — an unmeasured photo never bridges them.
 */
export function duplicatePhotoGroups(candidates: Array<{ id: string; dhash?: string; imageUrl?: string; sourceUrl?: string }>): Map<string, string> {
  const canonical = new Map<string, string>()
  const groups: Array<{ root: string; dhash?: string; imageKeys: Set<string>; pageKeys: Set<string> }> = []
  for (const candidate of candidates) {
    const imageKey = photoUrlKey(candidate.imageUrl)
    const pageKey = photoUrlKey(candidate.sourceUrl)
    const group = groups.find((entry) =>
      (candidate.dhash && entry.dhash && dHashDistance(entry.dhash, candidate.dhash) <= PHOTO_DESK_DUPLICATE_HAMMING)
      || (imageKey !== undefined && entry.imageKeys.has(imageKey))
      || (pageKey !== undefined && entry.pageKeys.has(pageKey) && (!candidate.dhash || !entry.dhash)))
    if (group) {
      canonical.set(candidate.id, group.root)
      if (!group.dhash && candidate.dhash) group.dhash = candidate.dhash
      if (imageKey) group.imageKeys.add(imageKey)
      if (pageKey) group.pageKeys.add(pageKey)
    } else {
      canonical.set(candidate.id, candidate.id)
      groups.push({ root: candidate.id, dhash: candidate.dhash, imageKeys: new Set(imageKey ? [imageKey] : []), pageKeys: new Set(pageKey ? [pageKey] : []) })
    }
  }
  return canonical
}

/**
 * ENG-983 — the candidates that are the same photo as one already on a slide: an operator's own photo,
 * a photo a repaint keeps on another slide, a photo the desk placed. `taken` names candidate ids,
 * `takenUrls` the image addresses of photos that are not candidates (a kept slide's photo).
 */
export function candidatesOfTakenPhotos(params: {
  groups: Map<string, string>
  candidates: Array<{ id: string; imageUrl?: string }>
  taken?: Iterable<string>
  takenUrls?: Iterable<string | undefined>
}): Set<string> {
  const groupOf = (id: string) => params.groups.get(id) ?? id
  const takenGroups = new Set([...(params.taken ?? [])].map(groupOf))
  const takenKeys = new Set([...(params.takenUrls ?? [])].map(photoUrlKey).filter((key): key is string => Boolean(key)))
  for (const candidate of params.candidates) {
    const key = photoUrlKey(candidate.imageUrl)
    if (key && takenKeys.has(key)) takenGroups.add(groupOf(candidate.id))
  }
  return new Set(params.candidates.filter((candidate) => takenGroups.has(groupOf(candidate.id))).map((candidate) => candidate.id))
}

// ───────────────────────────── the desk ─────────────────────────────

export type PhotoDeskCheck = 'size' | 'sharpness' | 'editorial_photo' | 'watermark' | 'relevance' | 'right_person' | 'unsafe' | 'paid_stock' | 'measured'
  | typeof PHOTO_IS_COLLAGE | typeof PERSON_REFUSED_ON_ANOTHER_SLIDE | typeof PERSON_ON_NON_PERSON_SLIDE | typeof PHOTO_SHOWS_VIOLENCE

/**
 * ENG-2444 phase 2b — the matcher read the photo as a collage (two or more photos or panels, a split screen, a grid,
 * a graphic with photo insets): refused for every slide (phase 3 will crop the right panel out instead).
 */
export const PHOTO_IS_COLLAGE = 'collage'
/**
 * ENG-2444 phase 2c (Andre, 27 Nov) — the matcher read violence in the frame (a weapon aimed or fired, blood, a fight,
 * an explosion with people; a game's or a film's scene too): refused for every slide unless the brand's Agent Config
 * allows game and film violence in carousel photos (`agent_config.carouselPhotoViolence`, default ON since Andre's 27 Nov call; only an explicit off refuses). The operator's
 * own photos are exempt.
 */
export const PHOTO_SHOWS_VIOLENCE = 'violence'
/**
 * ENG-2444 phase 2b — one person check for the whole carousel. Production: run e89361e5 (GTA 6) placed a Gulf News
 * collage of Rupa Biswas Sen on slide 6, whose words only say "Sen" (`no_person_named`), after the right-person check
 * refused it on slide 1; run 56058ac4 (Sharjah) placed the Ruler's portrait, refused on slide 2, on slide 3 about the
 * beneficiaries. A photo refused on any slide for WHO it shows is refused on every other slide too, unless that slide
 * names a person and its own right-person check passes the photo as them. Only a refusal about who: never size, crop,
 * occasion or event.
 */
export const PERSON_REFUSED_ON_ANOTHER_SLIDE = 'person_refused_on_another_slide'
/**
 * ENG-2444 phase 2b — a photo of an identifiable person on a slide that names no one and whose picture brief is about
 * something else (a work, an object, a place, a figure): whoever it shows would be read as the slide's subject.
 */
export const PERSON_ON_NON_PERSON_SLIDE = 'person_on_non_person_slide'

/**
 * The one refusal that says a photo shows SOMEONE ELSE: the subject gate's finding of a different person. Not the desk's
 * `page_text_does_not_name_person` or `matcher_does_not_confirm_person` (review: the person was not confirmed, which a
 * stadium crowd on a Dhoni slide never is), nor an unverified, unsure or unreadable face, `unnamed_person_in_frame`,
 * `photo_from_another_occasion` (when, not who) or `exact_event_not_confirmed`. A portrait on a slide about no one is
 * caught by {@link PERSON_ON_NON_PERSON_SLIDE} instead, and a person-briefed slide runs its own right-person check.
 */
export const WHO_REFUSAL_CODES: ReadonlySet<string> = new Set([
  'depicts_different_person_than_named',
  // ENG-2471 — a name on an object in the frame and no other: barred elsewhere as before it had its own code (review).
  NAME_ONLY_ON_OBJECT_IN_FRAME,
])
/** The right-person verdicts that confirm the photo is the slide's named person. */
const CONFIRMS_NAMED_PERSON: ReadonlySet<string> = new Set([
  'page_text_and_matcher_agree',
  PERSON_NAMED_BY_SHORT_NAME,
  QUOTED_SPEAKER_AT_THIS_MOMENT,
  // ENG-2478 — the story's own article page names them in full.
  ARTICLE_PAGE_NAMES_PERSON,
])
/** The picture brief kinds whose photo may show people though the slide names no one. */
const PEOPLE_BRIEF_KINDS: ReadonlySet<PictureBriefKind> = new Set(['person', 'scene', 'event'])

/** The matcher saw an identifiable person in the photo. PURE. */
export function photoShowsPerson(analysis: Pick<CarouselImageAnalysis, 'depictsIdentifiablePeople' | 'prominentPeople'> | undefined): boolean {
  return analysis !== undefined && (analysis.depictsIdentifiablePeople || (analysis.prominentPeople ?? 0) > 0)
}

/**
 * ENG-2444 phase 2b — a photo of an identifiable person on a slide that names no person and has a picture brief that
 * is not of a person, a scene or an event. A slide with no brief is judged as before (the subject gate alone). PURE.
 */
export function personOnNonPersonSlide(params: {
  requirement: Pick<CarouselSubjectRequirement, 'kind' | 'identityEntities'> | undefined
  briefKind: PictureBriefKind | undefined
  analysis: Pick<CarouselImageAnalysis, 'depictsIdentifiablePeople' | 'prominentPeople'> | undefined
}): boolean {
  const namesPerson = params.requirement?.kind === 'named_person' && (params.requirement.identityEntities?.length ?? 1) > 0
  if (namesPerson || params.briefKind === undefined || PEOPLE_BRIEF_KINDS.has(params.briefKind)) return false
  return photoShowsPerson(params.analysis)
}

/** Where a photo was first refused for who it shows: the slide and the code. */
export interface PersonRefusal {
  slide: number
  code: string
}

/**
 * ENG-2444 phase 2b — every candidate refused on some slide for WHO it shows (the desk's right-person check, or a gate
 * identity refusal no policy admitted), with the first such slide. Only a photo the matcher saw a person in; never an
 * exempt one (the operator's, the deck's own video stills). PURE.
 */
export function personRefusals(params: {
  verdicts: ReadonlyArray<Pick<PhotoDeskPairVerdict, 'slidePosition' | 'candidateId' | 'checks' | 'failed'>>
  /** The pairs the gate refused and no policy admitted (`screenedOutPairs`). */
  screened?: ReadonlyArray<{ slidePosition: number; candidateId: string; why: string[] }>
  showsPerson: (candidateId: string) => boolean
  exempt?: (candidateId: string) => boolean
}): Map<string, PersonRefusal> {
  const found: Array<PersonRefusal & { candidateId: string }> = []
  for (const verdict of params.verdicts) {
    const code = verdict.checks.right_person
    if (verdict.failed.includes('right_person') && typeof code === 'string' && WHO_REFUSAL_CODES.has(code)) {
      found.push({ candidateId: verdict.candidateId, slide: verdict.slidePosition, code })
    }
  }
  for (const pair of params.screened ?? []) {
    const code = pair.why.find((why) => WHO_REFUSAL_CODES.has(why))
    if (code) found.push({ candidateId: pair.candidateId, slide: pair.slidePosition, code })
  }
  const out = new Map<string, PersonRefusal>()
  for (const entry of found.sort((a, b) => a.slide - b.slide)) {
    if (out.has(entry.candidateId) || params.exempt?.(entry.candidateId) || !params.showsPerson(entry.candidateId)) continue
    out.set(entry.candidateId, { slide: entry.slide, code: entry.code })
  }
  return out
}

/**
 * ENG-2444 phase 2b — the desk's verdicts with every pair of a photo refused elsewhere for who it shows refused too,
 * unless the pair's slide names a person and its own right-person check confirmed the photo as them. PURE.
 */
export function barPersonRefusedElsewhere(params: {
  verdicts: PhotoDeskPairVerdict[]
  refusals: ReadonlyMap<string, PersonRefusal>
  requirementFor: (position: number) => Pick<CarouselSubjectRequirement, 'kind'> | undefined
}): PhotoDeskPairVerdict[] {
  if (params.refusals.size === 0) return params.verdicts
  return params.verdicts.map((verdict) => {
    const refusal = params.refusals.get(verdict.candidateId)
    if (!refusal || refusal.slide === verdict.slidePosition || verdict.failed.includes('right_person')) return verdict
    const confirmedHere = params.requirementFor(verdict.slidePosition)?.kind === 'named_person'
      && verdict.failed.length === 0
      && CONFIRMS_NAMED_PERSON.has(String(verdict.checks.right_person))
    if (confirmedHere) return verdict
    return {
      ...verdict,
      pass: false,
      failed: [...verdict.failed, PERSON_REFUSED_ON_ANOTHER_SLIDE],
      checks: { ...verdict.checks, [PERSON_REFUSED_ON_ANOTHER_SLIDE]: refusal },
    }
  })
}

/**
 * ENG-2444 phase 2b — the pairs a picture slide off the desk may take (`relaxGateForPhotoPolicy`), less a photo refused
 * elsewhere for who it shows (unless the slide names a person and the subject gate passed the photo there) and a photo
 * of people on a slide that names no one whose brief is about something else, and a collage. PURE.
 */
export function offDeskPairsWithoutPersonRefusals<S extends { slidePosition: number; candidateId: string }>(params: {
  scores: S[]
  gateResults: ReadonlyArray<{ slidePosition: number; candidateId: string; passed: boolean }>
  refusals: ReadonlyMap<string, PersonRefusal>
  requirementFor: (position: number) => Pick<CarouselSubjectRequirement, 'kind' | 'identityEntities'> | undefined
  briefKindFor?: (position: number) => PictureBriefKind | undefined
  analysisFor: (candidateId: string) => Pick<CarouselImageAnalysis, 'depictsIdentifiablePeople' | 'prominentPeople' | 'collage' | 'violence'> | undefined
  exempt?: (candidateId: string) => boolean
  /** ENG-2444 phase 2c — the brand allows game and film violence: a violent frame is not refused. */
  allowViolence?: boolean
  /** ENG-2444 phase 2c — the operator's own photos: the only ones exempt from the violence check (not `exempt`'s others). */
  operatorPhoto?: (candidateId: string) => boolean
}): S[] {
  const gatePassed = new Set(params.gateResults.filter((gate) => gate.passed).map((gate) => `${gate.slidePosition}:${gate.candidateId}`))
  return params.scores.filter((score) => {
    // Violence first, as on the desk: a video still or an unknown candidate is refused too, unless the brand allows it.
    if (!params.allowViolence && params.analysisFor(score.candidateId)?.violence && !params.operatorPhoto?.(score.candidateId)) return false
    if (params.exempt?.(score.candidateId)) return true
    // Review: a collage is refused off the desk too, as on it.
    if (params.analysisFor(score.candidateId)?.collage) return false
    const requirement = params.requirementFor(score.slidePosition)
    const refusal = params.refusals.get(score.candidateId)
    if (refusal && refusal.slide !== score.slidePosition
      && !(requirement?.kind === 'named_person' && gatePassed.has(`${score.slidePosition}:${score.candidateId}`))) return false
    return !personOnNonPersonSlide({ requirement, briefKind: params.briefKindFor?.(score.slidePosition), analysis: params.analysisFor(score.candidateId) })
  })
}

export interface PhotoDeskPairVerdict {
  slidePosition: number
  candidateId: string
  pass: boolean
  failed: PhotoDeskCheck[]
  checks: Record<string, unknown>
}

/**
 * What the desk records on a slide (`asset.photoDesk`, and on the painted slide's `photo_desk`):
 * the photo it placed — source, outlet, why (scores), the checks it passed — or that none passed and
 * what was tried. The edits made to the placed photo are recorded where they are made (the photo
 * window's composite).
 */
export type PhotoDeskRecord =
  | {
      outcome: 'placed'
      candidate_id: string
      source_url: string
      image_url?: string
      outlet?: string
      scores: { total: number; semantic: number; entity: number; same_event: boolean }
      checks: Record<string, unknown>
      checks_passed: PhotoDeskCheck[]
      /** The operator's own photo: its checks are recorded, never used against it. */
      operator_supplied?: true
      failed_checks?: PhotoDeskCheck[]
      /** Another candidate was the same photo (dHash) and was kept off the other slides. */
      duplicates?: string[]
      subject_repeat_penalty?: true
      /**
       * ENG-2444 (Andre, 27 Nov) — a portrait its page names, nobody recognising the face: confirmed by a second site's
       * photo the matcher judged the same person (`named_person_page_portrait`). The other photo and its site.
       */
      corroborated_by?: { candidate_id: string; site: string }
      /** ENG-1841 — this slide's first photo showed what another slide's shows; this one replaced it. */
      scene_repeat?: PhotoSceneRepeatNote
      /**
       * ENG-1893 — the further photos picked for the slide's other panels (`pickExtraPanelPhotos`),
       * each passed by the desk for this slide. A repaint keeps them off its other slides.
       */
      extra_photos?: Array<{ candidate_id: string; image_url?: string; source_url: string; outlet?: string; named_person_portrait?: true; named_person_page_portrait?: true }>
      /**
       * ENG-1893 — a still from the deck's own video that another slide's shot also shows: no other photo
       * was left. `other_moment`: a different frame of that shot (another gesture or expression; Andre,
       * 5 Nov: "other moments, same shot"); `true`: the very frame another slide shows, none being left.
       */
      reused_still?: true | 'other_moment'
      /**
       * ENG-2447 (phase 5) — up to {@link MAX_RUNNER_UPS} other photos the desk passed for this slide, best first: the
       * reviewer swaps one in with one tap (no new search; `keep_photo`). Never one whose person a person must check.
       */
      runner_ups?: PhotoRunnerUp[]
    }
  | {
      outcome: 'no_photo_passed'
      considered: number
      /** ENG-2456 — `person_check`: why the right-person check refused it (`RightPersonVerdict`'s code), for the review. */
      rejected: Array<{ candidate_id: string; source_url?: string; failed: PhotoDeskCheck[]; person_check?: string; person_refused_on?: PersonRefusal; reading?: PersonPhotoReading }>
      /**
       * ENG-2245 — the photos found for this slide that never reached the desk's checks, and why (a gate refusal's
       * codes, or the match score under the bar): "0 considered" is never silent. Count, and up to 4 examples.
       */
      screened_out?: number
      screened?: Array<{ candidate_id: string; source_url?: string; why: string[]; reading?: PersonPhotoReading }>
      /** ENG-1841 — this slide's photo showed what another slide's shows, and no other photo passed. */
      scene_repeat?: PhotoSceneRepeatNote
    }

/** ENG-2447 — a photo the reviewer may swap onto a slide: everything a `keep_photo` needs, and its score. */
export interface PhotoRunnerUp {
  candidate_id: string
  image_url: string
  source_url: string
  outlet?: string
  credit?: string
  score: number
}

/** ENG-2447 — the most runner-up photos kept per slide. */
export const MAX_RUNNER_UPS = 3

/** ENG-2447 — the person codes a swap would lose: a runner-up carrying one is never offered (a swap places it as is). */
const SWAP_PERSON_DOUBT: ReadonlySet<string> = new Set([NAMED_PERSON_PORTRAIT, PERSON_NAMED_BY_SHORT_NAME, NAMED_PERSON_PAGE_PORTRAIT, SOURCE_VIDEO_FRAME_UNCONFIRMED])

/**
 * ENG-2447 — the photos to offer as swaps for a slide: those the desk PASSED for it, best scored first, never the placed
 * photo or a copy of it, never one placed on any slide (`taken`, the extra panels included), never two copies of one
 * photo, never the operator's own (`excluded`), never one whose person a person would have to check. PURE.
 */
export function pickRunnerUps(params: {
  position: number
  placedId: string
  verdicts: ReadonlyArray<Pick<PhotoDeskPairVerdict, 'slidePosition' | 'candidateId' | 'pass' | 'checks'>>
  scoreOf: (candidateId: string) => { total: number; codes: readonly string[] } | undefined
  groupOf: (candidateId: string) => string
  taken: ReadonlySet<string>
  excluded: (candidateId: string) => boolean
  max?: number
}): string[] {
  // Review of #2887 — never a copy (or the same scene) of the placed photo or of any photo on another slide.
  const groups = new Set([params.groupOf(params.placedId), ...[...params.taken].map((id) => params.groupOf(id))])
  const picks: string[] = []
  const options = params.verdicts
    .filter((verdict) => verdict.slidePosition === params.position && verdict.pass && verdict.candidateId !== params.placedId)
    .filter((verdict) => !params.taken.has(verdict.candidateId) && !params.excluded(verdict.candidateId))
    .filter((verdict) => !SWAP_PERSON_DOUBT.has(String(verdict.checks.right_person)))
    .flatMap((verdict) => {
      const score = params.scoreOf(verdict.candidateId)
      return score && !score.codes.some((code) => SWAP_PERSON_DOUBT.has(code)) ? [{ id: verdict.candidateId, total: score.total }] : []
    })
    .sort((a, b) => b.total - a.total)
  for (const option of options) {
    if (picks.length >= (params.max ?? MAX_RUNNER_UPS)) break
    const group = params.groupOf(option.id)
    if (groups.has(group)) continue
    groups.add(group)
    picks.push(option.id)
  }
  return picks
}

/**
 * ENG-2444 — what the matcher read off a photo of people refused on a named-person slide, kept on the slide's photo desk
 * record (`reading`), these photos listed before the other refusals. Staging cdd9b9aa (27 Nov): two Business Year photos
 * were refused on Mattar Al Tayer's slide with nothing on the record to say why; read again offline, Google's large images
 * for that page were the sidebar portraits of other interviewees, each read as "not him" (`named_portrait` 0), which
 * alone kept a stranger's face off the slide: a page's caption is no proof of whose face a found image is.
 */
export interface PersonPhotoReading {
  /** The names the matcher read off the frame (at most 6). */
  entities: string[]
  /** How many main people it counted. */
  prominent_people?: number
  /** Whether it saw anyone identifiable. */
  identifiable_people: boolean
  /** Its share of the slide's names it saw. */
  entity_match?: number
  /** Its own `named_portrait` answer (0..1), when the slide was asked. */
  named_portrait?: number
  /** That answer made it a portrait candidate BEFORE the gate (the gate then refused it): never a portrait placement. */
  portrait_candidate?: true
  /** Its reason, at most 200 characters. */
  rationale?: string
}

/** ENG-1841 — why a slide gave up the photo it was first given: it repeated slide `of`'s picture. */
export interface PhotoSceneRepeatNote {
  of: number
  avoided: string
  subject?: string
}

const ALL_CHECKS: PhotoDeskCheck[] = ['measured', 'size', 'sharpness', 'editorial_photo', 'watermark', 'unsafe', 'paid_stock', 'relevance', 'right_person', PHOTO_IS_COLLAGE, PHOTO_SHOWS_VIOLENCE, PERSON_ON_NON_PERSON_SLIDE, PERSON_REFUSED_ON_ANOTHER_SLIDE]

/** ENG-2402 — a candidate's page and file addresses, as their paths read ("/culture/rupa-biswas-roy-profile"). */
function candidateAddresses(candidate: Pick<CarouselImageCandidate, 'imageUrl' | 'sourceUrl'>): string {
  return [readableAddress(candidate.sourceUrl), readableAddress(candidate.imageUrl)].filter(Boolean).join(' . ')
}

/**
 * Check one (slide, candidate) pair. Pure: measurements and the matcher's reading come in; the
 * verdict and the numbers behind it come out, for the slide's record.
 */
export function checkPhotoForSlide(params: {
  slidePosition: number
  candidate: Pick<CarouselImageCandidate, 'id' | 'imageUrl' | 'sourceUrl'> & Partial<Pick<CarouselImageCandidate, 'photoFix'>> & { pageText?: string }
  score: Pick<CarouselSlideImageScore, 'totalScore' | 'entityMatch' | 'ownMaterial'> & { reasonCodes?: string[] }
  analysis: Pick<CarouselImageAnalysis, 'editorialPhoto' | 'watermarked' | 'entities' | 'depictsIdentifiablePeople'> & Partial<Pick<CarouselImageAnalysis, 'prominentPeople' | 'collage' | 'violence'>> & { unsafe?: boolean } | undefined
  measurement: CandidatePhotoMeasurement | undefined
  /** The slide's window in slide pixels; absent for a slide with no measured picture box. */
  window?: { width: number; height: number }
  requirement: (Pick<CarouselSubjectRequirement, 'kind' | 'identityEntities' | 'entityKinds' | 'protectedEntities' | 'matchNames'> & Partial<Pick<CarouselSubjectRequirement, 'storyEntities'>>) | undefined
  minScore: number
  operatorSupplied?: boolean
  /** ENG-2444 phase 2b — the slide's picture brief kind, when it has a brief. */
  briefKind?: PictureBriefKind
  /** ENG-2444 phase 2c — the brand allows game and film violence in carousel photos (default: refused). */
  allowViolence?: boolean
}): PhotoDeskPairVerdict {
  const failed: PhotoDeskCheck[] = []
  const checks: Record<string, unknown> = {}
  const m = params.measurement
  if (!m) {
    failed.push('measured')
    checks.measured = false
  } else {
    const window = params.window ?? m.window
    const size = photoFitsWindow(m, window)
    checks.size = { width: m.width, height: m.height, window, cover_scale: size.coverScale, pass: size.pass, ...(size.reason ? { reason: size.reason } : {}) }
    if (!size.pass) failed.push('size')
    // Measured at THIS slide's window size when the desk measured it there (else the largest window).
    const sharpness = m.sharpnessByWindow?.[photoWindowKey(window)] ?? m.sharpness
    const threshold = isSourceVideoStillCandidate(params.candidate) ? PHOTO_DESK_MIN_SHARPNESS_VIDEO_STILL : PHOTO_DESK_MIN_SHARPNESS
    // ENG-2445 — a photo the fix round mended is made at 2K and checked against its original: with no enlargement left
    // for the slide, its softness is the scene's own (staging dc390868: a crisp portrait before a soft stage read 33).
    // Review of #2881 — only a mend whose original was not itself too soft (`soft`), and only when the slide enlarges
    // it not at all (the raw scale: the recorded one is rounded).
    const rawCoverScale = Math.max(window.width / Math.max(1, m.width), window.height / Math.max(1, m.height))
    const mendedUnenlarged = params.candidate.photoFix !== undefined && params.candidate.photoFix.soft !== true && rawCoverScale < 1
    const sharp = sharpness >= threshold || mendedUnenlarged
    checks.sharpness = { score: sharpness, threshold, pass: sharp, window: photoWindowKey(window), ...(mendedUnenlarged ? { mended: true } : {}) }
    if (!sharp) failed.push('sharpness')
  }
  // A product's own logo or screenshot, on a match that allowed it, counts as the story's photo.
  const editorial = params.analysis?.editorialPhoto !== false || params.score.ownMaterial === true
  checks.editorial_photo = editorial
  if (!editorial) failed.push('editorial_photo')
  const watermarked = params.analysis?.watermarked === true
  checks.watermark = !watermarked
  if (watermarked) failed.push('watermark')
  const unsafe = params.analysis?.unsafe === true
  checks.unsafe = unsafe
  if (unsafe) failed.push('unsafe')
  // ENG-2444 phase 2b — a collage is refused for every slide.
  const collage = params.analysis?.collage === true
  checks.collage = collage
  if (collage) failed.push(PHOTO_IS_COLLAGE)
  // ENG-2444 phase 2c — violence, unless the brand allows it (recorded either way).
  const violence = params.analysis?.violence === true
  checks.violence = violence
  if (violence && !params.allowViolence) failed.push(PHOTO_SHOWS_VIOLENCE)
  const stock = isPaidStockUrl(params.candidate.imageUrl) || isPaidStockUrl(params.candidate.sourceUrl)
  checks.paid_stock = stock
  if (stock) failed.push('paid_stock')
  const relevant = params.score.totalScore >= params.minScore
  checks.relevance = { score: params.score.totalScore, threshold: params.minScore, pass: relevant }
  if (!relevant) failed.push('relevance')
  const person = rightPersonCheck({
    requirement: params.requirement,
    analysis: params.analysis,
    entityMatch: params.score.entityMatch,
    pageText: params.candidate.pageText,
    addresses: candidateAddresses(params.candidate),
    operatorSupplied: params.operatorSupplied,
    // ENG-1893 — only a still of the deck's own video the subject gate passed unconfirmed.
    sourceVideoFrameUnconfirmed: isSourceVideoStillCandidate(params.candidate)
      && params.score.reasonCodes?.includes(SOURCE_VIDEO_FRAME_UNCONFIRMED) === true,
    // ENG-1893 — and one the gate passed as cut at the named person's own quote (ENG-1907).
    quotedSpeakerAtThisMoment: isSourceVideoStillCandidate(params.candidate)
      && params.score.reasonCodes?.includes(QUOTED_SPEAKER_AT_THIS_MOMENT) === true,
    namedPersonPortrait: params.score.reasonCodes?.includes(NAMED_PERSON_PORTRAIT) === true,
    namedPersonPagePortrait: params.score.reasonCodes?.includes(NAMED_PERSON_PAGE_PORTRAIT) === true,
    pagePortraitInPart: params.score.reasonCodes?.includes(PAGE_NAMES_PERSON_IN_PART) === true,
    articlePageNamesPerson: params.score.reasonCodes?.includes(ARTICLE_PAGE_NAMES_PERSON) === true,
  })
  checks.right_person = person.code
  if (!person.pass) failed.push('right_person')
  // ENG-2444 phase 2b — a photo of people on a slide about something else; the deck's own video stills are its story.
  if (!isSourceVideoStillCandidate(params.candidate)
    && personOnNonPersonSlide({ requirement: params.requirement, briefKind: params.briefKind, analysis: params.analysis })) {
    checks[PERSON_ON_NON_PERSON_SLIDE] = params.briefKind
    failed.push(PERSON_ON_NON_PERSON_SLIDE)
  }
  // The operator vouched for their own photo: its checks are recorded, never used to drop it.
  const pass = params.operatorSupplied ? true : failed.length === 0
  return { slidePosition: params.slidePosition, candidateId: params.candidate.id, pass, failed, checks }
}

/**
 * The soft subject-repetition penalty (the Toyota deck: one building on four slides). After an
 * assignment, every slide beyond the first {@link PHOTO_DESK_MAX_SAME_SUBJECT} (by score) that shows
 * one subject is named with that subject; `applySubjectRepeatPenalty` then marks down every photo of
 * that subject on those slides, so a re-run prefers another photo where one scores close — and keeps
 * the same one where nothing else comes close. Empty when nothing repeats too often.
 */
export function subjectRepeatPenalties(params: {
  assignments: Array<{ slidePosition: number; candidateId: string; totalScore: number }>
  subjectOf: (candidateId: string) => string | undefined
}): Map<number, string> {
  const bySubject = new Map<string, Array<{ slidePosition: number; totalScore: number }>>()
  for (const assignment of params.assignments) {
    const subject = params.subjectOf(assignment.candidateId)
    if (!subject) continue
    bySubject.set(subject, [...(bySubject.get(subject) ?? []), assignment])
  }
  const penalised = new Map<number, string>()
  for (const [subject, rows] of bySubject) {
    if (rows.length <= PHOTO_DESK_MAX_SAME_SUBJECT) continue
    rows.sort((a, b) => b.totalScore - a.totalScore)
    for (const row of rows.slice(PHOTO_DESK_MAX_SAME_SUBJECT)) penalised.set(row.slidePosition, subject)
  }
  return penalised
}

/** The scores with {@link PHOTO_DESK_SUBJECT_REPEAT_PENALTY} taken off each penalised (slide, subject) pair. */
export function applySubjectRepeatPenalty<S extends { slidePosition: number; candidateId: string; totalScore: number }>(
  scores: S[],
  penalties: Map<number, string>,
  subjectOf: (candidateId: string) => string | undefined,
): S[] {
  if (penalties.size === 0) return scores
  return scores.map((score) => penalties.get(score.slidePosition) !== undefined
    && penalties.get(score.slidePosition) === subjectOf(score.candidateId)
    ? { ...score, totalScore: Number(Math.max(0, score.totalScore - PHOTO_DESK_SUBJECT_REPEAT_PENALTY).toFixed(4)) }
    : score)
}

/**
 * ENG-1978 — the outlet a placed photo is credited to: the search's outlet, else the cited source's
 * name (minus a "Photo:" label), else the page's site. A photo from a cited article has no search
 * outlet (prod 22c79ae2: a Reuters photo from cyprus-mail.com recorded `outlet: null`). The
 * operator's own photo gets none: it is theirs (a kept web photo is still the web photo it was).
 */
export function placedPhotoOutlet(
  candidate: Pick<CarouselImageCandidate, 'sourceUrl' | 'outlet' | 'sourceName' | 'kept'>,
  operatorSupplied = false,
): string | undefined {
  if (candidate.outlet) return candidate.outlet
  if (operatorSupplied && candidate.kept !== true) return undefined
  const named = (candidate.sourceName ?? '').replace(/\s+/g, ' ').trim().replace(/^photo\s*:\s*/i, '').trim()
  if (named) return named
  try {
    return new URL(candidate.sourceUrl).hostname.replace(/^www\./i, '') || undefined
  } catch {
    return undefined
  }
}

/** The desk's record for a photo it placed (or the operator placed): source, why, and the checks. */
export function placedPhotoRecord(params: {
  assignment: Pick<CarouselImageAssignment, 'candidateId' | 'totalScore' | 'semanticRelevance' | 'entityMatch' | 'sameEvent'> & Partial<Pick<CarouselImageAssignment, 'corroboratedBy'>>
  candidate: Pick<CarouselImageCandidate, 'sourceUrl' | 'imageUrl' | 'outlet'> & Partial<Pick<CarouselImageCandidate, 'sourceName' | 'kept'>>
  verdict: PhotoDeskPairVerdict | undefined
  operatorSupplied?: boolean
  duplicates?: string[]
  subjectRepeatPenalty?: boolean
  reusedStill?: true | 'other_moment'
}): PhotoDeskRecord {
  const { assignment, candidate, verdict } = params
  const outlet = placedPhotoOutlet(candidate, params.operatorSupplied)
  return {
    outcome: 'placed',
    candidate_id: assignment.candidateId,
    source_url: candidate.sourceUrl,
    image_url: candidate.imageUrl,
    ...(outlet ? { outlet } : {}),
    scores: {
      total: assignment.totalScore,
      semantic: assignment.semanticRelevance,
      entity: assignment.entityMatch,
      same_event: assignment.sameEvent,
    },
    checks: verdict?.checks ?? {},
    checks_passed: ALL_CHECKS.filter((check) => !verdict?.failed.includes(check)),
    ...(params.operatorSupplied ? { operator_supplied: true as const } : {}),
    ...(verdict?.failed.length ? { failed_checks: verdict.failed } : {}),
    ...(params.duplicates?.length ? { duplicates: params.duplicates } : {}),
    ...(params.subjectRepeatPenalty ? { subject_repeat_penalty: true as const } : {}),
    ...(params.reusedStill ? { reused_still: params.reusedStill } : {}),
    ...(assignment.corroboratedBy ? { corroborated_by: { candidate_id: assignment.corroboratedBy.candidateId, site: assignment.corroboratedBy.site } } : {}),
  }
}

// ───────────────────────────── running the desk ─────────────────────────────

/**
 * The most candidates the desk scores (cited + web + the free libraries). The operator's and the
 * cited sources' photos are never cut by it; the web search only looks for the slides they leave
 * uncovered. ENG-982 — 16, up from 10: with ~4 cited photos a deck had room for only ~6 found ones,
 * which the news search filled before a library photo got in (2 Oct baseline). The assignment's
 * bitmask search (`assignCarouselImages`) stays under 31 bits with the operator's photos added.
 */
export const PHOTO_DESK_MAX_CANDIDATES = 16

export interface MeasuredCandidate {
  bytes: Buffer
  measurement: CandidatePhotoMeasurement
}

/**
 * Download and measure every candidate once (size, dHash, sharpness at the deck's largest window),
 * `concurrency` at a time. A candidate that cannot be fetched or decoded is simply absent: the desk
 * then refuses it (`measured`). The bytes are kept so the chosen photo is not downloaded again.
 */
export async function measurePhotoDeskCandidates(params: {
  candidates: Array<Pick<CarouselImageCandidate, 'id' | 'imageUrl'>>
  fetchBytes: (candidate: Pick<CarouselImageCandidate, 'id' | 'imageUrl'>) => Promise<Buffer | null>
  window: { width: number; height: number }
  /** Every other window size of the deck: sharpness is measured at each (review, 1 Oct). */
  windows?: Array<{ width: number; height: number }>
  concurrency?: number
}): Promise<Map<string, MeasuredCandidate>> {
  const out = new Map<string, MeasuredCandidate>()
  let cursor = 0
  const worker = async () => {
    while (cursor < params.candidates.length) {
      const candidate = params.candidates[cursor++]
      try {
        const bytes = await params.fetchBytes(candidate)
        if (!bytes) continue
        out.set(candidate.id, { bytes, measurement: await measureCandidatePhoto(bytes, params.window, params.windows) })
      } catch {
        // Unreadable: absent, and refused as unmeasured.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(params.concurrency ?? 6, params.candidates.length) }, worker))
  return out
}

/**
 * The desk's assignment: every eligible (slide, photo) pair the matcher and the subject gate let
 * through is checked (`checkPhotoForSlide`); the pairs that pass are assigned one-to-one with
 * near-duplicate photos counted as one; then, when one subject would fill more than
 * {@link PHOTO_DESK_MAX_SAME_SUBJECT} slides, its extra pairs are marked down and the assignment
 * runs once more. Returns the assignments and a record per picture slide.
 */
export function assignWithPhotoDesk(params: {
  slides: CarouselImageMatchSlide[]
  candidates: Array<CarouselImageCandidate & { pageText?: string }>
  /** The pairs the matcher's gates (and the photo policy) admitted. */
  eligible: CarouselSlideImageScore[]
  analyses: Array<CarouselImageAnalysis>
  measurements: Map<string, CandidatePhotoMeasurement>
  windowFor: (position: number) => { width: number; height: number } | undefined
  requirements: CarouselSubjectRequirement[]
  minScore: number
  /** Candidates the operator supplied: recorded, never refused. */
  isOperatorCandidate?: (candidate: CarouselImageCandidate) => boolean
  /**
   * ENG-1841 — candidate groups that show one place or thing from a similar view (two different
   * photos of one building): each group is used once, like a near-duplicate photo.
   */
  sameScene?: string[][]
  /** ENG-2245 — the pairs the matcher scored but `eligible` left out, with why: written on a slide no photo passed. */
  screened?: ReadonlyArray<{ slidePosition: number; candidateId: string; why: string[] }>
  /** ENG-2444 phase 2b — each slide's picture brief kind, for the slides that have a brief. */
  briefKindFor?: (position: number) => PictureBriefKind | undefined
  /** ENG-2444 — every scored pair, gate-refused included: a named-person slide's refused person photos record their reading. */
  scores?: ReadonlyArray<CarouselSlideImageScore>
  /** ENG-2444 phase 2c — the brand allows game and film violence in carousel photos. */
  allowViolence?: boolean
}): {
  assignments: CarouselImageAssignment[]
  verdicts: PhotoDeskPairVerdict[]
  duplicates: Map<string, string>
  /** ENG-1841 — the same-PHOTO groups alone (`duplicates` also joins the scene groups). */
  samePhoto: Map<string, string>
  penalised: Map<number, string>
  records: Map<number, PhotoDeskRecord>
  /** ENG-2444 phase 2b — the photos refused on some slide for who they show: kept off the slides off the desk too. */
  personRefused: Map<string, PersonRefusal>
} {
  const candidateById = new Map(params.candidates.map((candidate) => [candidate.id, candidate]))
  const analysisById = new Map(params.analyses.map((analysis) => [analysis.candidateId, analysis]))
  const requirementByPosition = new Map(params.requirements.map((requirement) => [requirement.position, requirement]))
  const checked = params.eligible.map((score) => {
    const candidate = candidateById.get(score.candidateId)
    return checkPhotoForSlide({
      slidePosition: score.slidePosition,
      candidate: candidate ?? { id: score.candidateId, imageUrl: '', sourceUrl: '' },
      score,
      analysis: analysisById.get(score.candidateId),
      measurement: params.measurements.get(score.candidateId),
      window: params.windowFor(score.slidePosition),
      requirement: requirementByPosition.get(score.slidePosition),
      minScore: params.minScore,
      operatorSupplied: candidate ? params.isOperatorCandidate?.(candidate) === true : false,
      briefKind: params.briefKindFor?.(score.slidePosition),
      ...(params.allowViolence ? { allowViolence: true } : {}),
    })
  })
  // ENG-2444 phase 2b — one person check for the whole carousel: a photo refused on one slide for who it shows is
  // refused on the others, the operator's and the deck's own video stills aside.
  const personRefused = personRefusals({
    verdicts: checked,
    screened: params.screened,
    showsPerson: (candidateId) => photoShowsPerson(analysisById.get(candidateId)),
    exempt: (candidateId) => {
      const candidate = candidateById.get(candidateId)
      return !candidate || isSourceVideoStillCandidate(candidate) || params.isOperatorCandidate?.(candidate) === true
    },
  })
  const verdicts = barPersonRefusedElsewhere({ verdicts: checked, refusals: personRefused, requirementFor: (position) => requirementByPosition.get(position) })
  const verdictByPair = new Map(verdicts.map((verdict) => [`${verdict.slidePosition}:${verdict.candidateId}`, verdict]))
  const passing = params.eligible.filter((score) => verdictByPair.get(`${score.slidePosition}:${score.candidateId}`)?.pass)
  const samePhoto = duplicatePhotoGroups(params.candidates.map((candidate) => ({
    id: candidate.id,
    dhash: params.measurements.get(candidate.id)?.dhash,
    imageUrl: candidate.imageUrl,
    sourceUrl: candidate.sourceUrl,
  })))
  const duplicates = mergeSameScene(samePhoto, params.sameScene)
  const subjectOf = (candidateId: string) => photoSubjectKey(analysisById.get(candidateId))
  let assignments = assignCarouselImages(params.slides, params.candidates, passing, params.minScore, duplicates)
  // ENG-2385 — a portrait in place of an event's photo never marks down, or moves, another slide's photo.
  const penalised = subjectRepeatPenalties({ assignments: assignments.filter((assignment) => !isPortraitPlacement(assignment.reasonCodes)), subjectOf })
  if (penalised.size > 0) {
    // Soft: every pair here already passed the bar on its own merits, so the re-run takes them all
    // (threshold 0) and the penalty only reorders preference — it never drops a slide's sole
    // passing photo below the bar (review, 1 Oct).
    assignments = assignCarouselImages(params.slides, params.candidates, applySubjectRepeatPenalty(passing, penalised, subjectOf), 0, duplicates)
      // The penalty only steers the choice; the recorded score is the matcher's own.
      .map((assignment) => {
        const original = passing.find((score) => score.slidePosition === assignment.slidePosition && score.candidateId === assignment.candidateId)
        return original ? { ...assignment, totalScore: original.totalScore } : assignment
      })
  }
  // ENG-1893 (Andre, 5 Nov: "reuse a still") — a slide every photo was used up for takes a still from
  // the deck's OWN video that passed its checks for it, though another slide shows it: a real frame of
  // the story beats painted artwork. Never one the slide either side shows, while another is left;
  // never a web, library or cited photo (each of those is still used once).
  // An unused frame of a shot another slide shows (another moment) beats that slide's very frame
  // (prod 6 Nov, deck 48ac847b: slide 4 repeated slide 1's still-6 while its twin still-3 sat unused).
  const reused = new Map<number, true | 'other_moment'>()
  const groupOfAssigned = (position: number) => {
    const assignment = assignments.find((entry) => entry.slidePosition === position)
    return assignment ? duplicates.get(assignment.candidateId) ?? assignment.candidateId : undefined
  }
  for (const slide of params.slides) {
    if (assignments.some((assignment) => assignment.slidePosition === slide.position)) continue
    const beside = new Set([groupOfAssigned(slide.position - 1), groupOfAssigned(slide.position + 1)].filter((group): group is string => group !== undefined))
    const nextTo = (id: string) => beside.has(duplicates.get(id) ?? id)
    const shown = new Set(assignments.map((assignment) => assignment.candidateId))
    const pick = passing
      .filter((score) => score.slidePosition === slide.position && score.totalScore >= params.minScore)
      .filter((score) => {
        const candidate = candidateById.get(score.candidateId)
        return candidate !== undefined && isSourceVideoStillCandidate(candidate)
      })
      .sort((a, b) => Number(nextTo(a.candidateId)) - Number(nextTo(b.candidateId))
        || Number(shown.has(a.candidateId)) - Number(shown.has(b.candidateId))
        || b.totalScore - a.totalScore || a.candidateId.localeCompare(b.candidateId))[0]
    if (!pick) continue
    assignments = [...assignments, { ...pick, candidate: candidateById.get(pick.candidateId)! }]
    reused.set(slide.position, shown.has(pick.candidateId) ? true : 'other_moment')
  }
  // ENG-2402 — a photo the right-person check passed only by a short form of the name carries its hold.
  assignments = assignments.map((assignment) => (verdictByPair.get(`${assignment.slidePosition}:${assignment.candidateId}`)?.checks.right_person === PERSON_NAMED_BY_SHORT_NAME
    && !assignment.reasonCodes.includes(PERSON_NAMED_BY_SHORT_NAME)
    ? { ...assignment, reasonCodes: [...assignment.reasonCodes, PERSON_NAMED_BY_SHORT_NAME] }
    : assignment))
  const records = new Map<number, PhotoDeskRecord>()
  for (const assignment of assignments) {
    const candidate = candidateById.get(assignment.candidateId) ?? assignment.candidate
    // The same PHOTO only: a photo of the same scene is a different picture, not its copy.
    const twins = [...samePhoto.entries()]
      .filter(([id, canonical]) => id !== assignment.candidateId && canonical === (samePhoto.get(assignment.candidateId) ?? assignment.candidateId))
      .map(([id]) => id)
    records.set(assignment.slidePosition, placedPhotoRecord({
      assignment,
      candidate,
      verdict: verdictByPair.get(`${assignment.slidePosition}:${assignment.candidateId}`),
      operatorSupplied: params.isOperatorCandidate?.(candidate) === true,
      duplicates: twins,
      // A slide with no penalty is never "penalised" because its photo has no subject either.
      subjectRepeatPenalty: penalised.has(assignment.slidePosition)
        && penalised.get(assignment.slidePosition) === subjectOf(assignment.candidateId),
      reusedStill: reused.get(assignment.slidePosition),
    }))
  }
  const scoreByPair = new Map((params.scores ?? []).map((score) => [`${score.slidePosition}:${score.candidateId}`, score]))
  /** ENG-2444 — the matcher's reading of a photo of people on a named-person slide (undefined for any other). */
  const readingOf = (position: number, candidateId: string): PersonPhotoReading | undefined => {
    const analysis = analysisById.get(candidateId)
    if (requirementByPosition.get(position)?.kind !== 'named_person' || !photoShowsPerson(analysis)) return undefined
    const score = scoreByPair.get(`${position}:${candidateId}`)
    return {
      entities: analysis!.entities.slice(0, 6),
      ...(analysis!.prominentPeople !== undefined ? { prominent_people: analysis!.prominentPeople } : {}),
      identifiable_people: analysis!.depictsIdentifiablePeople,
      ...(score ? { entity_match: score.entityMatch } : {}),
      ...(score?.namedPortraitReading !== undefined ? { named_portrait: score.namedPortraitReading } : {}),
      ...(score?.namedPortrait ? { portrait_candidate: true as const } : {}),
      // Cut by code points, never inside a character (Arabic, emoji).
      ...(score?.rationale ? { rationale: Array.from(score.rationale).slice(0, 200).join('') } : {}),
    }
  }
  const withReading = <T extends object>(entry: T, position: number, candidateId: string): T & { reading?: PersonPhotoReading } => {
    const reading = readingOf(position, candidateId)
    return reading ? { ...entry, reading } : entry
  }
  for (const slide of params.slides) {
    if (records.has(slide.position)) continue
    // ENG-2444 — the photos of people first (in their order), as in `screened`: the four examples are where a refused face is looked for.
    const rejected = verdicts
      .filter((verdict) => verdict.slidePosition === slide.position && !verdict.pass)
      .map((verdict, index) => ({ verdict, index, person: readingOf(slide.position, verdict.candidateId) !== undefined }))
      .sort((a, b) => Number(b.person) - Number(a.person) || a.index - b.index)
      .map((entry) => entry.verdict)
      .slice(0, 4)
      .map((verdict) => {
        const refusedOn = verdict.failed.includes(PERSON_REFUSED_ON_ANOTHER_SLIDE) ? personRefused.get(verdict.candidateId) : undefined
        return withReading({
          candidate_id: verdict.candidateId,
          source_url: candidateById.get(verdict.candidateId)?.sourceUrl,
          failed: verdict.failed,
          ...(verdict.failed.includes('right_person') && typeof verdict.checks.right_person === 'string' ? { person_check: verdict.checks.right_person } : {}),
          ...(refusedOn ? { person_refused_on: refusedOn } : {}),
        }, slide.position, verdict.candidateId)
      })
    // ENG-2444 — the photos of people first: the four examples are where a refused face is looked for.
    const screened = (params.screened ?? []).filter((pair) => pair.slidePosition === slide.position)
      .map((pair, index) => ({ pair, index, person: readingOf(slide.position, pair.candidateId) !== undefined }))
      .sort((a, b) => Number(b.person) - Number(a.person) || a.index - b.index)
      .map((entry) => entry.pair)
    records.set(slide.position, {
      outcome: 'no_photo_passed',
      considered: verdicts.filter((verdict) => verdict.slidePosition === slide.position).length,
      rejected,
      ...(screened.length > 0
        ? {
            screened_out: screened.length,
            screened: screened.slice(0, 4).map((pair) => withReading({ candidate_id: pair.candidateId, source_url: candidateById.get(pair.candidateId)?.sourceUrl, why: pair.why }, slide.position, pair.candidateId)),
          }
        : {}),
    })
  }
  return { assignments, verdicts, duplicates, samePhoto, penalised, records, personRefused }
}

/**
 * ENG-2385 — a portrait in place of an event's photo never takes a photo from another slide. Within one deal
 * {@link assignCarouselImages} sees to it (portraits go last, on the slides and photos left). ENG-2402 (staging render
 * 8009b849: two portraits of Francis Halzen passed for slide 1, slide 2 took one, and both were held back because slide 2
 * COULD take either) — across deals, only the photos (`groupOf`) a slide dealt elsewhere does take are held back.
 */
export function withPortraitsOffPhotos<S extends { candidateId: string; reasonCodes: string[] }>(eligible: S[], groupOf: (candidateId: string) => string, takenElsewhere: ReadonlySet<string>): S[] {
  return eligible.filter((score) => !isPortraitPlacement(score.reasonCodes) || !takenElsewhere.has(groupOf(score.candidateId)))
}

/**
 * ENG-2402 — the desk's deal, then the deal of the picture slides off the desk from the photos it left. The desk deals
 * its portraits last, on the photos its other slides left; and since the slides off the desk are dealt after it, a
 * desk portrait also leaves alone every photo they would get were there no portraits (a dry run of both deals).
 */
export function dealDeskThenOthers<S extends { slidePosition: number; candidateId: string; reasonCodes: string[] }, D extends { assignments: CarouselImageAssignment[]; duplicates: Map<string, string> }>(params: {
  eligible: S[]
  deskPositions: ReadonlySet<number>
  deal: (pairs: S[]) => D
  /** Absent: every picture slide is on the desk. */
  dealOthers?: (desk: D) => CarouselImageAssignment[]
}): { desk: D; others: CarouselImageAssignment[] } {
  const isPortrait = (score: { reasonCodes: string[] }) => isPortraitPlacement(score.reasonCodes)
  const { dealOthers } = params
  const dry = dealOthers && params.eligible.some((score) => isPortrait(score) && params.deskPositions.has(score.slidePosition))
    ? params.deal(params.eligible.filter((score) => !isPortrait(score)))
    : undefined
  const groupOf = (candidateId: string) => dry?.duplicates.get(candidateId) ?? candidateId
  const takenOffDesk = dry && dealOthers
    ? new Set(dealOthers(dry).filter((assignment) => !isPortrait(assignment)).map((assignment) => groupOf(assignment.candidateId)))
    : new Set<string>()
  const desk = params.deal(withPortraitsOffPhotos(params.eligible, groupOf, takenOffDesk))
  return { desk, others: dealOthers ? dealOthers(desk) : [] }
}

/**
 * ENG-2385 — the slides these photos cover, as the search reads it: a portrait in place of an event's photo covers
 * nothing, so every round (the web, the wider one, Pexels) still looks for the event's own.
 */
export function slidesWithTheirOwnPhoto(assignments: ReadonlyArray<Pick<CarouselImageAssignment, 'slidePosition' | 'reasonCodes'>>): number[] {
  return assignments.filter((assignment) => !isPortraitPlacement(assignment.reasonCodes)).map((assignment) => assignment.slidePosition)
}

// ───────────────────────────── one photo per panel (ENG-1893) ─────────────────────────────

/**
 * ENG-1893 (staging f4e91105, 4 Nov: a 3-panel example slide got ONE real still and two painted panels)
 * — the further photos for each slide whose reference shows several photographs: `extraCount(position)`
 * of them (its panels less the main photo's), from the photos the desk already checked and PASSED for
 * that slide (`verdicts`), whose pair the subject gate let through (`gatePassed`; the matcher's gate and
 * the photo policy's relaxation, as `eligible` holds it for the main photo). The video's stills come
 * first, then the other photos, best score first. Never a copy of a photo already on the slide
 * (`samePhoto`, dHash and address), never a photo or scene another slide shows (`deckGroups`, ENG-983 /
 * ENG-1841), never the operator's own photo (it was placed where they put it). Slides are filled in
 * position order; a photo one slide takes is off every other while unused ones remain. Still short, a
 * slide reuses a video still another slide shows (Andre, 5 Nov) before its main photo repeats; with
 * nothing at all left, the main photo repeats in the panels left (Andre, 4 Nov). PURE.
 */
export function pickExtraPanelPhotos(params: {
  /** Every photo on the deck, one per slide (the operator's, the desk's, the others'). */
  assignments: Array<Pick<CarouselImageAssignment, 'slidePosition' | 'candidateId'>>
  /** How many further photos the slide at `position` can show (0 for one panel). */
  extraCount: (position: number) => number
  verdicts: PhotoDeskPairVerdict[]
  /** The pairs the subject gate (and the photo policy) admitted, with the matcher's score. */
  eligible: Array<Pick<CarouselSlideImageScore, 'slidePosition' | 'candidateId' | 'totalScore'> & { reasonCodes?: string[] }>
  samePhoto: Map<string, string>
  deckGroups: Map<string, string>
  isStill: (candidateId: string) => boolean
  /** Candidates no slide may take again (the operator's, a photo a repaint keeps). */
  excluded?: ReadonlySet<string>
  /**
   * ENG-1893 (staging 6b882550 / 5ee02f4e, 5 Nov: three decks of stills, free stills left, and no
   * slide took one, with nothing on the record to say why) — filled with each slide's ask: how many it
   * wanted, what it took, and why every other photo checked for it was passed over.
   */
  trace?: Map<number, ExtraPanelTrace>
  /**
   * ENG-1893 (Andre, 5 Nov: "other moments, same shot"; staging 72f3a426 — a podcast has ~3 camera
   * shots of its guest, each slide's main still already one of them, so every further panel repeated
   * the main still) — the second of the video's seconds a still shows. With it, a slide still short of
   * photos takes other MOMENTS of its own shot (then of another slide's), each at least
   * {@link OTHER_MOMENT_MIN_GAP_SECONDS} from every still on the slide, never a frame shown anywhere on
   * the deck. Stills of the deck's own video only: every other photo is still used once.
   */
  momentOf?: (candidateId: string) => number | undefined
}): Map<number, string[]> {
  const photoOf = (id: string) => params.samePhoto.get(id) ?? id
  const groupOf = (id: string) => params.deckGroups.get(id) ?? id
  // ENG-2385 — a portrait of the person and a photo of the event never share a slide's panels.
  const portraits = new Set(params.eligible.filter((score) => isPortraitPlacement(score.reasonCodes)).map((score) => `${score.slidePosition}:${score.candidateId}`))
  const admitted = new Map(params.eligible.map((score) => [`${score.slidePosition}:${score.candidateId}`, score.totalScore]))
  const passed = params.verdicts.filter((verdict) => verdict.pass && admitted.has(`${verdict.slidePosition}:${verdict.candidateId}`))
  /** Each slide's photo groups (its main photo, then what it took here). */
  const groupsBySlide = new Map<number, Set<string>>()
  for (const assignment of params.assignments) {
    groupsBySlide.set(assignment.slidePosition, new Set([...(groupsBySlide.get(assignment.slidePosition) ?? []), groupOf(assignment.candidateId)]))
  }
  const onAnotherSlide = (position: number, id: string) => [...groupsBySlide].some(([other, groups]) => other !== position && groups.has(groupOf(id)))
  /** Every frame on the deck: the main photos, then each further one as it is taken. */
  const shown = new Set(params.assignments.map((assignment) => assignment.candidateId))
  /** How many times each photo is on the deck (main photos, then panels as they are taken). */
  const uses = new Map<string, number>()
  for (const assignment of params.assignments) uses.set(assignment.candidateId, (uses.get(assignment.candidateId) ?? 0) + 1)
  const picks = new Map<number, string[]>()
  // ENG-2402 — a portrait's further panels are filled last, from what every other slide left.
  const portraitMain = (main: Pick<CarouselImageAssignment, 'slidePosition' | 'candidateId'>) => Number(portraits.has(`${main.slidePosition}:${main.candidateId}`))
  for (const main of [...params.assignments].sort((a, b) => portraitMain(a) - portraitMain(b) || a.slidePosition - b.slidePosition)) {
    const want = Math.max(0, params.extraCount(main.slidePosition))
    if (want === 0) continue
    const skipped: ExtraPanelTrace['skipped'] = []
    for (const verdict of params.verdicts) {
      if (verdict.slidePosition !== main.slidePosition || verdict.candidateId === main.candidateId) continue
      if (!verdict.pass) skipped.push({ id: verdict.candidateId, why: `failed:${verdict.failed.join('+')}` })
      else if (!admitted.has(`${verdict.slidePosition}:${verdict.candidateId}`)) skipped.push({ id: verdict.candidateId, why: 'not_admitted' })
      else if (portraits.has(`${verdict.slidePosition}:${verdict.candidateId}`) !== portraits.has(`${main.slidePosition}:${main.candidateId}`)) skipped.push({ id: verdict.candidateId, why: 'portrait_beside_event_photo' })
    }
    const onSlide = new Set([photoOf(main.candidateId)])
    const pool = passed
      .filter((verdict) => verdict.slidePosition === main.slidePosition && verdict.candidateId !== main.candidateId)
      .filter((verdict) => portraits.has(`${main.slidePosition}:${verdict.candidateId}`) === portraits.has(`${main.slidePosition}:${main.candidateId}`))
      .map((verdict) => ({ id: verdict.candidateId, score: admitted.get(`${verdict.slidePosition}:${verdict.candidateId}`) ?? 0 }))
      .sort((a, b) => Number(params.isStill(b.id)) - Number(params.isStill(a.id)) || b.score - a.score || a.id.localeCompare(b.id))
    const chosen: string[] = []
    const passedOver: Array<{ id: string; why: string }> = []
    const take = (id: string) => {
      chosen.push(id)
      shown.add(id)
      onSlide.add(photoOf(id))
      groupsBySlide.get(main.slidePosition)!.add(groupOf(id))
    }
    const distinct = (entries: typeof pool) => {
      for (const { id } of entries) {
        if (chosen.length >= want) { passedOver.push({ id, why: 'panels_full' }); continue }
        const why = params.excluded?.has(id) ? 'excluded'
          : onSlide.has(photoOf(id)) ? 'same_photo_on_slide'
            : onAnotherSlide(main.slidePosition, id) ? 'on_another_slide'
              : undefined
        if (why) passedOver.push({ id, why })
        else take(id)
      }
    }
    // The video's stills first, each a different photo.
    distinct(pool.filter(({ id }) => params.isStill(id)))
    // ENG-1893 (Andre, 5 Nov) — still short: other moments of the video, its own shot first, before any
    // photo from elsewhere.
    const otherMoments: string[] = []
    const momentOf = params.momentOf
    if (momentOf && chosen.length < want) {
      const onSlideMoments = () => [main.candidateId, ...chosen].map((id) => momentOf(id)).filter((at): at is number => at !== undefined)
      const sameShot = (entry: { why: string }) => (entry.why === 'same_photo_on_slide' ? 0 : 1)
      const candidates = passedOver
        .filter((entry) => entry.why === 'same_photo_on_slide' || entry.why === 'on_another_slide')
        .sort((a, b) => sameShot(a) - sameShot(b))
      for (const entry of candidates) {
        if (chosen.length >= want) break
        const at = momentOf(entry.id)
        if (at === undefined || shown.has(entry.id)) continue
        if (onSlideMoments().some((other) => Math.abs(other - at) < OTHER_MOMENT_MIN_GAP_SECONDS)) continue
        chosen.push(entry.id)
        otherMoments.push(entry.id)
        shown.add(entry.id)
      }
    }
    // Then every other photo, each a different one.
    distinct(pool.filter(({ id }) => !params.isStill(id)))
    // ENG-1893 (production 6ececd2b, 6 Nov: 8 stills for 7 three-panel slides — after slide 1 every
    // still was on another slide, so slides 2–6 dealt their OWN photo into every panel: one frame three
    // times) — still short: a real photo another slide already shows (Andre, 5 Nov: "reuse a still over
    // artwork"): a still of the deck's own video, the least-shown first, each at least
    // OTHER_MOMENT_MIN_GAP_SECONDS from every still on this slide. Never a frame already on the slide,
    // never a web photo (one place or thing stays on one slide, ENG-1841).
    const reused: string[] = []
    // ENG-1893 (production 5e161ad3, 7 Nov: 8 stills of ONE static camera shot for 7 three-panel slides —
    // every still is a dHash twin of every other, so the reuse below found nothing "different" and each
    // slide's third panel repeated its first frame) — a second pass may also reuse another slide's still
    // of the SAME shot, as another moment ("other moments, same shot", Andre, 5 Nov), when its moment is
    // known and at least OTHER_MOMENT_MIN_GAP_SECONDS from every still on the slide. Never the very
    // frame already on the slide.
    const reusedSameShot: string[] = []
    if (chosen.length < want) {
      const onSlideMoments = () => (momentOf ? [main.candidateId, ...chosen].map((id) => momentOf(id)).filter((at): at is number => at !== undefined) : [])
      const candidates = pool
        .filter(({ id }) => params.isStill(id) && id !== main.candidateId && !params.excluded?.has(id))
        .sort((a, b) => (uses.get(a.id) ?? 0) - (uses.get(b.id) ?? 0)
          || b.score - a.score
          || a.id.localeCompare(b.id))
      for (const sameShotPass of [false, true]) {
        for (const { id } of candidates) {
          if (chosen.length >= want) break
          if (chosen.includes(id)) continue
          const at = momentOf?.(id)
          const sameShot = onSlide.has(photoOf(id))
          if (sameShot && (!sameShotPass || at === undefined)) continue
          if (at !== undefined && onSlideMoments().some((other) => Math.abs(other - at) < OTHER_MOMENT_MIN_GAP_SECONDS)) continue
          take(id)
          reused.push(id)
          if (sameShot) reusedSameShot.push(id)
        }
      }
    }
    for (const id of chosen) uses.set(id, (uses.get(id) ?? 0) + 1)
    const pickedHere = new Set([...otherMoments, ...reused])
    skipped.push(...passedOver.filter((entry) => !pickedHere.has(entry.id)))
    if (chosen.length > 0) picks.set(main.slidePosition, chosen)
    params.trace?.set(main.slidePosition, {
      want,
      chosen,
      skipped,
      ...(otherMoments.length ? { other_moments: otherMoments } : {}),
      ...(reused.length ? { reused_from_other_slides: reused } : {}),
      ...(reusedSameShot.length ? { reused_same_shot: reusedSameShot } : {}),
      ...(chosen.length < want ? { short_by: want - chosen.length } : {}),
    })
  }
  return picks
}

/** ENG-1893 — two stills of one shot this close are one frame to a reader (a section's frames are 1 s apart). */
export const OTHER_MOMENT_MIN_GAP_SECONDS = 10

/** ENG-1893 — one slide's ask for further panel photos, for `render_metadata.photo_desk.extra_panels`. */
export interface ExtraPanelTrace {
  want: number
  chosen: string[]
  skipped: Array<{ id: string; why: string }>
  /** ENG-1893 — of `chosen`, the other moments of a shot already on the deck ("other moments, same shot"). */
  other_moments?: string[]
  /** ENG-1893 — of `chosen`, real photos another slide also shows (no unused photo was left). */
  reused_from_other_slides?: string[]
  /** ENG-1893 (5e161ad3) — of `reused_from_other_slides`, other moments of a shot already on this slide. */
  reused_same_shot?: string[]
  /** ENG-1893 — panels left without a photo: the stack shows fewer, larger panels instead of a repeat. */
  short_by?: number
}

// ───────────────────────────── one scene, one slide (ENG-1841) ─────────────────────────────

/**
 * ENG-1841 (staging 7e722e6e, 3 Nov: the Bursa Malaysia building from almost the same angle on slides
 * 1 and 2) — two different photos of one place or thing. The dHash groups only catch the SAME photo,
 * and the subject penalty only steers a third slide off one subject — and "Bursa Malaysia" was the
 * entity of all four photos (the building twice, its bull-statue entrance, a sign indoors), so a
 * subject key cannot tell a repeat from a fair second picture of one topic. The deck check after
 * painting could (`picture_repeats`: [1, 2]), but a real photo is never repainted. So the PHOTOS the
 * desk placed are shown to that same check before anything is painted, and a group it calls one
 * subject is used once.
 */

/** Below this much time to the render's deadline, the scene check is skipped (it takes ~20–25 s). */
export const PHOTO_DESK_SCENE_CHECK_MIN_LEFT_MS = 150_000
/** The scene check's own timeout. */
export const PHOTO_DESK_SCENE_CHECK_TIMEOUT_MS = 45_000

/** The repeat check's answer, as the desk reads it (`findRepeatedCarouselPictures`). */
export type PhotoRepeatsVerdict =
  | { status: 'checked'; repeats: Array<{ positions: number[]; subject?: string }> }
  | { status: 'unavailable'; reason: string }

export type FindPhotoRepeats = (photos: Array<{ position: number; png: Buffer }>) => Promise<PhotoRepeatsVerdict>

/** The scene check's record: what it was shown, what it found, and the slides whose photo changed. */
export type PhotoSceneCheckRecord =
  | {
      status: 'checked'
      shown: number[]
      repeats: Array<{ positions: number[]; subject?: string }>
      /** Each repeat group's candidate ids: placed once from here on (references included). Empty when kept. */
      groups: string[][]
      /** Every slide whose photo changed with the re-run, in or out of a repeat group. */
      moved: Array<{ position: number; from: string; to: string | null; scene_repeat?: PhotoSceneRepeatNote }>
      /** The repeat was left: separating it would have left a slide that may not be artwork with no photo. */
      kept?: 'no_other_photo'
    }
  | { status: 'unavailable'; shown: number[]; reason: string }
  | { status: 'skipped'; shown: number[]; reason: 'no_time_left' }

/** Each scene group joined into one assignment group (the first member's), with every copy of its members. */
export function mergeSameScene(groups: Map<string, string>, sameScene: string[][] | undefined): Map<string, string> {
  if (!sameScene?.length) return groups
  const merged = new Map(groups)
  for (const scene of sameScene) {
    const roots = new Set(scene.map((id) => merged.get(id) ?? id))
    if (roots.size < 2) continue
    const root = merged.get(scene[0]) ?? scene[0]
    for (const id of scene) if (!merged.has(id)) merged.set(id, root)
    for (const [id, group] of merged) if (roots.has(group)) merged.set(id, root)
  }
  return merged
}

/**
 * The placed photos the check is shown: every one with no recognizable person in the frame (a person on
 * two slides is the subject penalty's to judge, and a named-person slide needs that person), once two or
 * more of them are placed. One group, in slide order; empty when fewer than two, which then make no call.
 *
 * Not only the photos that share a name (the first version): staging 825a4f86 (3 Nov) put the Bursa
 * building on slides 2 and 3 again, its two photos named "Bursa Malaysia" and "Exchange Square" — one
 * place, two names — so slide 3 was never shown. Production, 27 Oct–3 Nov: 26 of 84 painted carousels
 * placed two or more photos, so the check (~25 s, ~2¢) runs on about a third of painted decks.
 */
export function suspectedSceneRepeats<A extends { slidePosition: number; candidateId: string }>(params: {
  assignments: A[]
  analyses: CarouselImageAnalysis[]
}): A[][] {
  const analysisById = new Map(params.analyses.map((analysis) => [analysis.candidateId, analysis]))
  const personFree = params.assignments
    .filter((assignment) => {
      const analysis = analysisById.get(assignment.candidateId)
      return analysis !== undefined && !analysis.depictsIdentifiablePeople
    })
    .sort((a, b) => a.slidePosition - b.slidePosition)
  return personFree.length >= 2 ? [personFree] : []
}

/**
 * Show the placed photos that may repeat one scene to the repeat check; assign again with each group
 * it finds used once (`reassign`, the desk's own assignment with `sameScene`). One check, never a
 * second: a photo the re-run places instead is left to the deck check after painting. A check that
 * cannot run, or finds nothing, leaves the assignment as it was. Never throws.
 */
export async function separateRepeatedScenes<T>(params: {
  first: T
  assignmentsOf: (result: T) => Array<{ slidePosition: number; candidateId: string }>
  reassign: (sameScene: string[][]) => T
  analyses: CarouselImageAnalysis[]
  bytesOf: (candidateId: string) => Buffer | undefined
  findRepeats: FindPhotoRepeats
  /**
   * A slide that may not go without a photo (a "no illustrations" deck's slide, which would be
   * text-only, ENG-917): a separation that leaves one with none is not made — the repeat stays.
   */
  mustKeepPhoto?: (position: number) => boolean
  /** Epoch ms the render must finish by: with too little left, the check is skipped. */
  deadlineAt?: number
  now?: () => number
}): Promise<{ result: T; record?: PhotoSceneCheckRecord }> {
  const placed = params.assignmentsOf(params.first)
  const suspects = suspectedSceneRepeats({ assignments: placed, analyses: params.analyses })
    .flat()
    .filter((assignment) => params.bytesOf(assignment.candidateId) !== undefined)
    .sort((a, b) => a.slidePosition - b.slidePosition)
  if (suspects.length < 2) return { result: params.first }
  const shown = suspects.map((assignment) => assignment.slidePosition)
  const now = params.now ?? Date.now
  if (params.deadlineAt !== undefined && params.deadlineAt - now() < PHOTO_DESK_SCENE_CHECK_MIN_LEFT_MS) {
    return { result: params.first, record: { status: 'skipped', shown, reason: 'no_time_left' } }
  }
  let verdict: PhotoRepeatsVerdict
  try {
    verdict = await params.findRepeats(suspects.map((assignment) => ({
      position: assignment.slidePosition,
      png: params.bytesOf(assignment.candidateId)!,
    })))
  } catch (error) {
    verdict = { status: 'unavailable', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }
  }
  if (verdict.status !== 'checked') return { result: params.first, record: { status: 'unavailable', shown, reason: verdict.reason } }
  const candidateAt = new Map(suspects.map((assignment) => [assignment.slidePosition, assignment.candidateId]))
  const repeats = verdict.repeats
    .map((group) => ({ ...group, positions: [...new Set(group.positions.filter((position) => candidateAt.has(position)))].sort((a, b) => a - b) }))
    .filter((group) => group.positions.length >= 2)
  if (repeats.length === 0) return { result: params.first, record: { status: 'checked', shown, repeats: [], groups: [], moved: [] } }
  const groups = repeats.map((group) => group.positions.map((position) => candidateAt.get(position)!))
  const result = params.reassign(groups)
  // Every placed slide, before and after: the re-run is the whole deck's best total, so it may move a
  // slide OUTSIDE the repeat group too (its photo taken by a group slide that lost its own; review).
  const before = new Map(placed.map((assignment) => [assignment.slidePosition, assignment.candidateId]))
  const after = new Map(params.assignmentsOf(result).map((assignment) => [assignment.slidePosition, assignment.candidateId]))
  const groupOfPosition = new Map(repeats.flatMap((group) => group.positions.map((position) => [position, group] as const)))
  const moved = [...before].flatMap(([position, from]) => {
    const to = after.get(position) ?? null
    if (to === from) return []
    const group = groupOfPosition.get(position)
    // The repeat it avoided: the group slide whose photo is still on screen (where the re-run put it).
    const photos = group ? new Set(group.positions.map((other) => candidateAt.get(other)!)) : undefined
    const keptOn = group && photos
      ? [...after].find(([other, candidateId]) => other !== position && photos.has(candidateId))?.[0]
      : undefined
    return [{
      position,
      from,
      to,
      ...(group && keptOn !== undefined && !(to !== null && photos?.has(to))
        ? { scene_repeat: { of: keptOn, avoided: from, ...(group.subject ? { subject: group.subject } : {}) } }
        : {}),
    }]
  })
  if (moved.some((move) => move.to === null && params.mustKeepPhoto?.(move.position))) {
    return { result: params.first, record: { status: 'checked', shown, repeats, groups: [], moved: [], kept: 'no_other_photo' } }
  }
  return { result, record: { status: 'checked', shown, repeats, groups, moved } }
}
