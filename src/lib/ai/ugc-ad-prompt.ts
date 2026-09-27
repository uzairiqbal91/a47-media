/**
 * Locked UGC ad prompt for Seedance 2.5.
 * Same block order every time. The product, person, room, and lines change.
 * Image 1 is the character sheet. Image 2 is the product photo.
 */

export const UGC_AD_DURATION_MIN = 8
export const UGC_AD_DURATION_MAX = 15

export const UGC_CAMERA_HABITS =
  'Natural hand shake, crooked framing, delayed autofocus, one clumsy push-in, imperfect jump feel; camera never visible.'

export const UGC_TEXTURE =
  'Soft phone texture, faint grain, bloomed practical light, fluctuating auto-exposure, muted contrast, realistic skin.'

export const UGC_AD_BANS = [
  'No subtitles.',
  'No background music.',
  'No second person.',
  'No studio lighting.',
  'No floating product.',
  'No beauty filter.',
] as const

export interface UgcAdSlice {
  startSec: number
  endSec: number
  camera: string
  action: string
  line: string
  emotion: string
  tone: string
  pace: string
}

export interface UgcAdPromptInput {
  durationSec: number
  personName: string
  whyFilming: string
  tone: string
  personCard: string
  room: string
  productName: string
  slices: readonly UgcAdSlice[]
}

export function clampUgcDuration(durationSec: number): number {
  const rounded = Math.round(durationSec)
  if (!Number.isFinite(rounded)) return 12
  return Math.min(UGC_AD_DURATION_MAX, Math.max(UGC_AD_DURATION_MIN, rounded))
}

function article(emotion: string): 'an' | 'a' {
  return /^[aeiou]/i.test(emotion.trim()) ? 'an' : 'a'
}

function sentence(value: string): string {
  const trimmed = value.replace(/\s+/g, ' ').trim()
  if (!trimmed) return ''
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

/** Seedance prompt in the locked UGC order. Empty variable fields are omitted, constants stay. */
export function buildUgcAdPrompt(input: UgcAdPromptInput): string {
  const duration = clampUgcDuration(input.durationSec)
  const name = input.personName.replace(/\s+/g, ' ').trim() || 'the person'
  const product = input.productName.replace(/\s+/g, ' ').trim() || 'the product'
  const blocks = [
    `Vertical 9:16, exactly ${duration} seconds. Authentic phone UGC filmed by ${name}. ${sentence(input.whyFilming)} ${UGC_CAMERA_HABITS}`,
    `${UGC_TEXTURE} ${sentence(input.tone)}`,
    `${name}: ${sentence(input.personCard)} Same face and clothes in every moment.`,
    `@Image 1 (${name}, the character sheet) supplies their face and clothes. Use the person on that sheet. Do not read the small labels or the grid.`,
    `@Image 2 (${product}) supplies the product. Keep its exact packaging, label, colors, and proportions.`,
    sentence(input.room) ? `Environment: ${sentence(input.room)}` : '',
    ...input.slices.map(slice => {
      const start = Math.max(0, Math.round(slice.startSec))
      const end = Math.max(start + 1, Math.round(slice.endSec))
      const spoken = slice.line.replace(/\s+/g, ' ').trim().replace(/^["']|["']$/g, '')
      return [
        `${start}-${end}s: ${sentence(slice.camera)} ${sentence(slice.action)}`,
        `In ${article(slice.emotion)} ${slice.emotion.replace(/\s+/g, ' ').trim() || 'plain'} state, with a ${slice.tone.replace(/\s+/g, ' ').trim() || 'natural'} tone and a ${slice.pace.replace(/\s+/g, ' ').trim() || 'natural'} pace, they say: "${spoken}".`,
      ].join(' ')
    }),
    ['Quiet room only.', ...UGC_AD_BANS].join(' '),
  ]
  return blocks.filter(Boolean).join(' ')
}
