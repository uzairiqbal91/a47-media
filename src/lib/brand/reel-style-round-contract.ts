/**
 * ENG-1548 — the data contract the reel style generator screens read and write (ENG-1563).
 *
 * A reel round is a style round of kind `reel` in `brand_style_generations` / `brand_style_variations`
 * (ENG-1540), beside the picture rounds: one running round per brand of any kind, and the same three
 * rounds a week between them. Staff paste 2–6 example reels; the round reads them, plans five looks
 * A → E (A closest to the examples, E most the brand's own), and renders each as a real sample: an
 * 8-second reel on one of the brand's own kept clips, a 6-second sample of its wide version, and three
 * stills. A look saved from the round becomes a video style (`brand_reel_styles`, origin `generated`).
 *
 * Each look is held and settled like a picture set: the hold, then the real cost × 2.25 (its share of
 * reading the examples and planning; the renders run on our own servers and cost nothing extra).
 *
 * Routes (staff only, under `/api/w/[workspaceId]/brand-kit/reel-style-rounds`):
 *   GET  ``                                     → `ReelRoundStartInfo`
 *   POST ``                                     body `StartReelRoundBody` → 201 `ReelRoundStarted`
 *   GET  `/[roundId]`                           → `ReelRoundView` (poll while `status` is running)
 *   POST `/[roundId]/variations/[letter]/adopt` body `AdoptReelLookBody` → `{ styleId }`
 * Errors are `{ error }` with 400 / 403 / 404 / 409 (a round already running: `{ error, roundId }`) /
 * 429 (ten reel rounds this week, ENG-1759) / 503.
 */
import { z } from 'zod'

import { STYLE_LETTERS, STYLE_SET_STATUSES, type StyleLetter, type StyleSetStatus } from '@/lib/brand/style-generation-contract'

// Pure on purpose: screens import this file. The reader's own limits (`video-kit-learn-links.ts`) are the same numbers.
export const REEL_ROUND_LINKS_MIN = 2
export const REEL_ROUND_LINKS_MAX = 6

export const REEL_ROUND_STAGES = ['reading', 'planning', 'rendering', 'done'] as const
export type ReelRoundStage = (typeof REEL_ROUND_STAGES)[number]

/** How long each sample runs. */
export const REEL_SAMPLE_SECONDS = { tall: 8, wide: 6 } as const

const link = z.string().trim().url().max(500)

export const startReelRoundBodySchema = z.object({
  kind: z.literal('reel'),
  /** Instagram, TikTok or X reel links (not YouTube). */
  links: z.array(link).min(REEL_ROUND_LINKS_MIN, `Add at least ${REEL_ROUND_LINKS_MIN} example reels.`).max(REEL_ROUND_LINKS_MAX, `Use at most ${REEL_ROUND_LINKS_MAX} example reels.`),
  /** Staff only, and only when the client's usage is used up. As on a picture round. */
  runOnA47: z.boolean().optional(),
})
export type StartReelRoundBody = z.infer<typeof startReelRoundBodySchema>

export const adoptReelLookBodySchema = z.object({
  /** The video style's name (Brand Setup → Video styles). */
  name: z.string().trim().min(1).max(60),
  /** Make it the brand's reel style now: the next morning reel and chat reels use it. */
  useNow: z.boolean().optional(),
})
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
  /** The brand's clips the samples are rendered on, chosen when the round starts. */
  samples: z.object({
    tall: sampleClipSchema,
    wide: sampleClipSchema,
    /** The tall clip's own headline, or a plain placeholder. Never written for the sample. */
    headline: z.string(),
  }),
  /** The look learned from the examples (a reel video kit), once read. Look A starts from it. */
  learned: z.unknown().nullable(),
  /** The learned look in words, for the planner. */
  learnedNotes: z.array(z.string()).default([]),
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
}

export const REEL_LOOK_AXIS: Record<StyleLetter, string> = {
  A: 'Closest to your examples',
  B: 'Mostly your examples',
  C: 'Halfway to your brand',
  D: 'Mostly your brand',
  E: 'Most your brand',
}

export const REEL_LOOK_LETTERS = STYLE_LETTERS
