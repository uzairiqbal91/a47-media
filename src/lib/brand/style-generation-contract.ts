/**
 * ENG-1543 — the data contract Brand Setup → Styles reads and writes (ENG-1544).
 *
 * Screens import these types. The round lives in `brand_style_generations` / `brand_style_variations`
 * (ENG-1540). Stage and the reading lists live on the round's `inputs`. Each set's slide progress
 * lives on that variation's `paint_state` (migration 20261023_01) so five painters can write at once.
 * Slide files are the variation's `preview_paths`, chosen before painting and never rewritten.
 */
import { z } from 'zod'

export const STYLE_LETTERS = ['A', 'B', 'C', 'D', 'E'] as const
export type StyleLetter = (typeof STYLE_LETTERS)[number]

export const STYLE_STAGES = ['reading', 'awaiting_approval', 'painting', 'done'] as const
export type StyleStage = (typeof STYLE_STAGES)[number]

export const STYLE_SET_STATUSES = ['queued', 'painting', 'ready', 'failed'] as const
export type StyleSetStatus = (typeof STYLE_SET_STATUSES)[number]

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const uuid = z.string().regex(UUID)

export const styleGenerationSourceSchema = z.object({
  referenceSetId: uuid.optional(),
  assetIds: z.array(uuid).max(12).optional(),
  instagramPostUrl: z.string().trim().min(1).max(500).optional(),
}).refine(
  (source) => Boolean(source.referenceSetId || source.assetIds?.length || source.instagramPostUrl),
  { message: 'Choose an example first.' },
)

export const startStyleGenerationBodySchema = z.object({
  kind: z.literal('image_carousel'),
  mode: z.enum(['make_it_mine', 'use_as_is']),
  source: styleGenerationSourceSchema,
  /** Staff only, and only when the client's usage is used up. Passed through to the existing hold. */
  runOnA47: z.boolean().optional(),
})
export type StartStyleGenerationBody = z.infer<typeof startStyleGenerationBodySchema>

export const approveStyleReadingBodySchema = z.object({
  keep: z.array(z.string().trim().min(1).max(80)).max(120),
  leaveOut: z.array(z.string().trim().min(1).max(80)).max(120),
})

export const adoptStyleVariationBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  useNow: z.boolean().optional(),
})

const boxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
})

export const styleReadingItemSchema = z.object({
  id: z.string(),
  text: z.string(),
  checked: z.boolean(),
})

export const styleLeaveOutItemSchema = styleReadingItemSchema.extend({
  why: z.string(),
})

export const styleGenerationInputsSchema = z.object({
  version: z.literal(1),
  mode: z.literal('make_it_mine'),
  kind: z.literal('image_carousel'),
  stage: z.enum(STYLE_STAGES),
  /** Set when the person approves the reading. The painter starts only after this. */
  approved: z.boolean().default(false),
  source: z.object({
    referenceSetId: z.string().nullable().optional(),
    assetIds: z.array(z.string()).optional(),
    instagramPostUrl: z.string().nullable().optional(),
  }),
  reference: z.object({
    name: z.string(),
    origin: z.string(),
    slides: z.array(z.object({ assetId: z.string(), path: z.string() })),
  }).nullable(),
  brand: z.object({
    colours: z.array(z.string()),
    headingFont: z.string(),
    bodyFont: z.string(),
    headingCatalogId: z.string(),
    bodyCatalogId: z.string(),
    lookInWords: z.string(),
    palette: z.object({ background: z.string(), foreground: z.string(), accent: z.string() }),
    logoPath: z.string().nullable(),
    logoPlacement: z.unknown().nullable(),
  }).nullable(),
  story: z.object({
    contentOutputId: z.string(),
    title: z.string(),
    lines: z.array(z.string()),
    photos: z.array(z.string()),
  }).nullable(),
  layout: z.array(z.object({
    position: z.number(),
    slideClass: z.enum(['cover', 'content', 'closing']),
    parts: z.array(z.object({ role: z.string(), box: boxSchema })),
  })).default([]),
  reading: z.object({
    keep: z.array(styleReadingItemSchema),
    leaveOut: z.array(styleLeaveOutItemSchema),
  }).nullable(),
  quote: z.object({
    usageCents: z.number(),
    minutes: z.number(),
    roundsLeftThisWeek: z.number(),
  }),
  runOnA47: z.boolean().optional(),
  readingCostUsd: z.number().optional(),
  planningCostUsd: z.number().optional(),
  /** Original reference path → greyscale copy. Sets C–E are shown the grey file. */
  greyByPath: z.record(z.string(), z.string()).optional(),
  /** Original reference path → copy with its words blanked and pictures blurred. Sets A–B see this. */
  maskedByPath: z.record(z.string(), z.string()).optional(),
  /** Each reference slide's measured page colour, in order. Drives A–C's colour pattern. */
  exampleBackgrounds: z.array(z.string()).optional(),
  /** The example's look in words (`describeExample`), for the planner and the painter. */
  exampleLook: z.string().optional(),
  error: z.string().nullable().optional(),
})
export type StyleGenerationInputs = z.infer<typeof styleGenerationInputsSchema>

