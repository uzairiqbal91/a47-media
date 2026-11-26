/**
 * ENG-1548 — the data contract the reel style generator screens read and write (ENG-1563).
 *
 * A reel round is a style round of kind `reel` in `brand_style_generations` / `brand_style_variations`
 * (ENG-1540), beside the picture rounds: one running round per brand of any kind.
 *
 * ENG-1855 — staff paste ONE example reel. The reel reader (ENG-1851) reads its screens, timings and
 * positions; the round makes three looks: A as close to the example as we can, B with landscape clips
 * fitted the other way, C framed on the brand's page colour. Each is rendered as real samples (a
 * template reel with its title, main page and end card on one of the brand's kept clips, or stock
 * footage when it has none; a wide sample; three stills). A look can be fixed with a typed note, up to
 * version 3. A look saved from the round joins the shared template gallery (ENG-1854) and becomes one of
 * the brand's video styles.
 *
 * Each look is held and settled like a picture set: the hold, then the real cost × 2.25 (its share of
 * reading the example; a note's version, the note's own edit). The renders run on our own servers.
 *
 * Routes (staff only, under `/api/w/[workspaceId]/brand-kit/reel-style-rounds`):
 *   GET  ``                                     → `ReelRoundStartInfo`
 *   POST ``                                     body `StartReelRoundBody` → 201 `ReelRoundStarted`
 *   GET  `/[roundId]`                           → `ReelRoundView` (poll while `status` is running)
 *   POST `/[roundId]/variations/[letter]/adopt` body `AdoptReelLookBody` → `{ styleId, templateRef }`
 *   POST `/[roundId]/variations/[letter]/note`  body `ReviseReelLookBody` → 202 (the round runs again)
 * Errors are `{ error }` with 400 / 403 / 404 / 409 (a round already running: `{ error, roundId }`) /
 * 429 (ten reel rounds this week, ENG-1759) / 503.
 */
import { z } from 'zod'

import { STYLE_SET_STATUSES, type StyleLetter, type StyleSetStatus } from '@/lib/brand/style-generation-contract'

// Pure on purpose: screens import this file.
// ENG-1855 — ONE example reel is the template (Andre, 3 Nov): never a blend of several.
export const REEL_ROUND_LINKS_MIN = 1
export const REEL_ROUND_LINKS_MAX = 1
/** ENG-1855 — three samples: a faithful copy and two that each change one thing. */
export const REEL_LOOK_LETTERS = ['A', 'B', 'C'] as const satisfies readonly StyleLetter[]
/** A look can be fixed with a note twice: version 3 is the last. */
export const REEL_LOOK_MAX_VERSION = 3

export const REEL_ROUND_STAGES = ['reading', 'planning', 'rendering', 'done'] as const
export type ReelRoundStage = (typeof REEL_ROUND_STAGES)[number]

/** How long each sample runs. */
export const REEL_SAMPLE_SECONDS = { tall: 12, wide: 6 } as const

const link = z.string().trim().url().max(500)

export const startReelRoundBodySchema = z.object({
  kind: z.literal('reel'),
  /** Instagram, TikTok or X reel links (not YouTube). */
  links: z.array(link).min(REEL_ROUND_LINKS_MIN, 'Add the example reel\'s link.').max(REEL_ROUND_LINKS_MAX, 'Use one example reel: it is copied as the template.'),
  /** Staff only, and only when the client's usage is used up. As on a picture round. */
  runOnA47: z.boolean().optional(),
})
export type StartReelRoundBody = z.infer<typeof startReelRoundBodySchema>

export const adoptReelLookBodySchema = z.object({
  /** The video style's name (Brand Setup → Video styles). */
  name: z.string().trim().min(1).max(60),
  /** Make it the brand's reel style now: the next morning reel and chat reels use it. */
  useNow: z.boolean().optional(),
  /** ENG-1855 — the topics stories get this template for (the template also joins the shared gallery). */
  tags: z.array(z.string().max(40)).max(8).optional(),
})

/** ENG-1855 — fix a look with a typed note ("move the headline higher"): a new version of it. */
export const reviseReelLookBodySchema = z.object({ note: z.string().trim().min(3, 'Say what to change.').max(500) })
export type ReviseReelLookBody = z.infer<typeof reviseReelLookBodySchema>
export type AdoptReelLookBody = z.infer<typeof adoptReelLookBodySchema>

const sampleClipSchema = z.object({
  candidateId: z.string(),
  storagePath: z.string(),
  storageProvider: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  startSeconds: z.number().min(0),
  endSeconds: z.number().positive(),
  /** A tall clip used for the wide sample when the brand has no wide one: the 16:9 band shown (fractions). */
  band: z.object({ y: z.number().min(0).max(1), height: z.number().gt(0).max(1) }).optional(),
})
export type ReelSampleClip = z.infer<typeof sampleClipSchema>

