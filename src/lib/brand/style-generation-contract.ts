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

/**
 * ENG-2419 (Andre, 27 Nov) — a style round's letters nobody saved are removed this many days after the
 * round's last activity (painting, refining, retrying, restoring, saving or opening it).
 */
export const UNSAVED_LETTER_KEEP_DAYS = 30
/** What a removed letter says on the Styles screen, in place of its slides or samples. */
export const UNSAVED_LETTER_REMOVED = 'Not saved within 30 days, so it was removed. Start a new round to make another.'
/** The line on a round's pick screen, while it has a set (or look) not saved yet. */
export const UNSAVED_LETTER_NOTE = 'Sets you don’t save are removed after 30 days of no activity.'
export const UNSAVED_LOOK_NOTE = 'Looks you don’t save are removed after 30 days of no activity.'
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

export const startFromExampleBodySchema = z.object({
  kind: z.literal('image_carousel'),
  mode: z.enum(['make_it_mine', 'use_as_is']),
  source: styleGenerationSourceSchema,
  /** Staff only, and only when the client's usage is used up. Passed through to the existing hold. */
  runOnA47: z.boolean().optional(),
  /** ENG-1766 — no "What we read" stop: the reading is approved as read and the sets paint straight away. */
  paintAfterReading: z.boolean().optional(),
})
export type StartFromExampleBody = z.infer<typeof startFromExampleBodySchema>

/** ENG-1550 — a round from the trend library: up to five formats, the rest suggested. */
export const startFromTrendsBodySchema = z.object({
  kind: z.literal('image_carousel'),
  mode: z.literal('trends'),
  source: z.object({ trendFormatIds: z.array(z.string().trim().min(1).max(40)).max(5).optional() }).default({}),
  runOnA47: z.boolean().optional(),
})
export type StartFromTrendsBody = z.infer<typeof startFromTrendsBodySchema>

export const startStyleGenerationBodySchema = z.union([startFromTrendsBodySchema, startFromExampleBodySchema])
export type StartStyleGenerationBody = z.infer<typeof startStyleGenerationBodySchema>

export const approveStyleReadingBodySchema = z.object({
  keep: z.array(z.string().trim().min(1).max(80)).max(120),
  leaveOut: z.array(z.string().trim().min(1).max(80)).max(120),
})

/** ENG-1545 — where on a slide a pinned note points. */
export const STYLE_NOTE_ZONES = ['logo', 'headline', 'body', 'photo', 'background', 'other'] as const
export type StyleNoteZone = (typeof STYLE_NOTE_ZONES)[number]

/** Most new versions one set can have from notes (V2–V4). Andre, 27 Oct. */
export const STYLE_REFINES_PER_SET = 3

export const styleRefineNoteSchema = z.object({
  /** 1-based, a slide of the version the notes are on. */
  slide: z.number().int().min(1).max(12),
  zone: z.enum(STYLE_NOTE_ZONES),
  /** Where the pin was dropped, 0–1 of the slide's width and height, so it can be drawn again. */
  point: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).optional(),
  text: z.string().trim().min(1).max(300),
})
export type StyleRefineNote = z.infer<typeof styleRefineNoteSchema>

export const refineStyleVariationBodySchema = z.object({
  fromVersion: z.number().int().min(1),
  notes: z.array(styleRefineNoteSchema).min(1).max(10),
  /** Staff only, when the client's usage is used up. As on a new round. */
  runOnA47: z.boolean().optional(),
})
export type RefineStyleVariationBody = z.infer<typeof refineStyleVariationBodySchema>

export const restoreStyleVariationBodySchema = z.object({
  version: z.number().int().min(1),
})

export const adoptStyleVariationBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  useNow: z.boolean().optional(),
  /** ENG-1549 — its carousels open with a matching video cover. */
  videoCover: z.boolean().optional(),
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

/** Where the parts of one read slide sit (roles and boxes, never words or colours). */
const readingLayoutSlideSchema = z.object({
  position: z.number(),
  slideClass: z.enum(['cover', 'content', 'closing']),
  parts: z.array(z.object({ role: z.string(), box: boxSchema })),
})

