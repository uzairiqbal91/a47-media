/**
 * The Studio model registry (ENG-721).
 *
 * Three headline models plus the catalogue fallback. Every option here was confirmed against
 * Higgsfield's estimate validator on 2026-09-18 (it validates without enqueueing), so the
 * composer shows exactly what each model accepts — nothing greyed out, nothing invented.
 *
 * Pricing: Kling and Grok are priced by Higgsfield's estimate endpoint at submit time; the
 * numbers here are for the on-screen preview (Kling's re-read from that endpoint on 2026-09-26). Seedance 2.5 is token-metered and the estimate
 * endpoint returns only a formula, so {@link seedanceUsd} computes it.
 */

import { CLIP_MAX_SECONDS } from './clips'
import { isSourceRole, type StudioAssetKind, type StudioInput, type StudioInputRole, type StudioKind } from './types'

export type StudioOptionSpec =
  | { type: 'choice'; label: string; choices: readonly string[]; labels?: Record<string, string>; default: string; help?: string }
  | { type: 'range'; label: string; min: number; max: number; step: number; default: number; suffix: string }
  | { type: 'boolean'; label: string; default: boolean; help?: string }

export type StudioOptions = Record<string, string | number | boolean>

export interface StudioModel {
  id: string
  title: string
  tagline: string
  kind: StudioKind
  featured: boolean
  /** Which prompt guide feeds "Enhance my prompt". */
  guide: 'seedance' | 'kling' | 'grok' | 'generic'
  promptMaxChars: number
  supports: {
    startFrame: boolean
    endFrame: boolean
    /** Max reference pictures, 0 when none. */
    references: number
    /** Max reference video clips and sound clips (ENG-831); absent means none. */
    videoReferences?: number
    audioReferences?: number
    /** Start/end pictures and references are separate modes, never sent together. */
    framesOrReferences?: boolean
    /** Edits or extends an existing video (ENG-832). */
    videoEdit?: boolean
    /** A start picture sets the video's shape: the shape setting is not sent with one (ENG-834). */
    startFrameSetsShape?: boolean
    /** What a reference video changes (Kling O3, ENG-833); absent means nothing does. */
    videoReferenceRules?: VideoReferenceRules
    /** A person's picture takes on a video's movement (Kling Motion Control, ENG-834). */
    motionControl?: MotionControlRules
    proTier: boolean
  }
  options: Record<string, StudioOptionSpec>
  /** One line for the model card. */
  priceNote: string
}

/**
 * With a reference video, Kling O3 takes fewer pictures beside it, needs the clip to be 3–10 s,
 * makes up to 10 s, and makes no new sound; the clip's own sound can carry over (on staging on
 * 2026-09-26 a 5 s clip's sound track came back on its 5 s result). Higgsfield refuses an 11th second
 * or a 5th picture.
 */
export interface VideoReferenceRules {
  pictures: number
  clipSeconds: { min: number; max: number }
  maxDuration: number
}

/**
 * Motion Control (ENG-834): one picture of the person (the start role) and one motion video (a video
 * reference) of 3–30 s. Facing as in the picture, Kling uses at most 10 s of the video.
 */
export interface MotionControlRules {
  clipSeconds: { min: number; max: number }
  maxSecondsFacingPicture: number
}

