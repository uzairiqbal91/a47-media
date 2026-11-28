import { productRepeatRule, productTieBreakRule } from '@/lib/content/brand-product-views'
import { copiedWork, showsCopyOfAWork, NO_PHOTO_STORY_SUBJECT_SHORT } from '@/lib/content/no-photo-picture-subject'
import sharp from 'sharp'
import { z } from 'zod'

import { generateGraphicImage } from '@/lib/ai/generate-graphic-image'
import { DEFAULT_GPT_IMAGE_MODEL, type GraphicModel } from '@/lib/ai/graphic-ladder-limits'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import {
  callOpenRouterVision,
  callOpenRouterVisionWithFinishReason,
  GEMINI_FLASH_LATEST_MODEL,
  parseAIResponse,
} from '@/lib/ai/openrouter'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { PICTURE_REPEATS_MODEL } from '@/lib/ai/text-models'
import {
  carouselArtworkBoxes,
  compositeGeneratedRegions,
  createDeterministicCarouselPatch,
  isCarouselArtworkMark,
  type CarouselCleanPlateBox,
} from './create-carousel-clean-plate'
import {
  extractCarouselMediaAlpha,
  type CarouselMediaAlphaDiagnostics,
  type CarouselMediaAlphaResult,
} from './extract-carousel-media-alpha'
import type { ReferenceSlideAnalysis } from './eval/carousel-reference-analysis'
import { carouselSlideCanvas, type CarouselSlideCanvas } from '@/lib/content/carousel-slide-canvas'

const MIN_MEDIA_AREA = 0.035
const MAX_MEDIA_AREA = 0.82
const MIN_CONFIDENCE = 0.76
const MAX_REQUIRED_OVERLAP = 0.12
// A cutout covering a quarter of a box edge that is not the slide edge suggests the detected box
// stops short of the artwork. The box is widened on those sides once; the slide is flagged only if
// the widened cutout still runs into its new edge.
const EDGE_CLIP_MIN_CONTACT = 0.25
const EDGE_CLIP_PAD_RATIO = 0.25
const CANVAS_EDGE_TOLERANCE = 0.005

const candidateSchema = z.object({
  found: z.boolean(),
  mediaType: z.enum(['editorial_photo', 'generated_illustration', 'chart', 'screenshot', 'decorative']),
  box: z.object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().positive().max(1),
    height: z.number().positive().max(1),
  }),
  confidence: z.number().min(0).max(1),
  fit: z.enum(['cover', 'contain']),
  evidence: z.string().max(300),
  /** Probe mode only: would the picture pass for a real photograph, generated or not? Null = unknown. */
  photoreal: z.boolean().nullable().optional(),
  /** ENG-985, probe mode only: the picture shows one or more people (a face, a figure, a hand). */
  people: z.boolean().nullable().optional(),
  /** ENG-985, probe mode only: the picture shows real-world signage (see {@link PROBE_SUBJECT_LINE}). */
  signage: z.boolean().nullable().optional(),
  /** ENG-985 follow-up, probe mode only: the picture shows a building, skyline, landmark or real place. */
  buildings: z.boolean().nullable().optional(),
  /** ENG-2233, probe mode only: the picture shows invented readable writing (see {@link PROBE_SUBJECT_LINE}). */
  writing: z.boolean().nullable().optional(),
  /** ENG-2233, probe mode only: all the lettering in the picture is a thing's own real logo, badge or name. */
  own_mark: z.boolean().nullable().optional(),
  /** ENG-2440, probe mode with a product only: the product's box; read on its own (`productBoxOf`), so a bad one never costs the read. */
  product_box: z.unknown().optional(),
}).strict()

const unitBoxSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().positive().max(1),
  height: z.number().positive().max(1),
})

/** ENG-2440 — a box side this short (of the slide), once cut at its edge, is no box. */
const MIN_PRODUCT_BOX_SIDE = 0.01

/** ENG-2440 — the product box the probe gave, cut at the slide's edge and rounded; none when absent, null, unreadable or a sliver. PURE. */
function productBoxOf(box: unknown): CarouselCleanPlateBox | undefined {
  const parsed = unitBoxSchema.safeParse(thousandthsBoxToUnit(box))
  if (!parsed.success) return undefined
  const round = (value: number) => Number(value.toFixed(4))
  const { x, y } = parsed.data
  const width = Math.min(parsed.data.width, 1 - x)
  const height = Math.min(parsed.data.height, 1 - y)
  if (width < MIN_PRODUCT_BOX_SIDE || height < MIN_PRODUCT_BOX_SIDE) return undefined
  return { x: round(x), y: round(y), width: round(width), height: round(height) }
}

/** ENG-2440 — the product's name as the probe is told it: one plain line, no quotes. PURE. */
function productNameLine(name: string): string {
  return name.replace(/["\\\s]+/g, ' ').trim().slice(0, 120)
}

export interface CarouselPrimaryMediaCandidate {
  box: CarouselCleanPlateBox
  confidence: number
  fit: 'cover' | 'contain'
  mediaType: 'editorial_photo' | 'generated_illustration' | 'chart' | 'screenshot' | 'decorative'
  evidence: string
  source: 'existing_analysis' | 'gemini_recovery'
  /** Probe mode only: the picture would pass for a real photograph (see {@link PROBE_PHOTOREAL_LINE}). */
  photoreal?: boolean
  /** ENG-985, probe mode only: people / real-world signage in the picture (see {@link PROBE_SUBJECT_LINE}). */
  people?: boolean
  signage?: boolean
  /** ENG-985 follow-up, probe mode only: buildings, skylines, landmarks, real places (see {@link PROBE_SUBJECT_LINE}). */
  buildings?: boolean
  /** ENG-2233, probe mode only: invented readable writing, a thing's own logo or name mark aside. */
  writing?: boolean
  /** ENG-2233, probe mode only: all its lettering is a thing's own real logo, badge or name. */
  ownMark?: boolean
  /** ENG-2440, probe mode with a product only: the box of that product in the picture (see {@link probeProductBoxLine}). */
  productBox?: CarouselCleanPlateBox
}

export type CarouselPrimaryMediaRecovery =
  | {
      status: 'extracted'
      candidate: CarouselPrimaryMediaCandidate
      mediaBytes: Buffer
      baseBackgroundBytes: Buffer
      /** The model that repainted the base, as the ladder recorded it. Rows before ENG-1138 say `gpt-image-2`. */
      baseMethod: 'deterministic_patch' | GraphicModel
      mediaMethod: 'alpha_matte' | 'rectangular_crop'
      alphaDiagnostics?: CarouselMediaAlphaDiagnostics
      alphaMaskBytes?: Buffer
      alphaHeatmapBytes?: Buffer
      reasonCodes: string[]
    }
  | {
      status: 'fallback'
      candidate?: CarouselPrimaryMediaCandidate
      reasonCodes: string[]
    }

function area(box: CarouselCleanPlateBox): number {
  return box.width * box.height
}

function intersectionArea(left: CarouselCleanPlateBox, right: CarouselCleanPlateBox): number {
  const width = Math.max(0, Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x))
  const height = Math.max(0, Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y))
  return width * height
}

