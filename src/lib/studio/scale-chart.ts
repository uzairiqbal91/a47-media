/**
 * ENG-1191 — the Scale chart block: one GPT Image 2.5 Sunburst image that draws the person and the
 * product at their real sizes, so the video model keeps the product true to life. Pure and browser-safe.
 *
 * The poses and wording come from the ENG-1165 tests (2026-10-09). The image model gets sizes right
 * when the product touches the person or stands next to a clear body landmark. AI-drawn rulers and
 * tick marks are always wrong, so the prompt never names them.
 *
 * Model (Ken, 2026-10-11): Sunburst replaced Seedream 5.0 Pro after the ENG-1165 re-test. Sunburst kept
 * 15 of 15 images within about 15%; Seedream drew products standing apart from the person up to 50% too big.
 */

import { productSizeFromOptions, type ProductSize } from '@/lib/studio/product-size'

/** Catalog ids of the "Keep it consistent" blocks. Character lock (ENG-1190) lives in `character-lock.ts`. */
export const SCALE_CHART_CATALOG_ID = 'image-scale-chart'
export const CHARACTER_LOCK_CATALOG_ID = 'image-character-lock'

/** Two takes per Run; the user keeps one (ENG-1165: results vary about ±15% between runs). */
export const SCALE_CHART_TAKES = 2

/** The image model that draws the chart, at medium quality (ENG-1165). */
export const SCALE_CHART_MODEL = 'gpt-image-2.5-sunburst'
export const SCALE_CHART_QUALITY = 'medium'

export type ScaleChartPose = 'floor' | 'worn' | 'held'

export const SCALE_CHART_POSES: readonly ScaleChartPose[] = ['floor', 'worn', 'held']

export const SCALE_CHART_POSE_LABEL: Record<ScaleChartPose, string> = {
  floor: 'Floor: full body, side by side',
  worn: 'Worn: person wearing it',
  held: 'Held: close-up, next to the ear',
}

export const DEFAULT_PERSON_HEIGHT_CM = 175

/** Products at least this tall stand on the floor next to the person. */
const FLOOR_MIN_CM = 40

/** Bags and clothing are worn whatever their size: the body is the ruler. */
const WORN_RE =
  /\b(back ?packs?|rucksacks?|knapsacks?|bags?|handbags?|totes?|purses?|satchels?|duffels?|jackets?|coats?|hoodies?|sweaters?|jumpers?|vests?|gilets?|hats?|caps?|beanies?|helmets?|scarf|scarves)\b/i

/** Bags carried on the back or shoulder: the top sits at the shoulders. */
const BACK_RE = /\b(back ?packs?|rucksacks?|knapsacks?|bags?|duffels?|satchels?)\b/i