export const styleSlideCheckSchema = z.object({
  words: z.enum(['pass', 'flagged', 'unread']),
  unplanned: z.array(z.string()).default([]),
  safeZone: z.enum(['pass', 'flagged']),
  overlaps: z.enum(['pass', 'flagged']),
  logo: z.enum(['laid', 'missing']),
  /** The logo rectangle on the painted slide, before the file is laid. */
  logoArea: z.enum(['pass', 'flagged']).optional(),
})
export type StyleSlideCheck = z.infer<typeof styleSlideCheckSchema>

export const stylePaintStateSchema = z.object({
  status: z.enum(STYLE_SET_STATUSES),
  name: z.string(),
  description: z.string(),
  done: z.number().int().min(0),
  total: z.number().int().min(1),
  slides: z.array(z.object({
    role: z.enum(['cover', 'middle', 'end']),
    label: z.string(),
    path: z.string(),
    ready: z.boolean(),
    assetId: z.string().nullable().optional(),
    checks: styleSlideCheckSchema.nullable().optional(),
    /** What this slide's own calls cost, kept so a re-run that skips it still settles at cost. */
    costUsd: z.number().min(0).optional(),
    /** Every paint for this slide reported a figure. */
    costComplete: z.boolean().optional(),
  })),
  /** A slide whose paint started and is not stored yet. Left set by a killed attempt. */
  pendingSlide: z.number().int().min(0).nullable().optional(),
  error: z.string().nullable().optional(),
})
export type StylePaintState = z.infer<typeof stylePaintStateSchema>

export interface StyleGenerationQuote {
  usageCents: number
  minutes: number
  roundsLeftThisWeek: number
}

export interface StyleGenerationSlideView {
  role: 'cover' | 'middle' | 'end'
  label: string
  url: string | null
  checks: StyleSlideCheck | null
}

export interface StyleGenerationVariationView {
  letter: StyleLetter
  version: number
  name: string
  description: string
  fonts: { heading: string; body: string }
  palette: { background: string; foreground: string; accent: string }
  status: StyleSetStatus
  progress: { done: number; total: number }
  slides: StyleGenerationSlideView[]
  chargeStatus: 'held' | 'settling' | 'settled' | 'refunding' | 'refunded' | 'indeterminate' | null
  adoptedReferenceSetId: string | null
  /** Why the set did not paint, when it did not. */
  error: string | null
}

export interface StyleGenerationView {
  id: string
  status: 'running' | 'ready' | 'failed'
  stage: StyleStage
  kind: 'image_carousel'
  /** True once the reading is approved, while the job may still be waking. */
  approved: boolean
  error: string | null
  reference: { name: string; origin: string; slides: Array<{ assetId: string; url: string | null }> } | null
  brand: { colours: string[]; headingFont: string; bodyFont: string; lookInWords: string } | null
  story: { title: string; contentOutputId: string } | null
  reading: StyleGenerationInputs['reading']
  quote: StyleGenerationQuote
  eta: { secondsLeft: number } | null
  variations: StyleGenerationVariationView[]
}

export interface StyleGenerationActive {
  id: string
  stage: StyleStage
  readyCount: number
  total: number
  eta: { secondsLeft: number } | null
}

/** The workflow waits on this token until the reading is approved. */
export function styleReadingHookToken(generationId: string): string {
  return `style-reading:${generationId}`
}

export function isStyleLetter(value: string): value is StyleLetter {
  return (STYLE_LETTERS as readonly string[]).includes(value)
}

const AXIS_NAME: Record<StyleLetter, string> = {
  A: 'Closest to the example',
  B: 'Mostly the example',
  C: 'Halfway to your brand',
  D: 'Mostly your brand',
  E: 'Most your brand',
}