function requiredEditableComponents(analysis: ReferenceSlideAnalysis, candidateBox: CarouselCleanPlateBox) {
  // Marks printed inside the picture travel with the picture; they are not copy to keep editable.
  const artworkBoxes = [...carouselArtworkBoxes(analysis), candidateBox]
  return analysis.components.filter((component) =>
    !isCarouselArtworkMark(component, artworkBoxes)
    && component.evidence.confidence >= 0.62
    && (component.role === 'headline'
      || component.role === 'body'
      || component.role === 'logo'
      || component.role === 'progress'
      || component.role === 'footer'
      || (component.role === 'pill' && component.textPresent !== false)),
  )
}

function candidateFromAnalysis(analysis: ReferenceSlideAnalysis): CarouselPrimaryMediaCandidate | null {
  const component = analysis.components
    .filter((item) => ['media', 'figure', 'screenshot', 'document'].includes(item.role))
    .filter((item) => item.evidence.confidence >= MIN_CONFIDENCE)
    .sort((left, right) => area(right.box) - area(left.box))[0]
  if (!component) return null
  const mediaType = component.role === 'figure'
    ? 'chart' as const
    : component.role === 'screenshot' || component.role === 'document'
      ? 'screenshot' as const
      : 'editorial_photo' as const
  return {
    box: component.box,
    confidence: component.evidence.confidence,
    fit: mediaType === 'chart' || mediaType === 'screenshot' ? 'contain' : 'cover',
    mediaType,
    evidence: component.evidence.note ?? `Recovered from the existing ${component.role} component.`,
    source: 'existing_analysis',
  }
}

/**
 * ENG-889 — in `probe` mode the question is "what picture does this slide carry?", not "what can be
 * lifted off it?": a full-bleed photograph behind the copy is the slide's picture, where layer
 * recovery must leave it as background.
 */
const PROBE_FULL_BLEED_LINE = `
A full-bleed photograph, illustration or artwork filling the slide behind the copy DOES count as the
primary visual asset here: return it with its full box. Flat colour, gradients and texture alone do not.`

/**
 * Staging, 29 Sep — "generated" is not "reads as made". The probe filed slide 3 of run 3b546bef, a
 * photoreal train interior painted where no real photo passed, as `generated_illustration` (it could
 * tell it was generated), so nothing flagged a picture a reader would take for a photograph. In probe
 * mode the detector also says whether the picture would pass for one.
 */
const PROBE_PHOTOREAL_LINE = `
Also say whether that picture is PHOTOREAL: true when a reader would take it for a real photograph
taken with a camera (photographic light, lens, depth and texture), whether or not it was generated;
false when it clearly reads as made: illustration, painting, drawing, flat graphic or an obvious render.`

/**
 * ENG-985 — what a photo-like painted picture shows that makes it a fake photo worth refusing: people
 * (Aurum's photoreal founders, a traveller from behind), or real-world signage (an invented logo on
 * the Bursa Malaysia building, a "GB BOND" factory sign, a phone screen of headlines), or (ENG-985
 * follow-up, Andre 3 Oct) a building, skyline, landmark or real-looking place — the Bursa building
 * with no sign on it passed. Asked in the same call as the rest of the probe: no extra call. ENG-2346 —
 * a title on a made-up sleeve, cover or poster is invented writing, never the thing's own mark (production
 * 6292ec2a slide 2: "DISCO JAZZ" on a sleeve nobody ever printed passed as one).
 */
const PROBE_SUBJECT_LINE = `
Also say whether that picture shows PEOPLE: true when any person, face, figure, silhouette or human
hand is in it. And whether it shows SIGNAGE: true when the picture itself shows a sign, a company or brand
logo or mark, a storefront or building name, a billboard, a flag with lettering, or a phone, laptop or other
screen showing words or numbers. The slide's own headline, body copy, labels and any other lettering set on
the slide around or over the picture are not signage. And whether it shows
BUILDINGS: true when it shows a building, skyline, cityscape, landmark, monument, bridge, street or
another place (a station hall or trading floor counts) rendered as it would look in a real photograph;
false when the place is drawn, sketched, inked or painted, even in fine detail, and false for a
close-up of objects on a desk or table. Judge the next two INSIDE THE PICTURE ONLY: ignore the slide's own
headline, body copy, labels and any other lettering set on the slide around or over the picture. WRITING:
true when the picture itself shows readable words or numbers that are not a thing's own logo, badge or
name: a sign or billboard with words, a flag with lettering, a caption, a label or document with text, a
title on a record sleeve, a book or magazine cover or a film or event poster (never that thing's own mark),
or a phone, laptop or other screen showing words or numbers. OWN_MARK: true when the picture has lettering or
a logo and ALL of it is a product's, vehicle's or building's own real logo, badge or name, where it really
is on that thing; false when it has none, or any other lettering.`

/**
 * ENG-2440 (Andre, 27 Nov: production Kettle & Co `61921b2f`, the logo badge stamped on the bottom of a painted can) — where
 * the brand's product the painter drew is, so the stamped logo keeps off it. Asked only of a slide painted with one, in the
 * same call as the rest of the probe: no extra call. The product, never the person holding it (review); with its parts
 * shown apart from it (staging 9fdf0756 slide 2: the box held the shoe, and the logo went onto its insole beside it).
 */
function probeProductBoxLine(product: string): string {
  return `
And PRODUCT_BOX: the box of the product "${productNameLine(product)}" in the picture, tight round that product and
every part of it shown apart from it (a lid, a cap, an insole, a strap, its box), never the hand or person holding it,
its shadow or what it stands on, in the same full-slide coordinates; null when it is not in the picture.`
}

/**
 * ENG-2233 (Andre, 22 Nov) — what a PHOTOGRAPHIC-register AI picture (no real photo behind the slide) may not
 * show: people, and invented writing (a sign, billboard, caption, label or screen with words). The story's own
 * named subject — a product, vehicle, building, place or interior, its own real logo or name included — is
 * allowed (Andre retired the 3 Oct "no buildings or real places" rule for these pictures). Signage the probe saw
 * counts as invented writing unless it said ALL the lettering is the thing's own mark (review: a screen of
 * headlines must never pass as a logo). `null` when the probe did not answer people and writing: never read as
 * clear. `named`: a real-looking place, or the thing's own mark, so review says it is an AI picture of a named
 * product or place.
 */
export function photographicPictureFindings(probe: { people?: boolean; writing?: boolean; ownMark?: boolean; signage?: boolean; buildings?: boolean }): { flags: Array<'people' | 'writing'>; named: boolean } | null {
  const invented = probe.writing === true || (probe.signage === true && probe.ownMark !== true)
  const flags = [...(probe.people === true ? ['people' as const] : []), ...(invented ? ['writing' as const] : [])]
  if (flags.length === 0 && (probe.people === undefined || probe.writing === undefined)) return null
  // A read that did not say whether it shows a place or signage gets the note anyway: the picture is AI-made.
  return { flags, named: probe.buildings !== false || (probe.signage !== false && probe.ownMark !== false) }
}