/** ENG-1760 — the sets set in the example's type (`letterRecipe` in style-generation-plan.ts). */
const EXAMPLE_TYPE_LETTERS = new Set(['A', 'B'])

export const styleGenerationInputsSchema = z.object({
  version: z.literal(1),
  /** ENG-1550 — `trends`: each set paints a trend-library format in the brand's look; no reading step. */
  mode: z.enum(['make_it_mine', 'trends']),
  trends: z.object({
    /** One format per letter, A–E. */
    formatIds: z.array(z.string()).length(5),
    /** The ids the server added (suggested) to make five, for tracking what people pick. */
    filled: z.array(z.string()),
    /** Letter → stored wireframe paths (cover, middle, end), drawn when the round starts. */
    wireframes: z.record(z.string(), z.array(z.string())).optional(),
  }).optional(),
  kind: z.literal('image_carousel'),
  stage: z.enum(STYLE_STAGES),
  /** Set when the person approves the reading. The painter starts only after this. */
  approved: z.boolean().default(false),
  /** ENG-1766 — the Start click was the go-ahead: the reading approves itself with its default ticks. */
  paintAfterReading: z.boolean().optional(),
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
  layout: z.array(readingLayoutSlideSchema).default([]),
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
  /** ENG-1760 — whether each example page is one flat colour: a photo page has no one colour for A and B to wear. */
  exampleSolid: z.array(z.boolean()).optional(),
  /** ENG-1760 — measured on the example's cover: its words' colour and its highlight. A and B wear them. */
  exampleColours: z.object({ text: z.string().nullable(), accent: z.string().nullable() }).optional(),
  /** ENG-1760 — the catalog faces closest to the example's type (font finder). A and B are set in them. */
  exampleFonts: z.object({
    heading: z.object({ catalogId: z.string(), family: z.string() }).nullable(),
    body: z.object({ catalogId: z.string(), family: z.string() }).nullable(),
  }).optional(),
  /** ENG-1760 — the brand's usual layout (its chosen style, read like the example). D and E keep it. */
  brandLayout: z.array(readingLayoutSlideSchema).optional(),
  /** ENG-1760 — that style's slides, blanked and greyed, shown to D and E as their layout. */
  brandRefPaths: z.array(z.string()).optional(),
  /** ENG-1760 — that layout in words ("Cover: headline, photo."), as the example's reading gives A–C. */
  brandKeep: z.array(z.string()).optional(),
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
  /** ENG-1545 — on a refined slide: changes no note asked for. Null when the check could not run. */
  unasked: z.array(z.string()).nullable().optional(),
  /** ENG-1732 — on a refined slide: words still hard to read on their ground after one repaint. Null when the check could not run. */
  hardToRead: z.array(z.string()).nullable().optional(),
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
    /** ENG-1545 — a refined version kept this slide from the version it started from (not repainted). */
    reused: z.boolean().optional(),
  })),
  /**
   * ENG-1545 — a version made from notes: what each slide is told to change (null keeps the slide),
   * planned once and kept so a step re-run paints to the same plan, and the planner's own cost.
   */
  refine: z.object({
    instructions: z.array(z.string().nullable()),
    whatChanged: z.string(),
    costUsd: z.number().min(0),
    costComplete: z.boolean(),
  }).optional(),
  /** ENG-1545 — set when this version was restored; the newest of these (or of creation) is current. */
  restoredAt: z.string().optional(),
  /** A slide whose paint started and is not stored yet. Left set by a killed attempt. */
  pendingSlide: z.number().int().min(0).nullable().optional(),
  error: z.string().nullable().optional(),
  /** ENG-2419 — not saved within 30 days: marked failed and its slides removed. Never painted again or saved. */
  removed: z.literal(true).optional(),
  /** ENG-2419 — what it was before it was removed: a painted one still counts as painted for its round. */
  removedFrom: z.enum(['ready', 'failed']).optional(),
})
export type StylePaintState = z.infer<typeof stylePaintStateSchema>