export interface VariationRowForView {
  id: string
  letter: string
  version: number
  spec: { palette?: { background?: string; foreground?: string; accent?: string } } | null
  preview_paths: Array<{ path?: string; label?: string }> | null
  paint_state: unknown
  charge_status: StyleGenerationVariationView['chargeStatus']
  adopted_reference_set_id: string | null
  /** The hold, when the row was selected with it. The screen does not read this. */
  charge?: { result?: { status: 'ok'; cents: number; chargedTo: string | null; usageRef: string | null; paidBy: 'client' | 'a47'; a47Reason: string | null; alreadyCharged: boolean } } | null
}

/** An estimate the screen can show. Painting runs the five sets together, so time does not add up. */
export function styleGenerationEta(stage: StyleStage, variations: Array<{ status: StyleSetStatus }>): { secondsLeft: number } | null {
  if (stage === 'awaiting_approval' || stage === 'done') return null
  if (stage === 'reading') return { secondsLeft: 60 }
  const unfinished = variations.some((variation) => variation.status === 'queued' || variation.status === 'painting')
  return unfinished ? { secondsLeft: 90 } : { secondsLeft: 15 }
}

function latestByLetter(rows: VariationRowForView[]): Map<StyleLetter, VariationRowForView> {
  const latest = new Map<StyleLetter, VariationRowForView>()
  for (const row of rows) {
    if (!isStyleLetter(row.letter)) continue
    const current = latest.get(row.letter)
    if (!current || row.version > current.version) latest.set(row.letter, row)
  }
  return latest
}

/**
 * The GET body. `sign` is called only for a file that has been stored. A slide still painting
 * has `url: null`.
 */
export function styleGenerationView(input: {
  id: string
  status: StyleGenerationView['status']
  inputs: StyleGenerationInputs
  variations: VariationRowForView[]
  sign: (path: string) => string | null
}): StyleGenerationView {
  const { inputs } = input
  const latest = latestByLetter(input.variations)
  const variations = STYLE_LETTERS.flatMap((letter) => {
    const row = latest.get(letter)
    if (!row) return []
    const paint = stylePaintStateSchema.safeParse(row.paint_state)
    const state = paint.success ? paint.data : null
    const palette = row.spec?.palette
    const slides: StyleGenerationSlideView[] = (state?.slides ?? []).map((slide) => ({
      role: slide.role,
      label: slide.label,
      url: slide.ready ? input.sign(slide.path) : null,
      checks: slide.checks ?? null,
    }))
    const view: StyleGenerationVariationView = {
      letter,
      version: row.version,
      name: state?.name || AXIS_NAME[letter],
      description: state?.description || '',
      fonts: {
        heading: inputs.brand?.headingFont || '',
        body: inputs.brand?.bodyFont || '',
      },
      palette: {
        background: palette?.background || inputs.brand?.palette.background || '#111111',
        foreground: palette?.foreground || inputs.brand?.palette.foreground || '#ffffff',
        accent: palette?.accent || inputs.brand?.palette.accent || '#00b889',
      },
      status: state?.status ?? 'queued',
      progress: { done: state?.done ?? 0, total: state?.total ?? Math.max(1, slides.length) },
      slides,
      chargeStatus: row.charge_status,
      adoptedReferenceSetId: row.adopted_reference_set_id,
      error: state?.status === 'failed' ? (state.error ?? null) : null,
    }
    return [view]
  })
  return {
    id: input.id,
    status: input.status,
    stage: inputs.stage,
    kind: 'image_carousel',
    approved: inputs.approved === true,
    error: inputs.error ?? null,
    reference: inputs.reference
      ? {
          name: inputs.reference.name,
          origin: inputs.reference.origin,
          slides: inputs.reference.slides.map((slide) => ({
            assetId: slide.assetId,
            url: input.sign(slide.path),
          })),
        }
      : null,
    brand: inputs.brand
      ? {
          colours: inputs.brand.colours,
          headingFont: inputs.brand.headingFont,
          bodyFont: inputs.brand.bodyFont,
          lookInWords: inputs.brand.lookInWords,
        }
      : null,
    story: inputs.story ? { title: inputs.story.title, contentOutputId: inputs.story.contentOutputId } : null,
    reading: inputs.reading,
    quote: inputs.quote,
    eta: styleGenerationEta(inputs.stage, variations),
    variations,
  }
}

export function styleGenerationActive(view: StyleGenerationView): StyleGenerationActive {
  return {
    id: view.id,
    stage: view.stage,
    readyCount: view.variations.filter((variation) => variation.status === 'ready').length,
    total: 5,
    eta: view.eta,
  }
}