/**
 * The detector's answer, told apart: a picture, a clear "no picture", or a reply this code could not
 * read. ENG-889 — the probe must never read the third as the second.
 */
type PrimaryMediaDetection =
  | { kind: 'found'; candidate: CarouselPrimaryMediaCandidate }
  | { kind: 'none' }
  | { kind: 'unreadable' }

async function recoverCandidateWithGemini(
  source: Buffer,
  options: { probe?: boolean; timeoutMs?: number } = {},
): Promise<CarouselPrimaryMediaCandidate | null> {
  if (!process.env.OPENROUTER_API_KEY?.trim()) return null
  const detection = await detectPrimaryMedia(source, options)
  return detection.kind === 'found' ? detection.candidate : null
}

/**
 * ENG-985 (staging proof, 2 Oct) — Gemini sometimes answers a box side on its native 0–1000 grid
 * ("y": 514 beside "height": 0.486): 3 of 6 reads of one slide, each then unreadable, so a photoreal
 * hand on a phone went unchecked. In probe mode, when a side is past 100 (so not a percentage), a side
 * over 1 and up to 1000 is read as thousandths; anything else is left for the schema to refuse — a box
 * on a 0–100 scale stays unreadable rather than becoming a tiny box that flags nothing (review).
 */
function thousandthsBoxToUnit(box: unknown): unknown {
  if (!box || typeof box !== 'object') return box
  const sides = Object.values(box as Record<string, unknown>)
  if (!sides.some((value) => typeof value === 'number' && value > 100)) return box
  return Object.fromEntries(Object.entries(box as Record<string, unknown>).map(([key, value]) => [
    key,
    typeof value === 'number' && value > 1 && value <= 1000 ? value / 1000 : value,
  ]))
}

/** ENG-985 — the probe's reply budget: `~google/gemini-flash-latest` reasons before it answers. */
const PROBE_MAX_TOKENS = 2048

async function detectPrimaryMedia(
  source: Buffer,
  options: { probe?: boolean; timeoutMs?: number; attribution?: CostAttribution; product?: string },
): Promise<PrimaryMediaDetection> {
  const product = options.probe && options.product?.trim() ? options.product : undefined
  const image = await sharp(source)
    .resize({ width: 768, height: 960, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 84 })
    .toBuffer()
  const raw = await callOpenRouterVision(
    `You inspect a finished portrait social carousel slide. Find at most one primary visual asset that
could be separated as a rectangular movable image layer: an editorial photo, generated illustration,
chart, screenshot, or document. Ignore the full-slide background, texture, grid, logo, typography,
dividers, badges, and tiny decorative marks. Return normalized full-slide coordinates. Do not select a
region whose main purpose is readable headline or body copy. Return one compact JSON object only.${options.probe ? `${PROBE_FULL_BLEED_LINE}${PROBE_PHOTOREAL_LINE}${PROBE_SUBJECT_LINE}${product ? probeProductBoxLine(product) : ''}` : ''}`,
    [{ base64: image.toString('base64'), mimeType: 'image/jpeg' }],
    `Return exactly:
{"found":true,"mediaType":"editorial_photo|generated_illustration|chart|screenshot|decorative",${options.probe ? `"photoreal":true|false,"people":true|false,"signage":true|false,"buildings":true|false,"writing":true|false,"own_mark":true|false,${product ? '"product_box":{"x":0,"y":0,"width":1,"height":1}|null,' : ''}` : ''}"box":{"x":0,"y":0,"width":1,"height":1},"confidence":0.0,"fit":"cover|contain","evidence":"short pixel-grounded reason"}
If there is no separable primary visual, return found=false with a valid zero-confidence placeholder box.`,
    {
      model: GEMINI_FLASH_LATEST_MODEL,
      temperature: 0,
      // ENG-985 — the probe's longer question (people, signage) let the model's own reasoning eat an
      // 800-token reply: 1 in 20 came back cut mid-JSON in the offline replay, read as "unavailable".
      maxTokens: options.probe ? PROBE_MAX_TOKENS : 800,
      timeout: options.timeoutMs ?? 60_000,
      responseFormat: { type: 'json_object' },
      ...(options.probe ? { maxRetries: 1, tag: 'carousel.style-media-probe' } : {}),
      // ENG-1358 — the run and workspace the probe served, on its usage row.
      ...(options.attribution ? { attribution: options.attribution } : {}),
    },
  )
  const reply = parseAIResponse(raw) as { found?: unknown; box?: unknown } | null
  // A plain "found: false" is an answer even when its placeholder box is malformed.
  if (reply && typeof reply === 'object' && reply.found === false) return { kind: 'none' }
  const parsed = candidateSchema.safeParse(options.probe && reply && typeof reply === 'object' ? { ...reply, box: thousandthsBoxToUnit(reply.box) } : reply)
  if (!parsed.success) return { kind: 'unreadable' }
  if (!parsed.data.found) return { kind: 'none' }
  const productBox = product ? productBoxOf(parsed.data.product_box) : undefined
  return {
    kind: 'found',
    candidate: {
      box: parsed.data.box,
      confidence: parsed.data.confidence,
      fit: parsed.data.fit,
      mediaType: parsed.data.mediaType,
      evidence: parsed.data.evidence,
      source: 'gemini_recovery',
      ...(typeof parsed.data.photoreal === 'boolean' ? { photoreal: parsed.data.photoreal } : {}),
      ...(typeof parsed.data.people === 'boolean' ? { people: parsed.data.people } : {}),
      ...(typeof parsed.data.signage === 'boolean' ? { signage: parsed.data.signage } : {}),
      ...(typeof parsed.data.buildings === 'boolean' ? { buildings: parsed.data.buildings } : {}),
      ...(typeof parsed.data.writing === 'boolean' ? { writing: parsed.data.writing } : {}),
      ...(typeof parsed.data.own_mark === 'boolean' ? { ownMark: parsed.data.own_mark } : {}),
      ...(productBox ? { productBox } : {}),
    },
  }
}

/** ENG-889 — what picture a whole slide carries, as {@link probeCarouselSlideMedia} reads it. */
export type CarouselSlideMediaProbe =
  | {
      status: 'found'
      mediaType: CarouselPrimaryMediaCandidate['mediaType']
      confidence: number
      area: number
      /** Would the picture pass for a real photograph? Absent when the detector did not say. */
      photoreal?: boolean
      /** ENG-985 — people / real-world signage in the picture. Absent when the detector did not say. */
      people?: boolean
      signage?: boolean
      /** ENG-985 follow-up — a building, skyline, landmark or real place. Absent when the detector did not say. */
      buildings?: boolean
      /** ENG-2233 — invented readable writing (a thing's own logo aside). Absent when the detector did not say. */
      writing?: boolean
      /** ENG-2233 — all its lettering is a thing's own real logo, badge or name. Absent when the detector did not say. */
      ownMark?: boolean
      /** ENG-2440 — the box (of the slide) of the product it was asked about. Absent when not asked, or none was given. */
      productBox?: CarouselCleanPlateBox
    }
  | { status: 'none' }
  | { status: 'unavailable'; reason: string }