export interface StyleGenerationQuote {
  usageCents: number
  minutes: number
  roundsLeftThisWeek: number
}

/** ENG-1782 — GET `start-info`: what the Start button shows before anything starts or is charged. */
export interface StyleRoundStartInfo {
  /** `roundsLeftThisWeek` counts this round as not started yet. */
  quote: StyleGenerationQuote & { resetsAt: string }
  /** Why a round cannot start now (the week's rounds are used up), else null. */
  blocked: string | null
  /** ENG-2510 — `blocked` is because the brand has no approved post yet: the screen links to Approvals. */
  needsApprovedPost?: boolean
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
  /** ENG-2419 — removed after 30 days unsaved: no "Try again", no charge line. */
  removed?: boolean
  /** ENG-1550 — the trend-library format this set paints, on a trends round. */
  trendFormatId: string | null
  /** ENG-1550 — the format's topic tags, to pre-fill the Save modal's "Best for". Empty otherwise. */
  suggestedTags: string[]
  /** ENG-1545 — the version shown and saved. `version` above equals it unless another is opened. */
  currentVersion: number
  /** ENG-1545 — the hold for one more version from notes (settles at its real cost). */
  refineQuote: { usageCents: number }
  versions: StyleGenerationVersionView[]
}

export interface StyleGenerationVersionView {
  version: number
  status: StyleSetStatus
  isLatest: boolean
  isCurrent: boolean
  /** The notes this version was made from. Empty for version 1 and for a plain retry. */
  notes: StyleRefineNote[]
  /** ENG-1562 — the version those notes were pinned on. Null for version 1 and for a plain retry. */
  fromVersion: number | null
  /** The AI's one line on what this version changed. Null until it has painted, and for plain versions. */
  whatChanged: string | null
  /** Changes no note asked for, from the after-paint check. */
  unaskedChanges: string[]
  /** ENG-1732 — words hard to read on their ground on this version's slides (a kept slide keeps its verdict). */
  hardToRead: string[]
  error: string | null
  createdAt: string | null
}