export type ScaleChartSpec = {
  productName: string
  size: ProductSize
  pose: ScaleChartPose
  personHeightCm: number
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

/** The tallest side we know. Width or depth stands in when the page gave no height. */
function mainCm(size: ProductSize): number | null {
  return size.heightCm ?? size.widthCm ?? size.depthCm
}

/** Pick the pose by how the product is used, then by its size. The user can change it. */
export function pickScaleChartPose(productName: string, size: ProductSize | null): ScaleChartPose {
  if (WORN_RE.test(productName)) return 'worn'
  const cm = size ? mainCm(size) : null
  if (cm !== null && cm >= FLOOR_MIN_CM) return 'floor'
  // Under ~15 cm is the tested held case. 15–40 cm is untested; held is the closer fit.
  return 'held'
}

/** Standing heights as a share of body height, low to high. */
const STANDING_LANDMARKS: Array<{ at: number; name: string }> = [
  { at: 0.15, name: 'the middle of their shins' },
  { at: 0.28, name: 'their knees' },
  { at: 0.4, name: 'the middle of their thighs' },
  { at: 0.52, name: 'their hips' },
  { at: 0.6, name: 'their belt' },
  { at: 0.72, name: 'the middle of their chest' },
  { at: 0.82, name: 'their shoulders' },
  { at: 0.93, name: 'their chin' },
  { at: 1, name: 'the top of their head' },
]

const SHOULDER_SHARE = 0.82

/** "level with their knees", "just above their belt", "between their hips and their belt". */
function standingLandmark(share: number): string {
  if (share > 1.03) return 'taller than the person'
  let nearest = STANDING_LANDMARKS[0]
  for (const mark of STANDING_LANDMARKS) {
    if (Math.abs(mark.at - share) < Math.abs(nearest.at - share)) nearest = mark
  }
  const gap = share - nearest.at
  if (Math.abs(gap) <= 0.03) return `level with ${nearest.name}`
  if (share < STANDING_LANDMARKS[0].at) return `below ${STANDING_LANDMARKS[0].name}`
  return gap > 0 ? `just above ${nearest.name}` : `just below ${nearest.name}`
}

/** Small things are measured against the head: ear about 6.5 cm, face and hand about 19 cm. */
const EAR_CM = 6.5
const FACE_CM = 19
/** Under this, the tested "small, pinched between the fingers" wording fits (ENG-1165 bottle). */
const SMALL_HELD_CM = 15

function heldLandmark(cm: number): string {
  const ear = cm / EAR_CM
  if (ear < 0.85) return 'shorter than their ear'
  if (ear <= 1.05) return 'about as tall as their ear'
  if (ear <= 1.35) return 'only slightly taller than their ear'
  const face = cm / FACE_CM
  if (face < 0.6) return 'clearly taller than their ear but well under half the height of their face'
  if (face <= 0.9) return 'a bit shorter than their face'
  if (face <= 1.1) return 'about as tall as their face'
  return 'taller than their face'
}

/** The body landmark the product is tied to. Used by the image prompt and the video reference line. */
export function scaleChartLandmark(spec: ScaleChartSpec): string | null {
  const cm = mainCm(spec.size)
  if (cm === null) return null
  if (spec.pose === 'held') return heldLandmark(cm)
  if (spec.pose === 'worn') {
    if (!BACK_RE.test(spec.productName)) return null
    const bottom = SHOULDER_SHARE - cm / spec.personHeightCm
    return `its top level with their shoulders and its bottom ${standingLandmark(bottom)}`
  }
  return `its top ${standingLandmark(cm / spec.personHeightCm)}`
}

/** "70 cm tall, 90 cm wide and 48 cm deep". Only the known sides. */
export function sizePhrase(size: ProductSize): string | null {
  const parts = [
    size.heightCm !== null ? `${size.heightCm} cm tall` : null,
    size.widthCm !== null ? `${size.widthCm} cm wide` : null,
    size.depthCm !== null ? `${size.depthCm} cm deep` : null,
  ].filter((part): part is string => part !== null)
  if (!parts.length) return null
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

/** Keeps the model from stretching a squat product tall, the bug the bottle test hit. */
function shapeLine(name: string, size: ProductSize): string {
  const { heightCm: h, widthCm: w } = size
  if (h === null || w === null) return `Keep the ${name}'s real proportions; do not stretch it.`
  const ratio = h / w
  if (ratio >= 0.88 && ratio <= 1.12) return `The ${name} is about as tall as it is wide; do not stretch it taller.`
  if (ratio > 1) return `The ${name} is about ${round1(ratio)} times as tall as it is wide; do not stretch it.`
  return `The ${name} is about ${round1(1 / ratio)} times as wide as it is tall; do not stretch it.`
}

function percentOf(cm: number, personCm: number): number {
  return Math.round((cm / personCm) * 100)
}

/** How wide the product is next to the person, in words. */
function widthPhrase(name: string, widthCm: number | null, personCm: number): string | null {
  if (widthCm === null) return null
  const share = widthCm / personCm
  const words =
    share < 0.2 ? 'much narrower than the person is tall'
      : share < 0.4 ? 'about a third as wide as the person is tall'
        : share < 0.6 ? 'about half as wide as the person is tall'
          : share < 0.85 ? 'about three quarters as wide as the person is tall'
            : 'about as wide as the person is tall'
  return `the ${name} is ${words}`
}

const REFS = (name: string) =>
  `Use the person from image 1 (same face, same skin tone, same hair, same outfit) and the ${name} from image 2 (same shape, colours and details). Ignore any props, logos, watermarks or text in image 2.`

const CLOSING = 'No text, no labels, no lines or markings anywhere in the image. Photorealistic, even soft lighting.'

/**
 * The prompt for one Scale chart. Image 1 is the person, image 2 is the product.
 * Returns null without a product size: a chart with a guessed size is worse than none.
 */
export function buildScaleChartPrompt(spec: ScaleChartSpec): string | null {
  const name = spec.productName.trim() || 'product'
  const dims = sizePhrase(spec.size)
  const cm = mainCm(spec.size)
  if (!dims || cm === null) return null
  const person = spec.personHeightCm
  const shape = shapeLine(name, spec.size)

  if (spec.pose === 'floor') {
    const width = widthPhrase(name, spec.size.widthCm, person)
    return [
      'Size comparison photo.',
      REFS(name),
      `Plain light grey studio background, straight-on camera at waist height with no perspective distortion, both standing on one shared floor line, the person on the left facing the camera, the ${name} on the right shown front-on.`,
      `True scale: the person is ${person} cm tall. The ${name} is ${dims}, so its top is at ${percentOf(cm, person)}% of the person's height, ${standingLandmark(cm / person)}${width ? `, and ${width}` : ''}.`,
      shape,
      CLOSING,
    ].join(' ')
  }

  const landmark = scaleChartLandmark({ ...spec, productName: name })
  if (spec.pose === 'worn') {
    return [
      `Three-quarter ${BACK_RE.test(name) ? 'back ' : ''}view photo, full body, plain light grey studio background, camera at chest height with no perspective distortion.`,
      REFS(name),
      `The person is wearing the ${name} the normal way, and all of it is visible.`,
      `True scale: the person is ${person} cm tall. The ${name} is ${dims}, about ${percentOf(cm, person)}% of the person's height${landmark ? `, ${landmark}` : ''}.`,
      shape,
      `Keep it exactly this size; do not enlarge it.`,
      CLOSING,
    ].join(' ')
  }

  const small = cm < SMALL_HELD_CM
  return [
    'Close-up portrait, head and shoulders, plain light grey studio background, camera straight on at face height.',
    REFS(name),
    small ? `This is a small ${name}: ${dims}.` : `The ${name} is ${dims}.`,
    `The person holds the ${name} upright in one hand, ${small ? 'pinched between thumb and index finger' : 'fingers wrapped around it'}, right next to their ear at the same distance from the camera as their face, front facing the camera.`,
    `Scale anchors: the whole ${name} is ${landmark ?? 'measured against their face'} (ear about ${EAR_CM} cm, face about ${FACE_CM} cm, product ${cm} cm)${small ? '; their fingers look large next to it' : ''}.`,
    shape,
    CLOSING,
  ].join(' ')
}

// ── Block options ────────────────────────────────────────────────────────────

type NodeOptions = Record<string, string | number | boolean>

export function isScaleChartPose(value: unknown): value is ScaleChartPose {
  return typeof value === 'string' && (SCALE_CHART_POSES as readonly string[]).includes(value)
}

function positiveNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

/**
 * What the chart will draw: its own settings first, then the wired product block's size (ENG-1188).
 * The pose is auto-picked unless the user chose one.
 */
export function resolveScaleChartSpec(
  options: NodeOptions | undefined,
  productOptions: NodeOptions | undefined,
): ScaleChartSpec | null {
  const size = productSizeFromOptions(options) ?? productSizeFromOptions(productOptions)
  if (!size) return null
  const productName =
    (typeof options?.productName === 'string' && options.productName.trim()) ||
    (typeof productOptions?.productName === 'string' && productOptions.productName.trim()) ||
    'product'
  const pose = isScaleChartPose(options?.pose) ? options.pose : pickScaleChartPose(productName, size)
  const personHeightCm = positiveNumber(options?.personHeightCm) ?? DEFAULT_PERSON_HEIGHT_CM
  return { productName, size, pose, personHeightCm }
}

/**
 * ENG-1191 AC10 — the video prompt line for a Scale chart wired into a video block, from the chart's
 * own saved settings. Image numbers follow the order references are sent.
 */
export function scaleChartReferenceLine(imageNumber: number, options: NodeOptions | undefined): string | null {
  const spec = resolveScaleChartSpec(options, undefined)
  if (!spec) return null
  const cm = mainCm(spec.size)
  if (cm === null) return null
  const axis = spec.size.heightCm !== null ? 'tall' : spec.size.widthCm !== null ? 'wide' : 'deep'
  const landmark = scaleChartLandmark(spec)
  const tie = landmark ? `, ${landmark}` : ''
  return `@Image ${imageNumber} is the size reference: the ${spec.productName} is ${cm} cm ${axis}${tie}. Keep it exactly this size; do not enlarge it.`
}

/** ENG-1191 AC10 — the line for a Character lock sheet (ENG-1190). */
export function characterLockReferenceLine(imageNumber: number): string {
  return `@Image ${imageNumber} is the character sheet: keep this character's face, body, colours and outfit the same.`
}

/**
 * The reference line for one image sent to a video block, built from its source block. Plain uploads
 * get none. This replaces the ENG-1194 product size line, so a video prompt never has two size lines.
 */
export function consistencyReferenceLine(
  imageNumber: number,
  source: { catalogId: string | null; options: NodeOptions | undefined } | undefined,
): string | null {
  if (source?.catalogId === SCALE_CHART_CATALOG_ID) return scaleChartReferenceLine(imageNumber, source.options)
  if (source?.catalogId === CHARACTER_LOCK_CATALOG_ID) return characterLockReferenceLine(imageNumber)
  return null
}