/**
 * ENG-889 — does this slide (a style-set reference, or a painted slide) carry a picture, and of what
 * kind? The same Gemini detector the layer recovery uses, asked to count a full-bleed picture. Never
 * throws: no key, a timeout or a bad reply is `unavailable`, which no caller reads as "no picture".
 */
export async function probeCarouselSlideMedia(
  source: Buffer,
  /** ENG-2440 — `product`: the brand's product the slide was painted with; its box is read too. */
  options: { timeoutMs?: number; attribution?: CostAttribution; product?: string } = {},
): Promise<CarouselSlideMediaProbe> {
  if (!process.env.OPENROUTER_API_KEY?.trim()) return { status: 'unavailable', reason: 'media detector not configured' }
  try {
    const detection = await detectPrimaryMedia(source, { probe: true, timeoutMs: options.timeoutMs, ...(options.attribution ? { attribution: options.attribution } : {}), ...(options.product ? { product: options.product } : {}) })
    if (detection.kind === 'unreadable') return { status: 'unavailable', reason: 'media detector reply could not be read' }
    if (detection.kind === 'none') return { status: 'none' }
    const { candidate } = detection
    return {
      status: 'found',
      mediaType: candidate.mediaType,
      confidence: candidate.confidence,
      area: Number(area(candidate.box).toFixed(4)),
      ...(candidate.photoreal !== undefined ? { photoreal: candidate.photoreal } : {}),
      ...(candidate.people !== undefined ? { people: candidate.people } : {}),
      ...(candidate.signage !== undefined ? { signage: candidate.signage } : {}),
      ...(candidate.buildings !== undefined ? { buildings: candidate.buildings } : {}),
      ...(candidate.writing !== undefined ? { writing: candidate.writing } : {}),
      ...(candidate.ownMark !== undefined ? { ownMark: candidate.ownMark } : {}),
      ...(candidate.productBox ? { productBox: candidate.productBox } : {}),
    }
  } catch (error) {
    return { status: 'unavailable', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }
  }
}

/**
 * The reply's budget: a line per slide, the groups and the mismatches. Review round 3 of the cover
 * comparison it replaces — a thinking budget can eat a short reply and leave a `length` stop (dead) or a
 * fragment jsonrepair would close into a verdict; only a clean stop is an answer.
 */
// ENG-1579 — 3072 since the reply carries a fourth list (`instead`): a reply cut short is no verdict.
const PICTURE_REPEATS_MAX_TOKENS = 3072

/**
 * ENG-1501 (Amna, 20 Oct: "two slides get the same image") — which slides of one carousel show the
 * SAME main picture subject, every slide against every other (production d3695883: the same batter on
 * slides 1, 4, 5 and 7, the same kit still life on 2 and 3). One vision call on all the slides
 * (`PICTURE_REPEATS_MODEL`, chosen on measured decks); it replaces the cover-only comparison (staging
 * 29 Sep, item 16). Never throws: unread is `unavailable`, never "no repeats".
 */
export type CarouselPictureRepeats =
  | {
      status: 'checked'
      repeats: Array<{ positions: number[]; subject?: string }>
      /** C6 (Aurum 13d3668a: a mountain path on "use of proceeds") — a picture with nothing to do with its slide's words. */
      unrelated: Array<{ position: number; picture?: string }>
      /** What each slide's picture shows, as the check described it (for a repaint to steer clear of). */
      pictures: Array<{ position: number; shows: string }>
      /**
       * ENG-1822 (Aurum 47 IPOs `a5845cc6`, 2 Nov: slide 3 in another typeface, "text style is
       * inconsistent across slides") — slides whose headline or body lettering is a clearly different
       * typeface family from slide 1's (the cover, the deck's anchor). Read in the same call, only when
       * asked (`typeCheck`); absent otherwise.
       */
      typeMismatch?: Array<{ position: number; note?: string }>
      /**
       * ENG-1579 (production 6ef34692, 23 Oct: six repaints told only "not coins" all drew documents) —
       * per slide in a repeat group or off its words, ONE new subject its repaint draws instead: from its
       * own words, unlike every other slide's picture and every other one suggested. Read in the same
       * call (no extra one); absent when the check suggested none.
       */
      instead?: Array<{ position: number; subject: string }>
      /** ENG-2241 — pairs of unchanged slides an earlier look had cleared, and what the tie-break said of them. */
      disputed?: { dismissed: Array<[number, number]>; upheld: Array<[number, number]> }
    }
  | { status: 'unavailable'; reason: string }

const pictureRepeatsReplySchema = z.object({
  pictures: z.array(z.object({
    slide: z.number().int(),
    shows: z.string().max(200).nullable().optional(),
  }).passthrough()).optional(),
  repeats: z.array(z.object({
    slides: z.array(z.number().int()),
    subject: z.string().max(200).nullable().optional(),
  }).passthrough()),
  unrelated: z.array(z.object({
    slide: z.number().int(),
    picture: z.string().max(200).nullable().optional(),
  }).passthrough()).optional(),
  type_mismatch: z.array(z.object({
    slide: z.number().int(),
    note: z.string().max(200).nullable().optional(),
  }).passthrough()).optional().catch(undefined),
  // ENG-1579 (review) — read on its own, entry by entry (`insteadEntrySchema`): a bad suggestion is
  // dropped, never the verdict with it.
  instead: z.unknown().optional(),
}).passthrough()

const disputedPairsReplySchema = z.object({
  pairs: z.array(z.object({ slides: z.array(z.number().int()), same: z.boolean().optional() }).passthrough()),
}).passthrough()

const insteadEntrySchema = z.object({
  slide: z.number().int(),
  subject: z.string().max(200),
  // ENG-2346 — the work it would be a fake of; unreadable or absent is none.
  copy_of: z.unknown().optional(),
}).passthrough()

/**
 * ENG-1822 — the deck check's lettering rule. ENG-1877 (prod, 4 Nov: a Fix-slides repaint set slide
 * 2's BODY in the cover's condensed all-caps HEADLINE face; compared with slide 1's "headline or body",
 * it matched the headline and was never listed) — each role is compared with the same role.
 */
export const TYPE_CHECK_RULE = `Finally, look only at the LETTERING. Slide 1 is the deck's anchor. Compare like with like: each
other slide's HEADLINE with slide 1's HEADLINE, and its BODY (the smaller running text) with slide 1's
BODY. List each slide where either is set in a clearly different typeface FAMILY from the same part of
slide 1: serif against sans-serif, a condensed face against a wide one, a script or handwritten face
against a plain one, a slab against a hairline serif. A body set in the headline's display face (a
heavy, condensed, all-caps face where slide 1's body is a regular sentence-case face) is a different
family. Size, weight and colour alone, and a small label or number set differently, are fine; list
only a different family a reader would notice. An empty list when every slide matches.`