export const SEEDANCE_25: StudioModel = {
  id: 'seedance-2.5',
  title: 'Seedance 2.5',
  tagline: 'Cinematic, sound, up to 30 s',
  kind: 'video',
  featured: true,
  guide: 'seedance',
  promptMaxChars: 2000,
  // Higgsfield takes 30 pictures, 10 videos and 10 sounds; Studio keeps the composer to what a
  // person can follow and Enhance can name (ENG-831).
  supports: {
    startFrame: true,
    endFrame: true,
    references: 9,
    videoReferences: 3,
    audioReferences: 3,
    framesOrReferences: true,
    videoEdit: true,
    startFrameSetsShape: true,
    proTier: false,
  },
  options: {
    aspect_ratio: { type: 'choice', label: 'Shape', choices: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'], default: '16:9' },
    duration: { type: 'range', label: 'Length', min: 4, max: 30, step: 1, default: 5, suffix: 's' },
    resolution: { type: 'choice', label: 'Quality', choices: ['480p', '720p'], default: '720p' },
    generate_audio: { type: 'boolean', label: 'Sound', default: true, help: 'Dialogue, ambience and effects generated with the picture' },
  },
  priceNote: 'About $2.30 per 5 s at 720p, $1.00 at 480p (list price)',
}

export const KLING_30: StudioModel = {
  id: 'kling-3.0',
  title: 'Kling 3.0',
  tagline: 'Motion, people, long takes',
  kind: 'video',
  featured: true,
  guide: 'kling',
  promptMaxChars: 2500,
  // An end picture rides on Kling 3.0's own image-to-video; a video clip goes to Kling O3 (ENG-833).
  supports: {
    startFrame: true,
    endFrame: true,
    references: 9,
    videoReferences: 1,
    videoReferenceRules: { pictures: 4, clipSeconds: { min: 3, max: 10 }, maxDuration: 10 },
    framesOrReferences: true,
    startFrameSetsShape: true,
    proTier: true,
  },
  options: {
    aspect_ratio: { type: 'choice', label: 'Shape', choices: ['16:9', '9:16', '1:1'], default: '16:9' },
    duration: { type: 'range', label: 'Length', min: 3, max: 15, step: 1, default: 5, suffix: 's' },
    sound: { type: 'choice', label: 'Sound', choices: ['on', 'off'], labels: { on: 'On', off: 'Off' }, default: 'on' },
    pro: { type: 'boolean', label: 'Pro quality', default: false, help: 'Higher fidelity, about a third more per second' },
  },
  priceNote: '$0.35 per 5 s standard, $0.46 pro (with sound) until 1 Oct; then $0.63 and $0.84',
}

export const GROK_IMAGINE_20: StudioModel = {
  id: 'grok-imagine-2.0',
  title: 'Grok Imagine 2.0',
  tagline: 'Fast, sharp, edits pictures too',
  kind: 'image',
  featured: true,
  guide: 'grok',
  promptMaxChars: 2000,
  supports: { startFrame: false, endFrame: false, references: 10, proTier: false },
  options: {
    aspect_ratio: { type: 'choice', label: 'Shape', choices: ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '2:1', '1:2'], default: '16:9' },
    resolution: { type: 'choice', label: 'Quality', choices: ['1k', '2k'], labels: { '1k': '1K', '2k': '2K' }, default: '1k' },
  },
  priceNote: '$0.06 per picture at 1K, $0.08 at 2K',
}

/**
 * Grok Imagine Video 1.5 (ENG-834): text, one start picture, or up to 7 reference pictures, never a
 * start picture with references (Higgsfield refuses the mix). 1080p is left out: Higgsfield refuses it
 * with references, and 720p keeps one rule for every tab. No sound clip: on staging (2026-09-26) the
 * same two pictures and prompt came back fine without one and failed within seconds with one (xAI
 * lists custom sound as "on request"). Grok makes its own sound either way.
 */
