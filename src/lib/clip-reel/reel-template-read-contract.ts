/**
 * ENG-1851 — what the reel reader learns from ONE example reel: the kinds of screen it uses, their
 * order, where every piece sits on each, the subtitle look, the pace, and what was left out.
 *
 * Pure on purpose: the template screens (ENG-1855) import it. Boxes are fractions of the 9:16 frame.
 * This is a READ, not a saved template: ENG-1852 turns it into one, with the brand's own identity.
 */
import { z } from 'zod'

export const REEL_SCREEN_KINDS = ['title', 'name_card', 'video', 'two_up', 'photo', 'end_card', 'other'] as const
export type ReelScreenKind = (typeof REEL_SCREEN_KINDS)[number]

export const REEL_TEXT_ROLES = ['headline', 'subtitle', 'name_label', 'role_line', 'logo', 'handle', 'source_credit', 'sponsor', 'end_title', 'other'] as const
export type ReelTextRole = (typeof REEL_TEXT_ROLES)[number]

/** How footage shot landscape was fitted into the tall frame. */
export const REEL_WIDE_FITS = ['crop_follow_subject', 'crop_centre', 'boxed_blur', 'boxed_page', 'stacked', 'headline_card', 'unknown'] as const
export type ReelWideFit = (typeof REEL_WIDE_FITS)[number]

const unit = z.number().min(0).max(1)
export const reelBoxSchema = z.object({ x: unit, y: unit, w: unit, h: unit })
export type ReelBox = z.infer<typeof reelBoxSchema>

const hex = z.string().regex(/^#[0-9a-f]{6}$/i)

export const reelScreenMediaSchema = z.object({
  role: z.enum(['video', 'photo']),
  box: reelBoxSchema,
  /** Fills its box by cropping, or sits whole inside it. */
  fit: z.enum(['fill', 'inside']),
  followsSubject: z.boolean(),
  treatment: z.enum(['colour', 'black_and_white', 'darkened']),
})

export const reelScreenTextSchema = z.object({
  role: z.enum(REEL_TEXT_ROLES),
  box: reelBoxSchema,
  align: z.enum(['left', 'center', 'right']),
  case: z.enum(['upper', 'as_written']),
  weight: z.enum(['light', 'regular', 'bold', 'black']),
  font: z.enum(['condensed_sans', 'sans', 'serif', 'script', 'mono']),
  colour: hex.nullable(),
  /** The words seen, for the staff list only. Never reused in a reel. */
  seen: z.string().max(200),
  /** False when the measuring pass could not find it; its box is then the first read's estimate. */
  measured: z.boolean(),
})

export const reelScreenSchema = z.object({
  id: z.string().regex(/^s\d{1,2}$/),
  kind: z.enum(REEL_SCREEN_KINDS),
  summary: z.string().max(240),
  background: z.object({ kind: z.enum(['footage', 'solid', 'blurred_footage', 'gradient']), colour: hex.nullable() }),
  media: z.array(reelScreenMediaSchema).max(4),
  text: z.array(reelScreenTextSchema).max(12),
  /** Indexes into `shots` (the pieces) that show this screen. */
  shots: z.array(z.number().int().min(0)).min(1),
})
export type ReelScreen = z.infer<typeof reelScreenSchema>

/** A piece of the reel: cut where the camera cuts AND where the screen changes (a title fading out). */
export const reelShotSchema = z.object({ start: z.number().min(0), end: z.number().positive(), screen: z.string().nullable() })

export const reelTemplateReadSchema = z.object({
  version: z.literal(1),
  durationSeconds: z.number().positive(),
  shots: z.array(reelShotSchema).min(1),
  screens: z.array(reelScreenSchema).min(1).max(8),
  /** Plain English, for the staff list: how the screens follow each other. */
  order: z.string().max(600),
  subtitles: z.object({
    box: reelBoxSchema,
    lines: z.number().int().min(1).max(4),
    case: z.enum(['upper', 'as_written']),
    colour: hex.nullable(),
    highlight: hex.nullable(),
    /** Measured from pixels, not asked of the model (it said "pill" wrongly twice in the ENG-1850 probe). */
    onBox: z.boolean(),
    font: z.enum(['condensed_sans', 'sans', 'serif', 'script', 'mono']),
  }).nullable(),
  pace: z.object({
    /** From camera cuts only. */
    averageShotSeconds: z.number().positive(),
    /** All title pieces together. */
    titleSeconds: z.number().min(0),
    endCardSeconds: z.number().min(0),
    /** The reel's first pieces up to its last title or name card, e.g. a 1.6 s hook, the title, a name card. Empty with neither. */
    opening: z.array(z.object({ kind: z.enum(REEL_SCREEN_KINDS), seconds: z.number().positive() })).max(8),
    cutsOn: z.string().max(200),
  }),
  wideFit: z.object({ fit: z.enum(REEL_WIDE_FITS), note: z.string().max(300) }),
  /** Plain notes on what a template must not copy (other outlets' logos, sponsors, stickers). */
  leftOut: z.array(z.string().max(200)).max(10),
})
export type ReelTemplateRead = z.infer<typeof reelTemplateReadSchema>