/** ENG-1579 — what a suggested new subject may be: a photographic picture shows a thing (ENG-1358). */
const INSTEAD_KIND = {
  // ENG-2233 — the photographic register: the real thing the slide names, not a symbolic prop.
  things: NO_PHOTO_STORY_SUBJECT_SHORT,
  any: 'an object, scene, setting or activity (no real, named person)',
} as const

export async function findRepeatedCarouselPictures(
  slides: Array<{ position: number; png: Buffer }>,
  options: { timeoutMs?: number; thingsOnly?: boolean; typeCheck?: boolean; attribution?: CostAttribution; maxRetries?: number; sameProduct?: readonly number[] } = {},
): Promise<CarouselPictureRepeats> {
  if (slides.length < 2) return { status: 'checked', repeats: [], unrelated: [], pictures: [] }
  // ENG-1822 — typefaces are told apart on a slightly larger thumbnail than pictures need.
  const thumb = options.typeCheck ? { width: 512, height: 640 } : { width: 384, height: 480 }
  if (!process.env.OPENROUTER_API_KEY?.trim()) return { status: 'unavailable', reason: 'media detector not configured' }
  try {
    const images = await Promise.all(slides.map(async (slide) => ({
      base64: (await sharp(slide.png).resize({ ...thumb, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer()).toString('base64'),
      mimeType: 'image/jpeg',
      label: `Slide ${slide.position}:`,
    })))
    const completion = await callOpenRouterVisionWithFinishReason(
      `You check the slides of one social carousel for repeated pictures. Look only at each slide's main
PICTURE, not its text, colours, layout or drawing style (every slide shares one style on purpose).
First describe each slide's picture in a few words: who or what is in it and the scene. Then compare
every slide with every other. Two slides repeat when their pictures show the SAME main subject: the
same person or character (the same face, hair or clothes, in any pose), building, object, product,
place or scene, even when it is redrawn, recoloured, cropped or seen from a little further away.
Two different scenes of one topic (a factory exterior and a production line) are different subjects,
and a small prop seen again (a coin jar on a desk) is not a repeat when the main subjects differ. A
slide with no picture repeats nothing. List each group of slides that repeat one subject; an empty
list when none do.${options.sameProduct?.length ? productRepeatRule(options.sameProduct) : ''}
Then read each slide's own words and list each slide whose picture has NOTHING to do with them (a
mountain path on a slide about how money raised will be spent). A picture that fits loosely or as a
fair symbol is fine: list only a clear mismatch.
Last, for EVERY slide in a repeat group and every unrelated slide, name ONE new picture subject it
could show instead: ${options.thingsOnly ? INSTEAD_KIND.things : INSTEAD_KIND.any}, concrete
enough to paint, that fits that slide's own words. Each one must differ from what every other slide's
picture shows AND from every other new subject you name: no two slides get the same thing, or the same
kind of thing (two kinds of paperwork, two piles of money). Never a work the words name (an album, song,
book, film, show, game, magazine issue or painting, or a real, named mural or street artwork), a copy of it, or its cover, sleeve, case or poster: painted,
it would be a fake. "copy_of": the title of the work a subject would be a copy or a cover of, in whatever
language; "" for anything else, its story's own places and things included. An empty list when no slide needs one.${options.typeCheck ? `
${TYPE_CHECK_RULE}` : ''}
Return one compact JSON object only.`,
      images,
      `Return exactly: {"pictures":[{"slide":slide number,"shows":"who or what, and the scene"}],"repeats":[{"slides":[slide numbers],"subject":"the shared subject in a few words"}],"unrelated":[{"slide":slide number,"picture":"what its picture shows, in a few words"}],"instead":[{"slide":slide number,"subject":"its new subject in a few words","copy_of":""}]${options.typeCheck ? ',"type_mismatch":[{"slide":slide number,"note":"its lettering against slide 1\'s, in a few words"}]' : ''}}`,
      {
        model: PICTURE_REPEATS_MODEL,
        temperature: 0,
        maxTokens: PICTURE_REPEATS_MAX_TOKENS,
        reasoning: { effort: 'low', exclude: true },
        timeout: options.timeoutMs ?? 45_000,
        maxRetries: options.maxRetries ?? 1,
        responseFormat: { type: 'json_object' },
        tag: 'carousel.picture-repeats',
        ...(options.attribution ? { attribution: options.attribution } : {}),
      },
    )
    if (completion.finishReason !== 'stop') {
      return { status: 'unavailable', reason: `repeat check unfinished (finish_reason=${completion.finishReason ?? 'missing'})` }
    }
    const parsed = pictureRepeatsReplySchema.safeParse(parseAIResponse(completion.content))
    if (!parsed.success) return { status: 'unavailable', reason: 'repeat check reply could not be read' }
    const shown = new Set(slides.map((slide) => slide.position))
    const repeats = parsed.data.repeats.flatMap((group) => {
      // Only slides that were shown, each once, in order; a "group" of one is no repeat.
      const positions = Array.from(new Set(group.slides.filter((position) => shown.has(position)))).sort((a, b) => a - b)
      return positions.length >= 2 ? [{ positions, ...(group.subject ? { subject: group.subject } : {}) }] : []
    })
    // A slide that was shown, once (its first entry), in order.
    const unrelated = (parsed.data.unrelated ?? [])
      .filter((entry, index, all) => shown.has(entry.slide) && all.findIndex((other) => other.slide === entry.slide) === index)
      .map((entry) => ({ position: entry.slide, ...(entry.picture ? { picture: entry.picture } : {}) }))
      .sort((a, b) => a.position - b.position)
    const pictures = (parsed.data.pictures ?? [])
      .filter((entry, index, all) => shown.has(entry.slide) && entry.shows?.trim() && all.findIndex((other) => other.slide === entry.slide) === index)
      .map((entry) => ({ position: entry.slide, shows: entry.shows!.trim() }))
      .sort((a, b) => a.position - b.position)
    const instead = (Array.isArray(parsed.data.instead) ? parsed.data.instead : [])
      .flatMap((entry) => {
        const read = insteadEntrySchema.safeParse(entry)
        return read.success && !(copiedWork(read.data.copy_of) && showsCopyOfAWork(read.data.subject)) ? [read.data] : []
      })
      .filter((entry, index, all) => shown.has(entry.slide) && entry.subject.trim() && all.findIndex((other) => other.slide === entry.slide) === index)
      .map((entry) => ({ position: entry.slide, subject: entry.subject.trim() }))
      .sort((a, b) => a.position - b.position)
    // ENG-1822 — never slide 1 itself (the anchor), each slide once, in order.
    const typeMismatch = options.typeCheck
      ? (parsed.data.type_mismatch ?? [])
        .filter((entry, index, all) => entry.slide !== slides[0].position && shown.has(entry.slide) && all.findIndex((other) => other.slide === entry.slide) === index)
        .map((entry) => ({ position: entry.slide, ...(entry.note?.trim() ? { note: entry.note.trim() } : {}) }))
        .sort((a, b) => a.position - b.position)
      : []
    return { status: 'checked', repeats, unrelated, pictures, ...(instead.length > 0 ? { instead } : {}), ...(typeMismatch.length > 0 ? { typeMismatch } : {}) }
  } catch (error) {
    return { status: 'unavailable', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }
  }
}

/**
 * ENG-2241 — the third look at a pair of slides the repeat check has contradicted itself on. Production, 8–25 Nov:
 * of 129 decks checked again after a redraw, 37 had 68 pairs flagged that the first look had cleared, on pictures
 * nobody had redrawn (c231cce6: a cap close-up and a mug beside the cover's bottle), and 24 of 46 pairs the first
 * look had flagged were cleared the same way. Two looks out of three decide. It never sees a pair only one look has
 * judged, it says "same" when unsure, and a tie-break that cannot run leaves the flag.
 *
 * Measured 25 Nov on 13 staging decks (`PICTURE_REPEATS_MODEL`, same thumbnails), hand-labelled: all 13 pairs of
 * repeated pictures kept (one company's headquarters painted three ways, one person in two photos), 26 of 27 pairs
 * of unlike pictures told apart; 14–25 s and $0.01–0.02 a call. Two earlier wordings cleared 5 or 6 of the repeats
 * ("different buildings"): re-measure before changing this one.
 */
export async function settleDisputedPictureRepeats(
  slides: Array<{ position: number; png: Buffer }>,
  pairs: ReadonlyArray<readonly [number, number]>,
  options: { timeoutMs?: number; attribution?: CostAttribution; sameProduct?: readonly number[] } = {},
): Promise<{ status: 'checked'; same: Array<[number, number]> } | { status: 'unavailable'; reason: string }> {
  if (pairs.length === 0) return { status: 'checked', same: [] }
  if (!process.env.OPENROUTER_API_KEY?.trim()) return { status: 'unavailable', reason: 'media detector not configured' }
  try {
    const wanted = new Set(pairs.flat())
    const images = await Promise.all(slides.filter((slide) => wanted.has(slide.position)).map(async (slide) => ({
      base64: (await sharp(slide.png).resize({ width: 512, height: 640, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer()).toString('base64'),
      mimeType: 'image/jpeg',
      label: `Slide ${slide.position}:`,
    })))
    const completion = await callOpenRouterVisionWithFinishReason(
      `You settle which slides of one social carousel show the SAME PICTURE. Two earlier looks at these slides disagreed about the pairs listed.
Look only at each slide's main PICTURE, never its words, colours, layout or drawing style (every slide shares one style on purpose).
First say what each slide's picture shows: its main thing, how much of it is in view (the whole thing, or one part, and which) and the scene.
Then, for each pair, "same": true when someone swiping would feel they are shown the same picture again: the same person, building, object, product, vehicle, place or scene is the main thing on both, seen as a whole on both or with the same part on both, even from another angle, redrawn, recoloured, in another setting, as a model of it or with other things beside it. Painted pictures of one thing rarely match in detail: one company's building drawn twice with other windows, or one kind of object in another design, is still the same.
A person is the same person in any pose, place or framing.
"same": false only when the two are clearly different pictures: their main things are different kinds of thing, or one fills its picture with a close-up of one part, material, inside or step that the other does not show close up. A detail is not different because it is cropped tighter: a crop of the other picture is the same picture.
When unsure, "same": true.${options.sameProduct?.length ? productTieBreakRule(options.sameProduct) : ''}
Return one compact JSON object only.`,
      images,
      `Pairs: ${pairs.map(([a, b]) => `[${a},${b}]`).join(', ')}
Return exactly: {"pictures":[{"slide":slide number,"shows":"main thing, how much of it, the scene"}],"pairs":[{"slides":[a,b],"same":true or false}]}`,
      {
        model: PICTURE_REPEATS_MODEL,
        temperature: 0,
        maxTokens: 2048,
        reasoning: { effort: 'low', exclude: true },
        timeout: options.timeoutMs ?? 30_000,
        maxRetries: 0,
        responseFormat: { type: 'json_object' },
        tag: 'carousel.picture-repeats-tiebreak',
        ...(options.attribution ? { attribution: options.attribution } : {}),
      },
    )
    if (completion.finishReason !== 'stop') return { status: 'unavailable', reason: `tie-break unfinished (finish_reason=${completion.finishReason ?? 'missing'})` }
    const parsed = disputedPairsReplySchema.safeParse(parseAIResponse(completion.content))
    if (!parsed.success) return { status: 'unavailable', reason: 'tie-break reply could not be read' }
    // Cleared only by an explicit "false" for that pair: one left out stays the same picture.
    const cleared = (a: number, b: number) => parsed.data.pairs.some((entry) => entry.same === false && entry.slides.length === 2 && entry.slides.includes(a) && entry.slides.includes(b))
    return { status: 'checked', same: pairs.filter(([a, b]) => !cleared(a, b)).map(([a, b]) => [a, b]) }
  } catch (error) {
    return { status: 'unavailable', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }
  }
}

/** ENG-2241 — the repeat groups without the pairs a tie-break dismissed: a group that lost one is its remaining pairs. */
export function repeatsWithoutPairs(
  repeats: ReadonlyArray<{ positions: number[]; subject?: string }>,
  dismissed: ReadonlyArray<readonly [number, number]>,
): Array<{ positions: number[]; subject?: string }> {
  const gone = new Set(dismissed.map(([a, b]) => `${Math.min(a, b)},${Math.max(a, b)}`))
  return repeats.flatMap((group) => {
    const pairs = group.positions.flatMap((a, at) => group.positions.slice(at + 1).map((b) => [Math.min(a, b), Math.max(a, b)] as const))
    if (!pairs.some(([a, b]) => gone.has(`${a},${b}`))) return [group]
    return pairs.filter(([a, b]) => !gone.has(`${a},${b}`)).map(([a, b]) => ({ ...group, positions: [a, b] }))
  })
}

/** ENG-889 — {@link probeCarouselSlideMedia} on an image at a URL (a style-set reference). */
export async function probeCarouselSlideMediaAt(
  url: string,
  options: { timeoutMs?: number; attribution?: CostAttribution } = {},
): Promise<CarouselSlideMediaProbe> {
  // Before the download: an environment that cannot run the detector fetches nothing.
  if (!process.env.OPENROUTER_API_KEY?.trim()) return { status: 'unavailable', reason: 'media detector not configured' }
  const downloaded = await downloadImageAsBase64(url).catch(() => null)
  if (!downloaded) return { status: 'unavailable', reason: 'reference could not be downloaded' }
  return probeCarouselSlideMedia(Buffer.from(downloaded.base64, 'base64'), options)
}

/**
 * ENG-889 — a probe that found a PICTURE: a photograph or artwork big enough to be the slide's
 * image, not a chart, a screenshot or a decorative mark.
 */
export function slideMediaIsPicture(probe: CarouselSlideMediaProbe): boolean {
  return probe.status === 'found'
    && (probe.mediaType === 'editorial_photo' || probe.mediaType === 'generated_illustration')
    && probe.area >= MIN_MEDIA_AREA
    && probe.confidence >= 0.5
}

/**
 * ENG-2233 PR B (Andre, 22 Nov: "Style set is illustrated" is an exception to photo-style pictures) — a style
 * set whose every picture is a drawing: at least one STYLE reference was read with a picture, and every one
 * read with a picture is artwork that would not pass for a photograph. Unread references do not count either
 * way. Production, 14 days to 22 Nov: one set read drawn on all 32 of its slides; every other set read
 * photographic on every slide.
 */
export function styleReferencesReadDrawn(probes: readonly CarouselSlideMediaProbe[]): boolean {
  const pictures = probes.filter(slideMediaIsPicture)
  return pictures.length > 0
    && pictures.every((probe) => probe.status === 'found' && probe.mediaType === 'generated_illustration' && probe.photoreal === false)
}

/**
 * ENG-2231 (staging 22 Nov, "Design 13 Dark Line-Art Explainer") — a set's cover and its inside pages are two looks:
 * Design 13's cover is a photograph and its inside pages are line art with drawn figures, so the whole-set rule
 * read the set photographic and every inside picture (and a likeness) came out photo-real. The inside pages are
 * drawn when every picture on the INSIDE references is a drawing; the cover only when the whole set is.
 */
export function styleSetDrawnByPage(params: {
  /** Each reference read (null when the read timed out), keyed by its URL. */
  probes: ReadonlyMap<string, CarouselSlideMediaProbe | null>
  /** The cover slide's own style reference, when it has one. */
  coverUrl?: string
}): { cover: boolean; inside: boolean; read: number; drawnUrls: string[] } {
  const entries = [...params.probes.entries()]
  const readable = (list: Array<[string, CarouselSlideMediaProbe | null]>) => {
    const read = list.filter(([, probe]) => probe !== null && probe.status !== 'unavailable')
    return { read: read.length, enough: list.length > 0 && read.length * 2 >= list.length, probes: read.map(([, probe]) => probe as CarouselSlideMediaProbe) }
  }
  const all = readable(entries)
  const cover = all.enough && styleReferencesReadDrawn(all.probes)
  const insideEntries = entries.filter(([url]) => url !== params.coverUrl)
  const inside = readable(insideEntries)
  // A reference read with a picture that is itself a drawing: the slide painted from it is drawn whatever the rest read.
  const drawnUrls = entries
    .filter(([, probe]) => probe !== null && slideMediaIsPicture(probe) && styleReferencesReadDrawn([probe]))
    .map(([url]) => url)
  return { cover, inside: cover || (inside.enough && styleReferencesReadDrawn(inside.probes)), read: all.read, drawnUrls }
}

function rejectionReason(
  candidate: CarouselPrimaryMediaCandidate,
  analysis: ReferenceSlideAnalysis,
): string | null {
  const candidateArea = area(candidate.box)
  if (candidate.confidence < MIN_CONFIDENCE) return 'media_confidence_low'
  if (candidateArea < MIN_MEDIA_AREA) return 'media_region_too_small'
  if (candidateArea > MAX_MEDIA_AREA) return 'media_region_too_large'
  if (candidate.box.x + candidate.box.width > 1 || candidate.box.y + candidate.box.height > 1) {
    return 'media_region_out_of_bounds'
  }
  const overlapsRequiredCopy = requiredEditableComponents(analysis, candidate.box).some((component) => {
    const overlap = intersectionArea(candidate.box, component.box)
    return overlap / Math.max(0.000001, area(component.box)) > MAX_REQUIRED_OVERLAP
  })
  return overlapsRequiredCopy ? 'media_overlaps_editable_copy' : null
}

async function cropMedia(source: Buffer, box: CarouselCleanPlateBox): Promise<Buffer> {
  const { width: WIDTH, height: HEIGHT } = await carouselSlideCanvas(source)
  const normalized = await sharp(source).resize(WIDTH, HEIGHT, { fit: 'fill' }).png().toBuffer()
  const left = Math.max(0, Math.floor(box.x * WIDTH))
  const top = Math.max(0, Math.floor(box.y * HEIGHT))
  const width = Math.min(WIDTH - left, Math.max(1, Math.ceil(box.width * WIDTH)))
  const height = Math.min(HEIGHT - top, Math.max(1, Math.ceil(box.height * HEIGHT)))
  return sharp(normalized).extract({ left, top, width, height }).png({ compressionLevel: 9 }).toBuffer()
}

type BoxSide = 'top' | 'right' | 'bottom' | 'left'

function clippedSides(box: CarouselCleanPlateBox, diagnostics: CarouselMediaAlphaDiagnostics): BoxSide[] {
  const contact = diagnostics.edgeContactBySide
  if (!contact) return []
  const atSlideEdge: Record<BoxSide, boolean> = {
    top: box.y <= CANVAS_EDGE_TOLERANCE,
    left: box.x <= CANVAS_EDGE_TOLERANCE,
    bottom: box.y + box.height >= 1 - CANVAS_EDGE_TOLERANCE,
    right: box.x + box.width >= 1 - CANVAS_EDGE_TOLERANCE,
  }
  return (['top', 'right', 'bottom', 'left'] as const)
    .filter((side) => !atSlideEdge[side] && contact[side] >= EDGE_CLIP_MIN_CONTACT)
}

function padSides(box: CarouselCleanPlateBox, sides: BoxSide[]): CarouselCleanPlateBox {
  const padX = box.width * EDGE_CLIP_PAD_RATIO
  const padY = box.height * EDGE_CLIP_PAD_RATIO
  const x = sides.includes('left') ? Math.max(0, box.x - padX) : box.x
  const y = sides.includes('top') ? Math.max(0, box.y - padY) : box.y
  const right = sides.includes('right') ? Math.min(1, box.x + box.width + padX) : box.x + box.width
  const bottom = sides.includes('bottom') ? Math.min(1, box.y + box.height + padY) : box.y + box.height
  return { x, y, width: right - x, height: bottom - y }
}

interface MediaExtraction {
  candidate: CarouselPrimaryMediaCandidate
  base: Buffer
  opaqueMedia: Buffer
  alpha: CarouselMediaAlphaResult
}

async function extractAt(
  cleanBackground: Buffer,
  candidate: CarouselPrimaryMediaCandidate,
  base: Buffer,
): Promise<MediaExtraction> {
  const [opaqueMedia, alpha] = await Promise.all([
    cropMedia(cleanBackground, candidate.box),
    extractCarouselMediaAlpha({ mediaPresent: cleanBackground, mediaAbsent: base, box: candidate.box }),
  ])
  return { candidate, base, opaqueMedia, alpha }
}

async function extractWithEdgeRecovery(params: {
  cleanBackground: Buffer
  candidate: CarouselPrimaryMediaCandidate
  analysis: ReferenceSlideAnalysis
  baseFor: (box: CarouselCleanPlateBox) => Promise<Buffer | null>
  firstBase: Buffer
}): Promise<{ extraction: MediaExtraction; reasonCodes: string[] }> {
  const first = await extractAt(params.cleanBackground, params.candidate, params.firstBase)
  if (first.alpha.status !== 'masked') return { extraction: first, reasonCodes: [first.alpha.reasonCode] }
  const sides = clippedSides(params.candidate.box, first.alpha.diagnostics)
  if (sides.length === 0) return { extraction: first, reasonCodes: [] }
  const padded = { ...params.candidate, box: padSides(params.candidate.box, sides) }
  if (rejectionReason(padded, params.analysis)) return { extraction: first, reasonCodes: [] }
  const paddedBase = await params.baseFor(padded.box)
  if (!paddedBase) return { extraction: first, reasonCodes: [] }
  const retried = await extractAt(params.cleanBackground, padded, paddedBase)
  if (retried.alpha.status !== 'masked') return { extraction: first, reasonCodes: [] }
  return {
    extraction: retried,
    reasonCodes: clippedSides(padded.box, retried.alpha.diagnostics).length > 0 ? ['media_edge_clipped'] : [],
  }
}

function extractedRecovery(
  result: { extraction: MediaExtraction; reasonCodes: string[] },
  baseMethod: 'deterministic_patch' | GraphicModel,
): CarouselPrimaryMediaRecovery {
  const { candidate, base, opaqueMedia, alpha } = result.extraction
  return {
    status: 'extracted',
    candidate: alpha.status === 'masked' ? { ...candidate, fit: 'contain' } : candidate,
    mediaBytes: alpha.status === 'masked' ? alpha.mediaBytes : opaqueMedia,
    baseBackgroundBytes: base,
    baseMethod,
    mediaMethod: alpha.status === 'masked' ? 'alpha_matte' : 'rectangular_crop',
    alphaDiagnostics: alpha.diagnostics,
    alphaMaskBytes: alpha.status === 'masked' ? alpha.maskBytes : undefined,
    alphaHeatmapBytes: alpha.status === 'masked' ? alpha.heatmapBytes : undefined,
    reasonCodes: result.reasonCodes,
  }
}

async function generatedBaseWithoutMedia(params: {
  sourceImageUrl: string
  candidate: CarouselPrimaryMediaCandidate
  headline: string
  canvas: CarouselSlideCanvas
}): Promise<{ bytes: Buffer; model: GraphicModel }> {
  const { box } = params.candidate
  const { width: WIDTH, height: HEIGHT, aspectRatio } = params.canvas
  const generated = await generateGraphicImage({
    model: DEFAULT_GPT_IMAGE_MODEL,
    prompt: `Reconstruct a clean editable ${aspectRatio} carousel background from this finished slide.

Remove every readable word, number, logo, watermark, badge label, and slide counter. Also remove the single primary visual asset inside normalized box x=${box.x.toFixed(4)}, y=${box.y.toFixed(4)}, width=${box.width.toFixed(4)}, height=${box.height.toFixed(4)}. Continue the surrounding background, grid, panel, texture, palette, lighting, and borders naturally through that rectangle. Do not add replacement copy, logos, charts, photos, people, icons, or new objects. Preserve everything outside the removed regions.

The original headline begins "${params.headline.slice(0, 120)}"; it is removal context only and must not appear.`,
    aspectRatio,
    resolution: '1K',
    quality: 'medium',
    referenceImageUrls: [params.sourceImageUrl],
    referenceLabels: ['finished_slide_to_media_free_base'],
    budgetMs: 150_000,
    usageTag: 'carousel.media-free-base',
  })
  return {
    bytes: await sharp(generated.bytes).resize(WIDTH, HEIGHT, { fit: 'cover' }).png().toBuffer(),
    model: generated.model,
  }
}

export async function recoverPrimaryCarouselMediaLayer(params: {
  source: Buffer
  cleanBackground: Buffer
  sourceImageUrl: string
  headline: string
  analysis: ReferenceSlideAnalysis
}): Promise<CarouselPrimaryMediaRecovery> {
  let candidate = candidateFromAnalysis(params.analysis)
  const initialRejection = candidate ? rejectionReason(candidate, params.analysis) : null
  let detectorFailed = false
  if (!candidate || initialRejection) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let focusedCandidate: CarouselPrimaryMediaCandidate | null
      try {
        focusedCandidate = await recoverCandidateWithGemini(params.source)
      } catch (error) {
        detectorFailed = true
        const message = error instanceof Error ? error.message.toLocaleLowerCase() : String(error).toLocaleLowerCase()
        const transient = ['timeout', 'timed out', 'rate limit', '429', '503', 'temporar'].some((token) => message.includes(token))
        if (!transient) break
        continue
      }
      if (focusedCandidate && !rejectionReason(focusedCandidate, params.analysis)) {
        candidate = focusedCandidate
        break
      }
      break
    }
  }
  if (!candidate) return {
    status: 'fallback',
    reasonCodes: detectorFailed ? ['media_detector_failed'] : ['media_not_detected'],
  }

  const rejected = rejectionReason(candidate, params.analysis)
  if (rejected) return {
    status: 'fallback', candidate,
    reasonCodes: detectorFailed ? [rejected, 'media_detector_failed'] : [rejected],
  }

  const cleanBackground = params.cleanBackground
  const deterministicFor = (box: CarouselCleanPlateBox) => createDeterministicCarouselPatch(cleanBackground, [box])
  const deterministic = await deterministicFor(candidate.box)
  if (deterministic) {
    return extractedRecovery(await extractWithEdgeRecovery({
      cleanBackground,
      candidate,
      analysis: params.analysis,
      baseFor: deterministicFor,
      firstBase: deterministic,
    }), 'deterministic_patch')
  }

  try {
    const generated = await generatedBaseWithoutMedia({
      sourceImageUrl: params.sourceImageUrl,
      candidate,
      headline: params.headline,
      canvas: await carouselSlideCanvas(params.source),
    })
    // Only the picture's own rectangle takes generated pixels; the rest of the base stays the clean plate.
    const generatedFor = (box: CarouselCleanPlateBox) =>
      compositeGeneratedRegions({ original: cleanBackground, generated: generated.bytes, boxes: [box] })
    return extractedRecovery(await extractWithEdgeRecovery({
      cleanBackground,
      candidate,
      analysis: params.analysis,
      baseFor: generatedFor,
      firstBase: await generatedFor(candidate.box),
    }), generated.model)
  } catch {
    return { status: 'fallback', candidate, reasonCodes: ['media_reconstruction_rejected'] }
  }
}