export const GROK_VIDEO_15: StudioModel = {
  id: 'grok-imagine-video-1.5',
  title: 'Grok Imagine Video',
  tagline: 'Quick clips from words or pictures',
  kind: 'video',
  featured: true,
  // Plain words for its pictures: no tag form is confirmed for Grok video on Higgsfield.
  guide: 'generic',
  promptMaxChars: 2000,
  supports: { startFrame: true, endFrame: false, references: 7, framesOrReferences: true, startFrameSetsShape: true, proTier: false },
  options: {
    aspect_ratio: { type: 'choice', label: 'Shape', choices: ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3'], default: '16:9' },
    duration: { type: 'range', label: 'Length', min: 1, max: 15, step: 1, default: 5, suffix: 's' },
    resolution: { type: 'choice', label: 'Quality', choices: ['480p', '720p'], default: '720p' },
  },
  priceNote: '$0.40 per 5 s at 480p, $0.70 at 720p',
}

/**
 * Kling 3.0 Motion Control (ENG-834): the person in a picture takes on every move of a video. The
 * result runs as long as the video's usable motion, so there is no length setting. Higgsfield's
 * estimate cannot price it (HTTP 500 on 2026-09-26) and a job's status carries no cost, so the price
 * is its published per-second rate for the video's length, marked "about".
 */
export const KLING_30_MOTION: StudioModel = {
  id: 'kling-3.0-motion',
  title: 'Kling Motion Control',
  tagline: 'A person copies a video’s moves',
  kind: 'video',
  featured: true,
  guide: 'kling',
  promptMaxChars: 2500,
  supports: {
    startFrame: true,
    endFrame: false,
    references: 0,
    videoReferences: 1,
    motionControl: { clipSeconds: { min: 3, max: 30 }, maxSecondsFacingPicture: 10 },
    proTier: true,
  },
  options: {
    character_orientation: { type: 'choice', label: 'Faces', choices: ['video', 'image'], labels: { video: 'Like the video', image: 'Like the picture' }, default: 'video' },
    keep_original_sound: { type: 'choice', label: 'Video’s sound', choices: ['yes', 'no'], labels: { yes: 'Keep', no: 'Off' }, default: 'yes' },
    pro: { type: 'boolean', label: 'Pro quality', default: false, help: 'Higher fidelity, about a third more' },
  },
  priceNote: 'About $0.35 per 5 s of motion video ($0.46 pro) until 1 Oct; then $0.63 ($0.84)',
}

// New models go after the first video model: the composer opens on the first one of each kind.
export const FEATURED_MODELS: readonly StudioModel[] = [SEEDANCE_25, KLING_30, KLING_30_MOTION, GROK_IMAGINE_20, GROK_VIDEO_15]

/** The longest motion video Motion Control takes with these settings: 10 s facing like the picture. */
export function motionSecondsLimit(model: StudioModel, options: StudioOptions): number | null {
  const rules = model.supports.motionControl
  if (!rules) return null
  return options.character_orientation === 'image' ? rules.maxSecondsFacingPicture : rules.clipSeconds.max
}

/**
 * Why a motion video is too long for these settings, or null: facing like the picture, Motion Control
 * takes up to 10 s of it (ENG-834). One rule for the composer, the recent-video picker and the route.
 */
export function motionClipRefusal(model: StudioModel, options: StudioOptions, seconds: number): string | null {
  const rules = model.supports.motionControl
  if (!rules || options.character_orientation !== 'image' || seconds <= rules.maxSecondsFacingPicture + CLIP_ROUNDING_SECONDS) return null
  return `Facing like the picture, ${model.title} takes up to ${rules.maxSecondsFacingPicture} s of video, and this one is ${seconds.toFixed(1)} s. Pick “Like the video”, or a shorter clip.`
}

/** A catalogue model we know nothing about beyond its slug: prompt, optional picture, generic settings. */
export function catalogueModel(slug: string, title: string, kind: StudioKind, operationTypes: string[]): StudioModel {
  const takesImage = operationTypes.some((op) => op === 'image2video' || op === 'image_edit')
  return {
    id: `catalogue:${slug}`,
    title,
    tagline: slug,
    kind,
    featured: false,
    guide: 'generic',
    promptMaxChars: 2000,
    supports: { startFrame: takesImage, endFrame: false, references: 0, proTier: false },
    options:
      kind === 'video'
        ? {
            aspect_ratio: { type: 'choice', label: 'Shape', choices: ['16:9', '9:16', '1:1'], default: '16:9' },
            duration: { type: 'range', label: 'Length', min: 3, max: 15, step: 1, default: 5, suffix: 's' },
          }
        : {
            aspect_ratio: { type: 'choice', label: 'Shape', choices: ['16:9', '9:16', '1:1', '4:3', '3:4'], default: '16:9' },
          },
    priceNote: 'Priced by Higgsfield when you press Generate',
  }
}

export function findFeaturedModel(id: string): StudioModel | null {
  return FEATURED_MODELS.find((m) => m.id === id) ?? null
}

/**
 * True when the chosen shape is not sent: on a model whose start picture sets the shape
 * (`buildSubmission` drops `aspect_ratio` there). Reference modes send the shape, and these models
 * never take a start picture and references together.
 */
export function shapeFollowsStartFrame(model: StudioModel, inputs: readonly { role: StudioInputRole }[]): boolean {
  if (!model.supports.startFrameSetsShape) return false
  return inputs.some((i) => i.role === 'start') && !inputs.some((i) => i.role === 'reference')
}

/** The settings an enhanced prompt is written for (ENG-829); a change to any other leaves it valid. */
export function enhanceRelevantOptions(
  model: StudioModel,
  options: StudioOptions,
  inputs: readonly { role: StudioInputRole; kind?: StudioAssetKind }[],
): StudioOptions {
  const out: StudioOptions = {}
  const task = sourceTask(inputs)
  for (const key of ['aspect_ratio', 'duration', 'generate_audio', 'sound', 'character_orientation', 'keep_original_sound']) {
    if (options[key] === undefined) continue
    if (key === 'aspect_ratio' && (shapeFollowsStartFrame(model, inputs) || task)) continue
    // An edit keeps the video's length; an extension's length is what it adds.
    if (key === 'duration' && task === 'edit') continue
    out[key] = options[key]
  }
  // Beside a reference video Kling makes up to 10 s and no new sound, whatever the settings say (ENG-833).
  const rules = videoReferenceRules(model, inputs)
  if (rules && out.sound !== undefined) out.sound = 'off'
  if (rules && out.duration !== undefined && Number(out.duration) > rules.maxDuration) out.duration = rules.maxDuration
  return out
}

/** The rules a reference video brings, when the inputs send one to a model that has them (ENG-833). */
export function videoReferenceRules(model: StudioModel, inputs: readonly { role: StudioInputRole; kind?: StudioAssetKind }[]): VideoReferenceRules | null {
  const rules = model.supports.videoReferenceRules
  return rules && inputs.some((i) => i.role === 'reference' && i.kind === 'video') ? rules : null
}

/** Whether the inputs edit or extend a video (ENG-832), from the source video's role. */
export function sourceTask(inputs: readonly { role: StudioInputRole }[]): 'edit' | 'extend' | null {
  const role = inputs.find((i) => isSourceRole(i.role))?.role
  return role && isSourceRole(role) ? role : null
}

export function defaultOptions(model: StudioModel): StudioOptions {
  const out: StudioOptions = {}
  for (const [key, spec] of Object.entries(model.options)) out[key] = spec.default
  return out
}

/** Coerce and validate options against the model's specs; unknown keys are dropped. */
export function normalizeOptions(model: StudioModel, raw: unknown): { options: StudioOptions; error: string | null } {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const options: StudioOptions = {}
  for (const [key, spec] of Object.entries(model.options)) {
    const value = source[key]
    if (value === undefined || value === null) {
      options[key] = spec.default
      continue
    }
    if (spec.type === 'choice') {
      if (typeof value !== 'string' || !spec.choices.includes(value)) {
        return { options, error: `${spec.label} must be one of ${spec.choices.join(', ')}.` }
      }
      options[key] = value
    } else if (spec.type === 'range') {
      const n = typeof value === 'number' ? value : Number(value)
      if (!Number.isFinite(n) || n < spec.min || n > spec.max) {
        return { options, error: `${spec.label} must be between ${spec.min} and ${spec.max}.` }
      }
      options[key] = Math.round(n / spec.step) * spec.step
    } else {
      options[key] = value === true || value === 'true'
    }
  }
  return { options, error: null }
}

/** The length of video clip a model takes, if it limits it: Kling O3's reference, Motion Control's motion. */
export function clipRange(model: StudioModel): { min: number; max: number } | null {
  return model.supports.videoReferenceRules?.clipSeconds ?? model.supports.motionControl?.clipSeconds ?? null
}

/** A container's own rounding (a 10 s render measures 10.04 s) is the only slack on Kling's clip range. */
const CLIP_ROUNDING_SECONDS = 0.1

/** Whether a reference clip is a length the model takes (Kling: 3–10 s, ENG-833). An unmeasured clip is refused elsewhere. */
export function clipFitsModel(model: StudioModel, seconds: number | null): boolean {
  const clip = clipRange(model)
  return !clip || seconds === null || (seconds >= clip.min - CLIP_ROUNDING_SECONDS && seconds <= clip.max + CLIP_ROUNDING_SECONDS)
}

/** How many references of a kind a model takes (ENG-831); `withVideo`: beside a reference video (ENG-833). */
export function referenceLimit(model: StudioModel, kind: StudioAssetKind, withVideo = false): number {
  if (kind === 'video') return model.supports.videoReferences ?? 0
  if (kind === 'audio') return model.supports.audioReferences ?? 0
  return withVideo && model.supports.videoReferenceRules ? model.supports.videoReferenceRules.pictures : model.supports.references
}

/**
 * Seedance names references by kind and upload order within that kind: @Image 1, @Video 1,
 * @Audio 1. One numbering for the composer's chips, Enhance's labels and Generate's link pointers.
 */
export function seedanceReferenceTokens(kinds: readonly StudioAssetKind[]): string[] {
  const n: Record<StudioAssetKind, number> = { image: 0, video: 0, audio: 0 }
  return kinds.map((kind) => {
    n[kind] += 1
    return `@${kind === 'video' ? 'Video' : kind === 'audio' ? 'Audio' : 'Image'} ${n[kind]}`
  })
}

/** Measured seconds of reference video, which Seedance bills as input (ENG-831). */
export function referenceVideoSecondsOf(items: readonly { role: StudioInputRole; kind: StudioAssetKind; durationSeconds: number | null }[]): number {
  return items.reduce((sum, i) => (i.role === 'reference' && i.kind === 'video' ? sum + (i.durationSeconds ?? 0) : sum), 0)
}

export interface ResolvedInputs {
  startUrl: string | null
  endUrl: string | null
  /** Reference pictures, in order. */
  referenceUrls: string[]
  /** Reference video and sound clips, in order (ENG-831; Kling takes one video, ENG-833). */
  referenceVideoUrls: string[]
  referenceAudioUrls: string[]
  /** The video a Seedance edit or extension works on, and which (ENG-832). */
  sourceUrl: string | null
  sourceTask: 'edit' | 'extend' | null
}

export interface Submission {
  endpoint: string
  body: Record<string, unknown>
}

const SEEDANCE_DIMENSIONS: Record<string, Record<string, [number, number]>> = {
  '480p': { '16:9': [854, 480], '9:16': [480, 854], '1:1': [480, 480], '4:3': [640, 480], '3:4': [480, 640], '21:9': [1120, 480] },
  '720p': { '16:9': [1280, 720], '9:16': [720, 1280], '1:1': [720, 720], '4:3': [960, 720], '3:4': [720, 960], '21:9': [1680, 720] },
}


/**
 * Seedance 2.5 list price from Higgsfield's published formula: billable tokens =
 * ceil((input video seconds + generated seconds) × width × height × 24 / 1024), at $0.0214 per
 * 1,000 tokens, or $0.01284 when reference video is sent. Picture and sound references cost
 * nothing. Any account discount Higgsfield applies makes the real charge lower, never higher.
 */
export function seedanceUsd(options: StudioOptions, inputVideoSeconds = 0, output: { seconds?: number; aspect?: string } = {}): number {
  const resolution = String(options.resolution ?? '720p')
  const aspect = output.aspect ?? String(options.aspect_ratio ?? '16:9')
  const seconds = output.seconds ?? Number(options.duration ?? 5)
  // Higgsfield uses up to 30 s of reference video, however long the clips are together.
  const inputSeconds = Math.min(Math.max(0, inputVideoSeconds), CLIP_MAX_SECONDS)
  const [w, h] = SEEDANCE_DIMENSIONS[resolution]?.[aspect] ?? SEEDANCE_DIMENSIONS['720p']['16:9']
  const tokens = Math.ceil(((seconds + inputSeconds) * w * h * 24) / 1024)
  return Math.round((tokens / 1000) * (inputSeconds > 0 ? 0.01284 : 0.0214) * 100) / 100
}

/** What a job's price needs to know about its clips, beyond their roles. */
export interface StudioMedia {
  /** Reference pictures sent: Grok video charges a little for each (ENG-834). */
  referencePictures?: number
  /** Reference video clips sent (ENG-833). */
  referenceVideos?: number
  /** Their measured seconds, which Seedance bills (ENG-831). */
  referenceVideoSeconds?: number
  source?: SourceClip | null
}

/** The measured facts of the video a Seedance edit or extension works on (ENG-832). */
export interface SourceClip {
  task: 'edit' | 'extend'
  seconds: number
  width: number | null
  height: number | null
}

/** Seedance's own shape nearest a video's, which an edit or extension keeps. */
export function nearestSeedanceAspect(width: number | null, height: number | null): string {
  if (!width || !height) return '16:9'
  const ratio = Math.log(width / height)
  const shapes = SEEDANCE_25.options.aspect_ratio.type === 'choice' ? SEEDANCE_25.options.aspect_ratio.choices : ['16:9']
  let best = shapes[0]
  for (const shape of shapes) {
    const [w, h] = shape.split(':').map(Number)
    const [bw, bh] = best.split(':').map(Number)
    if (Math.abs(Math.log(w / h) - ratio) < Math.abs(Math.log(bw / bh) - ratio)) best = shape
  }
  return best
}

/**
 * On-screen preview before Generate, and the price a Seedance job is counted at. Kling and Grok are
 * re-priced by Higgsfield at submit. `media`: how many reference video clips are sent (which puts
 * Kling on its video-reference rate) and their measured length, and the video an edit or extension
 * works on — billed as input, in its own shape; an edit's output is its length.
 */
export function previewUsd(
  model: StudioModel,
  options: StudioOptions,
  inputs: StudioInput[],
  media: StudioMedia = {},
): number {
  if (model.id === SEEDANCE_25.id) {
    const source = media.source
    if (source) {
      return seedanceUsd(options, source.seconds, {
        aspect: nearestSeedanceAspect(source.width, source.height),
        seconds: source.task === 'edit' ? source.seconds : undefined,
      })
    }
    return seedanceUsd(options, media.referenceVideoSeconds ?? 0)
  }
  if (model.id === KLING_30.id) {
    const tier = options.pro ? 'pro' : 'std'
    const sound = options.sound === 'off' ? 'off' : 'on'
    const perSecond =
      (media.referenceVideos ?? 0) > 0
        ? KLING_USD_PER_SECOND.videoReference[tier]
        : inputs.some((i) => i.role === 'reference')
          ? KLING_USD_PER_SECOND.imageReference[tier][sound]
          : KLING_USD_PER_SECOND.v3[tier][sound]
    return Math.round(klingPerSecond(perSecond) * Number(options.duration ?? 5) * 100) / 100
  }
  if (model.id === GROK_IMAGINE_20.id) {
    const base = options.resolution === '2k' ? 0.08 : 0.06
    const refs = inputs.filter((i) => i.role === 'reference').length
    return Math.round((base + refs * 0.02) * 100) / 100
  }
  if (model.id === KLING_30_MOTION.id) {
    // Higgsfield's published Motion Control rate ($0.0693 a second standard, $0.0924 pro, the same as
    // Kling 3.0 with sound; its estimate cannot price it) for the video's measured whole seconds, past a
    // container's own rounding (a 5 s video measures 5.04 s). A longer video than the settings take is
    // refused, never priced short. "About": Kling bills the usable motion, which can be a little less.
    const seconds = Math.ceil(Math.max(0, (media.referenceVideoSeconds ?? 0) - CLIP_ROUNDING_SECONDS))
    return Math.round(klingPerSecond(KLING_USD_PER_SECOND.v3[options.pro ? 'pro' : 'std'].on) * seconds * 100) / 100
  }
  if (model.id === GROK_VIDEO_15.id) {
    // Higgsfield's estimate, 2026-09-26: $0.08 a second at 480p, $0.14 at 720p, about a cent a
    // picture (a start picture or a reference).
    const perSecond = options.resolution === '480p' ? 0.08 : 0.14
    const pictures = (media.referencePictures ?? 0) + (inputs.some((i) => i.role === 'start') ? 1 : 0)
    return Math.round((perSecond * Number(options.duration ?? 5) + 0.01 * pictures) * 100) / 100
  }
  return 0
}

/**
 * Kling prices per second, read from Higgsfield's free estimate on 2026-09-26: 3.0 (text, start and
 * end pictures alike), O3 image reference, and O3 video reference (no new sound; the clip's own length
 * is not billed). Higgsfield's model pages show these as 45% off until 1 October 2026, then the
 * standard rates ($0.126 a second standard with sound, $0.168 pro, $0.084 and $0.112 without).
 */
const KLING_USD_PER_SECOND = {
  v3: { std: { on: 0.0693, off: 0.0462 }, pro: { on: 0.0924, off: 0.0616 } },
  imageReference: { std: { on: 0.0616, off: 0.0462 }, pro: { on: 0.077, off: 0.0616 } },
  videoReference: { std: 0.0693, pro: 0.0924 },
} as const

const KLING_DISCOUNT_ENDS_AT = Date.UTC(2026, 9, 1)

/**
 * A Kling rate as charged at `at`: the discounted rate until 1 October 2026, the standard one after.
 * Kling jobs are re-priced by Higgsfield at submit; Motion Control's are not (it has no estimate), so
 * its recorded price, and the running balance, depend on this date being right.
 */
export function klingPerSecond(discounted: number, at = Date.now()): number {
  return at < KLING_DISCOUNT_ENDS_AT ? discounted : discounted / 0.55
}

/** Rough wall-clock guess for the ETA before we have measured jobs of this model. */
export function fallbackEtaSeconds(model: StudioModel, options: StudioOptions): number {
  if (model.kind === 'image') return 20
  const seconds = Number(options.duration ?? 5)
  return Math.round(60 + seconds * 12)
}

/**
 * How long the result runs when a clip sets it instead of the Length setting (ENG-838): Motion
 * Control copies the motion video's length, and a Seedance edit keeps the video's own. Null otherwise.
 */
export function resultSecondsFromClip(model: StudioModel, media: StudioMedia): number | null {
  if (model.supports.motionControl) return media.referenceVideoSeconds || null
  if (media.source?.task === 'edit') return media.source.seconds || null
  return null
}

/**
 * A job's expected render time: the model's measured average, unless a clip sets the result's
 * length. That average mixes 3 s and 30 s results, so the job's own length guesses better (ENG-838).
 */
export function jobEtaSeconds(model: StudioModel | null, options: StudioOptions, media: StudioMedia, measured: number | undefined): number {
  if (!model) return measured ?? 90
  const seconds = resultSecondsFromClip(model, media)
  if (seconds) return fallbackEtaSeconds(model, { ...options, duration: seconds })
  return measured ?? fallbackEtaSeconds(model, options)
}

/**
 * Seedance picks edit or extension from the prompt's wording, and fails a job whose words point the
 * other way (TaskTypeMismatch). So every edit or extension opens with its task, the same way every
 * time: "Edit @Video 1: …" / "Extend @Video 1: …", unless the prompt already opens with that word.
 * Applied when the job is stored, so the length check and the gallery see what is sent.
 */
export function withTaskOpening(prompt: string, task: 'edit' | 'extend'): string {
  const verb = task === 'edit' ? 'Edit' : 'Extend'
  return new RegExp(`^\\s*${verb}\\b`, 'i').test(prompt) ? prompt : `${verb} @Video 1: ${prompt}`
}

/** A Seedance 2.5 edit or extension of `sourceUrl` (ENG-832): its shape and, for an edit, its length are the video's own. */
function seedanceVideoTask(task: 'edit' | 'extend', prompt: string, options: StudioOptions, inputs: ResolvedInputs): Submission {
  const body: Record<string, unknown> = {
    // Stored with its opening already; applied again for a row stored before that.
    prompt: withTaskOpening(prompt, task),
    video_url: inputs.sourceUrl,
    resolution: String(options.resolution),
    generate_audio: options.generate_audio === true,
  }
  if (task === 'extend') body.duration = Number(options.duration)
  if (inputs.referenceUrls.length > 0) body.image_urls = inputs.referenceUrls
  return { endpoint: `bytedance/seedance-2.5/video-${task}`, body }
}

/** Why a model cannot take the clips it was given, or null: only Seedance edits, and each takes so many clips. */
function clipRefusal(model: StudioModel, inputs: ResolvedInputs): string | null {
  if (inputs.sourceUrl && !model.supports.videoEdit) return `${model.title} does not edit or extend videos.`
  const videos = model.supports.videoReferences ?? 0
  const sounds = model.supports.audioReferences ?? 0
  if (inputs.referenceVideoUrls.length > videos) {
    return videos === 0 ? `${model.title} does not take video clips.` : `${model.title} takes up to ${videos} video ${videos === 1 ? 'clip' : 'clips'}.`
  }
  if (inputs.referenceAudioUrls.length > sounds) {
    return sounds === 0 ? `${model.title} does not take sound clips.` : `${model.title} takes up to ${sounds} sound ${sounds === 1 ? 'clip' : 'clips'}.`
  }
  return null
}

/** Where a Kling job with a reference video is sent (ENG-833). */
export const KLING_VIDEO_REFERENCE_ENDPOINT = 'kling-video/o3/video-reference'

/**
 * Kling's video reference makes no new sound and keeps the reference clip's own. Andre's rule
 * (2026-09-26): Sound on keeps it, Sound off makes the saved video silent. The same rule that sends a
 * clip to the video reference decides it (a clip sent to a model with video-reference rules), never a
 * stored endpoint a lost write could leave stale. Higgsfield's video reference takes no sound field
 * (every one tried was ignored by its estimate, 2026-09-26), so Studio strips the saved file.
 */
export function outputMustBeSilent(model: StudioModel | null, options: StudioOptions, inputs: readonly { role: StudioInputRole; kind?: StudioAssetKind }[]): boolean {
  return !!model && options.sound === 'off' && !!videoReferenceRules(model, inputs)
}

/** Kling O3 video reference (ENG-833): one clip, up to four pictures, up to 10 s, and no sound setting. */
function klingVideoReference(prompt: string, options: StudioOptions, inputs: ResolvedInputs): { submission: Submission; error: null } | { submission: null; error: string } {
  const rules = KLING_30.supports.videoReferenceRules as VideoReferenceRules
  if (inputs.referenceUrls.length > rules.pictures) {
    return { submission: null, error: `Kling takes up to ${rules.pictures} pictures beside a video clip.` }
  }
  if (Number(options.duration) > rules.maxDuration) {
    return { submission: null, error: `With a video clip, Kling makes up to ${rules.maxDuration} s.` }
  }
  const body: Record<string, unknown> = {
    prompt,
    video_urls: inputs.referenceVideoUrls,
    duration: Number(options.duration),
    aspect_ratio: String(options.aspect_ratio),
    // Higgsfield's default here is pro: the tier is always sent.
    mode: options.pro ? 'pro' : 'std',
  }
  if (inputs.referenceUrls.length > 0) body.image_urls = inputs.referenceUrls
  return { submission: { endpoint: KLING_VIDEO_REFERENCE_ENDPOINT, body }, error: null }
}

/**
 * Grok Imagine Video 1.5 (ENG-834): text; a start picture (its shape is the picture's); or reference
 * pictures, in the chosen shape. Anything that does not fit is refused, never trimmed.
 */
function grokVideo(model: StudioModel, prompt: string, options: StudioOptions, inputs: ResolvedInputs): { submission: Submission; error: null } | { submission: null; error: string } {
  const { referenceUrls, startUrl } = inputs
  if (inputs.endUrl) return { submission: null, error: `${model.title} takes no end picture.` }
  // Its own refusal, whatever the model's limits say: a sound clip failed every staging job.
  if (inputs.referenceAudioUrls.length > 0) return { submission: null, error: `${model.title} does not take sound clips.` }
  if (referenceUrls.length > model.supports.references) {
    return { submission: null, error: `${model.title} takes up to ${model.supports.references} reference pictures.` }
  }
  if (referenceUrls.length > 0 && startUrl) return { submission: null, error: `${model.title} takes a start picture or references, not both.` }
  const body: Record<string, unknown> = { prompt, duration: Number(options.duration), resolution: String(options.resolution) }
  if (startUrl) body.image_url = startUrl
  else body.aspect_ratio = String(options.aspect_ratio)
  if (referenceUrls.length > 0) body.image_urls = referenceUrls
  return { submission: { endpoint: 'xai/grok-imagine-video/v1.5/reference-to-video', body }, error: null }
}

/** Build the exact Higgsfield request. Returns an error instead of a body when inputs do not fit. */
export function buildSubmission(
  model: StudioModel,
  prompt: string,
  options: StudioOptions,
  inputs: ResolvedInputs,
): { submission: Submission; error: null } | { submission: null; error: string } {
  const trimmed = prompt.trim()
  if (!trimmed) return { submission: null, error: 'Write what you want to see first.' }
  if (trimmed.length > model.promptMaxChars) {
    return { submission: null, error: `Keep the prompt under ${model.promptMaxChars} characters for ${model.title}.` }
  }

  // Sending the rest of a job without a clip it was given would be a paid job missing its inputs.
  const clipError = clipRefusal(model, inputs)
  if (clipError) return { submission: null, error: clipError }

  if (model.id === SEEDANCE_25.id && inputs.sourceUrl && inputs.sourceTask) {
    return { submission: seedanceVideoTask(inputs.sourceTask, trimmed, options, inputs), error: null }
  }

  if (model.id === SEEDANCE_25.id) {
    const body: Record<string, unknown> = {
      prompt: trimmed,
      duration: Number(options.duration),
      resolution: String(options.resolution),
      generate_audio: options.generate_audio === true,
    }
    const { referenceUrls, referenceVideoUrls, referenceAudioUrls } = inputs
    if (referenceUrls.length + referenceVideoUrls.length + referenceAudioUrls.length > 0) {
      body.aspect_ratio = String(options.aspect_ratio)
      if (referenceUrls.length > 0) body.image_urls = referenceUrls
      if (referenceVideoUrls.length > 0) body.video_urls = referenceVideoUrls
      if (referenceAudioUrls.length > 0) body.audio_urls = referenceAudioUrls
      return { submission: { endpoint: 'bytedance/seedance-2.5/reference-to-video', body }, error: null }
    }
    if (inputs.startUrl) {
      body.image_url = inputs.startUrl
      if (inputs.endUrl) body.end_image_url = inputs.endUrl
      return { submission: { endpoint: 'bytedance/seedance-2.5/image-to-video', body }, error: null }
    }
    body.aspect_ratio = String(options.aspect_ratio)
    return { submission: { endpoint: 'bytedance/seedance-2.5/text-to-video', body }, error: null }
  }

  if (model.id === KLING_30.id) {
    const tier = options.pro ? 'pro' : 'std'
    if (inputs.referenceVideoUrls.length > 0) return klingVideoReference(trimmed, options, inputs)
    const body: Record<string, unknown> = {
      prompt: trimmed,
      duration: Number(options.duration),
      sound: options.sound === 'off' ? 'off' : 'on',
    }
    if (inputs.referenceUrls.length > 0) {
      body.image_urls = inputs.referenceUrls.slice(0, 9)
      body.aspect_ratio = String(options.aspect_ratio)
      body.mode = tier
      return { submission: { endpoint: 'kling-video/o3/image-reference', body }, error: null }
    }
    if (inputs.startUrl) {
      body.image_url = inputs.startUrl
      // Kling 3.0 takes the end picture itself, so the model and price stay the same (ENG-833).
      if (inputs.endUrl) body.last_image_url = inputs.endUrl
      return { submission: { endpoint: `kling-video/v3.0/${tier}/image-to-video`, body }, error: null }
    }
    body.aspect_ratio = String(options.aspect_ratio)
    return { submission: { endpoint: `kling-video/v3.0/${tier}/text-to-video`, body }, error: null }
  }

  if (model.id === GROK_VIDEO_15.id) return grokVideo(model, trimmed, options, inputs)

  if (model.id === KLING_30_MOTION.id) {
    // Both are required, and nothing else is taken: a job that does not fit is refused, never trimmed.
    if (!inputs.startUrl || inputs.referenceVideoUrls.length !== 1) {
      return { submission: null, error: `${model.title} needs a picture of the person and a video of the movement.` }
    }
    if (inputs.endUrl || inputs.referenceUrls.length > 0) {
      return { submission: null, error: `${model.title} takes the person’s picture and the motion video only.` }
    }
    return {
      submission: {
        endpoint: `kling-video/v3/motion-control/${options.pro ? 'pro' : 'std'}`,
        body: {
          prompt: trimmed,
          image_url: inputs.startUrl,
          video_url: inputs.referenceVideoUrls[0],
          character_orientation: options.character_orientation === 'image' ? 'image' : 'video',
          keep_original_sound: options.keep_original_sound === 'no' ? 'no' : 'yes',
        },
      },
      error: null,
    }
  }

  if (model.id === GROK_IMAGINE_20.id) {
    const body: Record<string, unknown> = {
      prompt: trimmed,
      aspect_ratio: String(options.aspect_ratio),
      resolution: String(options.resolution),
    }
    if (inputs.referenceUrls.length > 0) body.image_urls = inputs.referenceUrls.slice(0, 10)
    return { submission: { endpoint: 'xai/grok-imagine-image-2.0', body }, error: null }
  }

  if (model.id.startsWith('catalogue:')) {
    const endpoint = model.id.slice('catalogue:'.length)
    const body: Record<string, unknown> = { prompt: trimmed }
    for (const [key, value] of Object.entries(options)) body[key] = value
    if (inputs.startUrl) body.image_url = inputs.startUrl
    return { submission: { endpoint, body }, error: null }
  }

  return { submission: null, error: `Unknown model ${model.id}.` }
}