export interface StyleGenerationView {
  id: string
  status: 'running' | 'ready' | 'failed'
  stage: StyleStage
  kind: 'image_carousel'
  /** ENG-1550 — `trends` has no reading step to show. */
  mode: StyleGenerationInputs['mode']
  /**
   * True once the reading is approved, while the job may still be waking. ENG-1767 — a round started
   * with the go-ahead (`paintAfterReading`) counts as approved while it reads, so the screen says the
   * sets paint next rather than "not charged".
   */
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
  /** ENG-1565 — a trends round has no example to read, so the Styles tile names its own first step. */
  mode: StyleGenerationView['mode']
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
  spec: { palette?: { background?: string; foreground?: string; accent?: string }; refine?: { fromVersion?: number; notes?: StyleRefineNote[]; runOnA47?: boolean } } | null
  preview_paths: Array<{ path?: string; label?: string }> | null
  paint_state: unknown
  charge_status: StyleGenerationVariationView['chargeStatus']
  adopted_reference_set_id: string | null
  created_at?: string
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

function paintOf(row: VariationRowForView | null | undefined): StylePaintState | null {
  const parsed = stylePaintStateSchema.safeParse(row?.paint_state)
  return parsed.success ? parsed.data : null
}

/**
 * ENG-1545 — the version of a letter that is shown and saved. Among its painted versions, the one
 * restored last, else the one made last. With nothing painted yet, the newest row (so a set that is
 * painting or failed still shows). A version from notes that is still painting, or failed, never
 * replaces a painted one.
 */
export function currentVariation(rows: readonly VariationRowForView[], letter: StyleLetter): VariationRowForView | null {
  const own = rows.filter((row) => row.letter === letter)
  if (own.length === 0) return null
  const stamp = (row: VariationRowForView) => {
    const restored = paintOf(row)?.restoredAt
    return Date.parse(restored ?? row.created_at ?? '') || row.version
  }
  const ready = own.filter((row) => paintOf(row)?.status === 'ready')
  if (ready.length > 0) {
    return ready.reduce((best, row) => (stamp(row) > stamp(best) || (stamp(row) === stamp(best) && row.version > best.version) ? row : best))
  }
  return own.reduce((best, row) => (row.version > best.version ? row : best))
}

function versionView(row: VariationRowForView, latest: number, current: number): StyleGenerationVersionView {
  const state = paintOf(row)
  return {
    version: row.version,
    status: state?.status ?? 'queued',
    isLatest: row.version === latest,
    isCurrent: row.version === current,
    notes: row.spec?.refine?.notes ?? [],
    fromVersion: row.spec?.refine?.fromVersion ?? null,
    whatChanged: state?.status === 'ready' ? (state.refine?.whatChanged ?? null) : null,
    unaskedChanges: (state?.slides ?? []).flatMap((slide) => slide.checks?.unasked ?? []),
    hardToRead: (state?.slides ?? []).flatMap((slide) => slide.checks?.hardToRead ?? []),
    error: state?.status === 'failed' ? (state.error ?? null) : null,
    createdAt: row.created_at ?? null,
  }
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
  /** ENG-1545 — the hold for one more version from notes. */
  refineHoldCents?: number
  /** ENG-1545 — show this version's slides for this letter instead of the current one. */
  show?: { letter: StyleLetter; version: number } | null
  /** ENG-1550 — a trend format's topic tags (the library lives outside this pure module). */
  trendTags?: (formatId: string) => string[]
}): StyleGenerationView {
  const { inputs } = input
  const variations = STYLE_LETTERS.flatMap((letter) => {
    const own = input.variations.filter((item) => item.letter === letter)
    const current = currentVariation(input.variations, letter)
    if (!current) return []
    const latestVersion = Math.max(...own.map((item) => item.version))
    const shown = input.show?.letter === letter ? own.find((item) => item.version === input.show!.version) : undefined
    const row = shown ?? current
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
      // ENG-1760 — A and B are set in the faces closest to the example's type, when they were found.
      fonts: {
        heading: (EXAMPLE_TYPE_LETTERS.has(letter) ? inputs.exampleFonts?.heading?.family : null) || inputs.brand?.headingFont || '',
        body: (EXAMPLE_TYPE_LETTERS.has(letter) ? inputs.exampleFonts?.body?.family : null) || inputs.brand?.bodyFont || '',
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
      ...(state?.removed ? { removed: true } : {}),
      trendFormatId: inputs.trends?.formatIds[STYLE_LETTERS.indexOf(letter)] ?? null,
      suggestedTags: inputs.trends ? (input.trendTags?.(inputs.trends.formatIds[STYLE_LETTERS.indexOf(letter)] ?? '') ?? []) : [],
      currentVersion: current.version,
      refineQuote: { usageCents: input.refineHoldCents ?? 0 },
      versions: [...own].sort((a, b) => a.version - b.version).map((item) => versionView(item, latestVersion, current.version)),
    }
    return [view]
  })
  // A version from notes paints behind the current one: the screen keeps polling while it does.
  const painting = STYLE_LETTERS.map((letter) => {
    const newest = input.variations.filter((item) => item.letter === letter).sort((a, b) => b.version - a.version)[0]
    return { status: paintOf(newest)?.status ?? ('ready' as StyleSetStatus) }
  })
  return {
    id: input.id,
    status: input.status,
    stage: inputs.stage,
    kind: 'image_carousel',
    mode: inputs.mode,
    approved: inputs.approved === true || inputs.paintAfterReading === true,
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
    eta: styleGenerationEta(inputs.stage, [...variations, ...painting]),
    variations,
  }
}

export function styleGenerationActive(view: StyleGenerationView): StyleGenerationActive {
  return {
    id: view.id,
    mode: view.mode,
    stage: view.stage,
    readyCount: view.variations.filter((variation) => variation.status === 'ready').length,
    total: 5,
    eta: view.eta,
  }
}
