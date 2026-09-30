import { refToken } from '@/lib/ai/seedance-prompt-kit'

/** The one camera move in a pack shot. */
export const PRODUCT_HERO_MOVES = ['slow push-in', 'slow orbit', 'locked macro'] as const
export type ProductHeroMove = (typeof PRODUCT_HERO_MOVES)[number]

export type ProductHeroRatio = '9:16' | '1:1'

/** One shot, shown before any video spend. The person can edit the four choices. */
export type ProductHeroPlan = {
  productName: string
  /** Marks the photo must keep: color, material, shape. */
  marks: string[]
  surface: string
  light: string
  cameraMove: ProductHeroMove
  /** A hand may enter to place the product, then leave. */
  hand: boolean
  ratio: ProductHeroRatio
  durationSeconds: number
  prompt: string
}

export type ProductHeroEdits = Partial<
  Pick<ProductHeroPlan, 'productName' | 'surface' | 'light' | 'cameraMove' | 'hand' | 'ratio'>
>

const DURATION_SECONDS = 5

type Family = {
  test: RegExp
  surface: string
  cameraMove: ProductHeroMove
}

/** Surface and the one move, from what the page says the product is. */
const FAMILIES: Family[] = [
  { test: /sunglass|eyewear|\bglasses\b/i, surface: 'dark velvet', cameraMove: 'slow orbit' },
  { test: /perfume|cologne|\bbottle\b/i, surface: 'dark marble', cameraMove: 'slow push-in' },
  { test: /sneakers?|\bshoes?\b/i, surface: 'a low box', cameraMove: 'slow push-in' },
  { test: /\b(?:shirts?|sweatshirts?|hoodies?|knits?|garments?|dresses?)\b/i, surface: 'a low plinth', cameraMove: 'slow push-in' },
]

const GENERIC_FAMILY: Omit<Family, 'test'> = {
  surface: 'a dark studio surface',
  cameraMove: 'slow push-in',
}

const DEFAULT_LIGHT = 'One light from the upper left'

const MARK_LABELS = ['frame shape', 'color', 'lens color', 'lens type', 'material', 'frame material', 'frame color']

function familyFor(pageText: string): Omit<Family, 'test'> {
  return FAMILIES.find((family) => family.test.test(pageText)) ?? GENERIC_FAMILY
}

function productNameFrom(pageText: string, productName?: string): string {
  const given = productName?.replace(/\s+/g, ' ').trim()
  if (given) return given.slice(0, 140)
  const line = pageText.split('\n').map((row) => row.trim()).find(Boolean)
  return (line || 'the product').slice(0, 140)
}

/** Pull the short facts the page already states. Skip prices and shop chrome. */
export function marksFromPage(pageText: string): string[] {
  const marks: string[] = []
  for (const label of MARK_LABELS) {
    const match = pageText.match(new RegExp(`${label}\\s*[:|]\\s*([^\\n•|]{2,40})`, 'i'))
    if (!match) continue
    const value = match[1].replace(/\s+/g, ' ').trim()
    if (!value || /price|review|stock/i.test(value)) continue
    marks.push(`${label}: ${value}`)
  }
  return marks.slice(0, 6)
}

function capitalize(sentence: string): string {
  const trimmed = sentence.trim()
  if (!trimmed) return trimmed
  return trimmed.replace(/^./, (letter) => letter.toUpperCase())
}

export function writeProductHeroPrompt(plan: Omit<ProductHeroPlan, 'prompt'>): string {
  const image = refToken('Image', 1)
  const shape = plan.ratio === '1:1' ? 'Square 1:1' : 'Vertical 9:16'
  const markLine = plan.marks.length > 0 ? plan.marks.join('. ') : 'the shape and colors in the photo'
  const handLine = plan.hand ? 'A hand enters to place the product, then leaves. ' : ''
  const handBan = plan.hand ? '' : ' No hands.'
  const surface = plan.surface.trim() || 'the surface'
  const light = (capitalize(plan.light) || DEFAULT_LIGHT).replace(/\.$/, '')
  return [
    `${shape}, ${plan.durationSeconds} seconds, product hero, not a phone vlog.`,
    `${image} (${plan.productName}) is the product. Copy ${markLine}. Keep the exact packaging, label, colors, and proportions.`,
    `One product stays in frame on ${surface}. ${light}.`,
    `0–${plan.durationSeconds}s: one ${plan.cameraMove}. ${handLine}The product stays centered and in contact with the surface.`,
    `No speech. No subtitles. No background music. No face.${handBan} No floating product. No extra logos. No second copy.`,
  ].join('\n\n')
}

/** Pack-shot template used when the product page cannot be read. */
export function starterProductHeroPlan(): ProductHeroPlan {
  const plan: Omit<ProductHeroPlan, 'prompt'> = {
    productName: 'the product',
    marks: [],
    surface: GENERIC_FAMILY.surface,
    light: DEFAULT_LIGHT,
    cameraMove: GENERIC_FAMILY.cameraMove,
    hand: false,
    ratio: '9:16',
    durationSeconds: DURATION_SECONDS,
  }
  return { ...plan, prompt: writeProductHeroPrompt(plan) }
}

/** Apply an edit and rebuild the prompt. Duration stays one 5 second slice. */
export function applyProductHeroEdits(plan: ProductHeroPlan, edits: ProductHeroEdits): ProductHeroPlan {
  const next: Omit<ProductHeroPlan, 'prompt'> = {
    productName: edits.productName !== undefined ? edits.productName : plan.productName,
    marks: plan.marks,
    surface: edits.surface !== undefined ? edits.surface : plan.surface,
    light: edits.light !== undefined ? edits.light : plan.light,
    cameraMove: edits.cameraMove ?? plan.cameraMove,
    hand: edits.hand ?? plan.hand,
    ratio: edits.ratio ?? plan.ratio,
    durationSeconds: DURATION_SECONDS,
  }
  return { ...next, prompt: writeProductHeroPrompt(next) }
}

/**
 * Page text in, one pack-shot plan out. No network and no credits.
 * Returns an error string when the page has nothing to plan from.
 */
export function planProductHero(input: { pageText: string; productName?: string }): ProductHeroPlan | { error: string } {
  const pageText = input.pageText?.trim() ?? ''
  if (pageText.length < 20) return { error: 'This page could not be read.' }
  const family = familyFor(pageText)
  const draft: Omit<ProductHeroPlan, 'prompt'> = {
    productName: productNameFrom(pageText, input.productName),
    marks: marksFromPage(pageText),
    surface: family.surface,
    light: DEFAULT_LIGHT,
    cameraMove: family.cameraMove,
    hand: false,
    ratio: '9:16',
    durationSeconds: DURATION_SECONDS,
  }
  return { ...draft, prompt: writeProductHeroPrompt(draft) }
}
