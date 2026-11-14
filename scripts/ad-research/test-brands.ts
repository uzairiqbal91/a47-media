/**
 * ENG-1947 — the 3 Week 45 test brands, as the staging setup script writes them.
 *
 * Pure: fixture JSON in, the rows the app's own brand setup would write out. The runner
 * (`setup-test-brands.ts`) does the database and image work.
 */
import type { BrandColors } from '../../src/types/brand-kit'

export type TestBrandFixture = {
  name: string
  hasSavedLook: boolean
  colors: { background: string; foreground: string; accent: string; surface: string | null }
  fonts: { heading: string | null; body: string | null }
  lookName: string | null
  tone: string | null
}

export type TestBrandSpec = {
  fixtureFile: string
  slug: string
  category: 'coffee' | 'sneakers' | 'skincare'
  productPrompt: string
}

/** The 3 brands for the 9 test videos. The slug is the "already made" key (unique on staging). */
export const WEEK45_TEST_BRANDS: readonly TestBrandSpec[] = [
  {
    fixtureFile: 'ember-roast-coffee.json',
    slug: 'w45-test-ember-roast',
    category: 'coffee',
    productPrompt:
      'Studio product photo of one matte near-black 12 oz coffee bag with a fold-over top, standing upright. '
      + 'A small ember-orange label reads "EMBER ROAST". Dark slate surface, a few roasted beans, warm low-key light. '
      + 'The bag fills the middle of the frame. No other text, no people, no hands.',
  },
  {
    fixtureFile: 'stride-sneakers.json',
    slug: 'w45-test-stride',
    category: 'sneakers',
    productPrompt:
      'Studio product photo of one low-top everyday sneaker in off-white knit with an earthy green heel tab '
      + 'and a small "STRIDE" wordmark on the tongue. Side view on a warm light-grey floor, soft daylight. '
      + 'The shoe fills the middle of the frame. No other text, no people, no feet.',
  },
  {
    fixtureFile: 'lumen-dew.json',
    slug: 'w45-test-lumen-dew',
    category: 'skincare',
    productPrompt:
      'Studio product photo of one frosted glass serum bottle with a dropper cap, about 30 ml, standing upright. '
      + 'A small terracotta label reads "LUMEN DEW". Warm blush-beige background, soft natural window light. '
      + 'The bottle fills the middle of the frame. No other text, no people, no hands.',
  },
]

/** GPT Image 2.5 Flare, medium, portrait: the ticket's "about $0.06 each". */
export const PRODUCT_IMAGE = { model: 'gpt-image-2.5-flare', quality: 'medium', shape: '9:16' } as const

/** Marks the brand kit picture as this script's, so a second run finds it. */
export const PRODUCT_CAPTION_PREFIX = 'ENG-1947 product image'

/** "Ember Roast (Week 45 coffee test brand)" → "Ember Roast". */
export function workspaceNameOf(fixture: TestBrandFixture): string {
  return fixture.name.replace(/\s*\(.*\)\s*$/, '').trim() || fixture.name.trim()
}

/**
 * The kit's `colors`, keyed the way `resolveCarouselTheme` reads a kit with no learned palette:
 * background, text (foreground), secondary (surface) and accent (primary as its fallback).
 */
export function brandColorsOf(fixture: TestBrandFixture): BrandColors {
  const { background, foreground, accent, surface } = fixture.colors
  return {
    primary: accent,
    secondary: surface ?? background,
    accent,
    background,
    text: foreground,
  }
}

const WEIGHT_WORDS = /\s+(thin|extralight|light|regular|medium|semibold|bold|extrabold|black|heavy)$/i

/** "Inter Black" → "Inter". The font catalog holds families; the weight is picked at render time. */
export function fontFamilyOf(name: string | null): string | null {
  if (!name) return null
  const family = name.trim().replace(WEIGHT_WORDS, '').trim()
  return family || null
}

/** Re-runs replay the same image: the image route's own idempotency key. */
export function productImageIdempotencyKey(slug: string): string {
  return `eng-1947:${slug}:product:v1`
}

export function productCaption(imageGenerationId: string): string {
  return `${PRODUCT_CAPTION_PREFIX} ${imageGenerationId}`
}

/** The library image id this script saved, read back from the brand kit picture's caption. */
export function imageIdFromCaption(caption: string | null | undefined): string | null {
  if (!caption?.startsWith(PRODUCT_CAPTION_PREFIX)) return null
  const id = caption.slice(PRODUCT_CAPTION_PREFIX.length).trim()
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : null
}

/** Only ever the staging project. */
export const STAGING_PROJECT_REF = 'tizwxetsanhgrwuzldim'

/** ENG-1943 — the production project, reachable only through `save-test-video.ts --production`. */
export const PRODUCTION_PROJECT_REF = 'cfsktcwxalknmohpuocg'

export function assertStagingUrl(url: string | undefined): string {
  if (!url) throw new Error('NEXT_PUBLIC_SUPABASE_URL is not set.')
  if (new URL(url).hostname !== `${STAGING_PROJECT_REF}.supabase.co`) {
    throw new Error(`Refusing to run: ${new URL(url).hostname} is not the staging project.`)
  }
  return url
}

/**
 * ENG-1943 (Andre's "OK B", 12 Nov): staging by default; production only when the caller passed
 * `--production`, and then only the production project. Any other project is refused either way.
 */
export function assertSaveTargetUrl(url: string | undefined, production: boolean): string {
  if (!production) return assertStagingUrl(url)
  if (!url) throw new Error('NEXT_PUBLIC_SUPABASE_URL is not set.')
  if (new URL(url).hostname !== `${PRODUCTION_PROJECT_REF}.supabase.co`) {
    throw new Error(`Refusing to run: --production was passed but ${new URL(url).hostname} is not the production project.`)
  }
  return url
}