/** The round's own record (`brand_style_generations.inputs` for kind `reel`). */
export const reelRoundInputsSchema = z.object({
  version: z.literal(1),
  kind: z.literal('reel'),
  stage: z.enum(REEL_ROUND_STAGES),
  links: z.array(z.string()),
  /** Each example as read: an error says why it could not be used. */
  examples: z.array(z.object({ url: z.string(), error: z.string().optional() })),
  /** The brand's clips the samples are rendered on, chosen when the round starts. Null: the stock clips (ENG-1855). */
  samples: z.object({
    tall: sampleClipSchema,
    wide: sampleClipSchema,
    /** The tall clip's own headline, or a plain placeholder. Never written for the sample. */
    headline: z.string(),
  }).nullable(),
  /** The look learned from the examples (a reel video kit), once read. Look A starts from it. */
  learned: z.unknown().nullable(),
  /** The learned look in words, for the staff list ("What we learned"). */
  learnedNotes: z.array(z.string()).default([]),
  /** ENG-1855 — what the reel reader read (`ReelTemplateRead`), kept for the template's record. */
  read: z.unknown().nullable().optional(),
  /** ENG-1855 — what the template must not copy, and the screens we built ourselves. */
  leftOut: z.array(z.string()).default([]),
  madeByUs: z.array(z.string()).default([]),
  quote: z.object({ usageCents: z.number(), minutes: z.number(), roundsLeftThisWeek: z.number() }),
  runOnA47: z.boolean().optional(),
  readCostUsd: z.number().min(0).default(0),
  readCostComplete: z.boolean().default(true),
  planCostUsd: z.number().min(0).default(0),
  planCostComplete: z.boolean().default(true),
  error: z.string().nullable().optional(),
})
export type ReelRoundInputs = z.infer<typeof reelRoundInputsSchema>

export const reelLookChecksSchema = z.object({
  /** Every headline, line and logo inside Instagram's reel safe area (`REEL_SAFE_RECT`). */
  safeZone: z.enum(['pass', 'flagged']),
  /** No two of them on top of each other, nor on a framed clip. */
  overlaps: z.enum(['pass', 'flagged']),
  /** Plain words for what was flagged ("Wide version: the logo sits on the clip."). */
  notes: z.array(z.string()).default([]),
})
export type ReelLookChecks = z.infer<typeof reelLookChecksSchema>

const sampleFileSchema = z.object({ path: z.string(), ready: z.boolean(), seconds: z.number().optional() })

/** One look's render progress (`brand_style_variations.paint_state` for a reel round). */
export const reelRenderStateSchema = z.object({
  status: z.enum(STYLE_SET_STATUSES),
  name: z.string(),
  description: z.string(),
  tall: sampleFileSchema,
  wide: sampleFileSchema,
  stills: z.array(sampleFileSchema.extend({ role: z.enum(['opening', 'middle', 'end']) })).length(3),
  checks: reelLookChecksSchema,
  costUsd: z.number().min(0).optional(),
  costComplete: z.boolean().optional(),
  error: z.string().nullable().optional(),
  /** ENG-2419 — not saved within 30 days: marked failed and its samples removed. Never rendered again or saved. */
  removed: z.literal(true).optional(),
  /** ENG-2419 — what it was before it was removed: a painted one still counts as painted for its round. */
  removedFrom: z.enum(['ready', 'failed']).optional(),
})
export type ReelRenderState = z.infer<typeof reelRenderStateSchema>

/** GET `` — what the start screen shows before a round. */
export interface ReelRoundStartInfo {
  /** A round of any kind running for this brand (one at a time), or a finished reel round not saved from yet. */
  active: ReelRoundActive | null
  quote: { usageCents: number; minutes: number; roundsLeftThisWeek: number; resetsAt: string }
  /** Why a round cannot start now (ten reel rounds this week, ENG-1759), else null. */
  blocked: string | null
  /** The brand has a kept clip to render the samples on. False: the start button explains why it is off. */
  hasSampleClip: boolean
}

export interface ReelRoundActive {
  id: string
  kind: 'reel' | 'image_carousel'
  stage: string
  readyCount: number
  total: number
}

export interface ReelRoundStarted {
  id: string
  status: 'running'
  stage: 'reading'
  quote: ReelRoundInputs['quote']
}

export interface ReelLookView {
  letter: StyleLetter
  /** "Closest to your examples" … "Most your brand". */
  axis: string
  name: string
  description: string
  status: StyleSetStatus
  /** One line each: how tall clips and wide clips are laid out. */
  layout: { tall: string; wide: string }
  /** Signed links (an hour), null until rendered. */
  sample: {
    tall: string | null
    wide: string | null
    stills: Array<{ role: 'opening' | 'middle' | 'end'; url: string | null }>
  }
  checks: ReelLookChecks
  chargeStatus: 'held' | 'settling' | 'settled' | 'refunding' | 'refunded' | 'indeterminate' | null
  /** The video style it was saved as, once saved. */
  adoptedStyleId: string | null
  error: string | null
  /** ENG-2419 — removed after 30 days unsaved. */
  removed?: boolean
  /** ENG-1855 — 1 for the first render; 2–3 after a note. The note that made this version. */
  version: number
  note: string | null
  /** A newer version made from a note failed: this one is kept ("Version 2 could not be made… Version 1 is kept."). */
  notice: string | null
}

/** GET `/[roundId]`. */
export interface ReelRoundView {
  id: string
  kind: 'reel'
  status: 'running' | 'ready' | 'failed'
  stage: ReelRoundStage
  error: string | null
  examples: Array<{ url: string; error: string | null }>
  quote: ReelRoundInputs['quote']
  /** Seconds left, roughly; null when done. */
  eta: { secondsLeft: number } | null
  looks: ReelLookView[]
  /** ENG-1855 — "What we learned": the screens and timings read from the example. */
  learned: string[]
  /** Left out of the template on purpose, and screens we built ourselves. */
  leftOut: string[]
  madeByUs: string[]
  /** The samples play on stock footage: the brand has no kept clip yet. */
  onStock: boolean
}

export const REEL_LOOK_AXIS: Record<StyleLetter, string> = {
  A: 'As close to the example as we can',
  B: 'Landscape clips fitted the other way',
  C: 'Framed on your page colour',
  // Rounds before ENG-1855 had five looks.
  D: 'Mostly your brand',
  E: 'Most your brand',
}
