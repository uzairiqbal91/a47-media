/**
 * Derived help facts — the single place volatile product facts become help content.
 *
 * Every renderer here reads a constant that ALREADY drives the UI. There is no parallel registry —
 * that would recreate the same bug at one remove. A price change in `PRICING_TIERS` or a new entry
 * in `AI_VIDEO_MODELS` flows into Help & Docs with no content edit.
 *
 * Rules for anything added here:
 *   1. Import the fact; never transcribe it. If you type a number, you have written the next bug.
 *   2. Pure functions only — no I/O, no clock, no randomness. Same inputs, byte-identical output.
 *   3. If a cost is computed at request time rather than stored in a constant, it does NOT get a
 *      renderer. The narrative says the cost is shown on the generate screen before you confirm.
 */
import { PRICING_TIERS, DEFAULT_CREDIT_BALANCE } from '@/lib/credits/constants'
import { CONTENT_CREDIT_COSTS } from '@/lib/credits/content-costs'
import {
  AI_VIDEO_MODELS,
  calculateVideoCreditCost,
  HAPPYHORSE_R2V_MAX_REFERENCE_IMAGES,
  PROVIDER_LABELS,
  type ModelId,
  type Provider,
} from '@/lib/ai/ai-video-models'
import {
  AI_IMAGE_MODELS,
  GPT_IMAGE_2_QUALITIES,
  GPT_IMAGE_2_SIZES,
  IMAGE_CREDITS_PER_IMAGE,
  isGptImageModelId,
  HIGH_QUALITY_IMAGE_CREDITS,
  MAX_BATCH_SIZE,
  MAX_REFERENCE_IMAGES,
  maxBatchFor,
  maxReferenceImagesFor,
  VALID_MODELS,
  type ImageModelId,
} from '@/lib/ai/ai-image-models'
import { AI_VOICE_MODELS, calculateVoiceCreditCost } from '@/lib/ai/ai-voice-models'
import { musicCredits } from '@/lib/ai/music-model'
import {
  AUDIO_SCENE_DURATION,
  AUDIO_SCENE_MAX_PROMPT_CHARS,
  AUDIO_SCENE_MAX_REFERENCES,
  AUDIO_SCENE_MAX_REFERENCE_BYTES,
  AUDIO_SCENE_MAX_REFERENCE_SECONDS,
  calculateAudioSceneCredits,
} from '@/lib/ai/audio-scene-model'
import { accountMenuItems, navItems, staffOnlyNavItems } from '@/lib/dashboard/nav-items'
import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'

/** Audience tier. Derived server-side from `publishers.is_staff` — never client-asserted. */
export type HelpTier = 'self-serve' | 'staff'

/**
 * Which surface an image-model list describes.
 *   - `studio`   — the AI Images page (`/dashboard/ai-images`), where every model is selectable.
 *   - `pipeline` — automated content generation. Auto-routing still omits Seedream 5.0 Pro,
 *                  but an operator or Mission Control may select it explicitly for reference-
 *                  guided carousel generation and subsequent localized edits.
 */
export type ImageSurface = 'studio' | 'pipeline'

/** Models unavailable to automated pipelines, including explicit operator selection. */
const PIPELINE_EXCLUDED_IMAGE_MODELS: readonly ImageModelId[] = ['nano-banana-flash']

const perCreditFormat = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 3,
})

const creditsFormat = new Intl.NumberFormat('en-US')

/** `720P` and `720p` both appear across provider configs; users read one spelling. */
function normalizeResolution(choice: string): string {
  return choice.replace(/P$/, 'p')
}

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

// ── Video ───────────────────────────────────────────────────────────────────

/** A model a user can actually pick. `hidden` entries stay in the registry so historical rows
 *  still render a label, but they must never be offered as a choice. */
export function visibleVideoModels(): Array<{
  id: string
  label: string
  provider: Provider
  description: string
  minDuration: number
  maxDuration: number
  resolutions: readonly string[]
}> {
  return Object.entries(AI_VIDEO_MODELS)
    .filter(([, model]) => !('hidden' in model && model.hidden === true))
    .map(([id, model]) => ({
      id,
      label: model.label,
      provider: model.provider,
      description: model.description,
      minDuration: model.options.duration.min,
      maxDuration: model.options.duration.max,
      resolutions: model.options.resolution.choices,
    }))
}

/**
 * The selectable AI Video roster. Filters `hidden: true`, which is why the anti-rot guard targets
 * this OUTPUT rather than banning the string "Seedance 1.5" — that is a legitimate registry entry.
 */
export function renderVideoModels(): string {
  const lines = visibleVideoModels().map((m) => {
    const providerLabel = PROVIDER_LABELS[m.provider]
    const duration =
      m.minDuration === m.maxDuration
        ? `${m.minDuration}s`
        : `${m.minDuration}–${m.maxDuration}s`
    const resolutions = m.resolutions.map(normalizeResolution).join(' / ')
    // Registry descriptions lead with the provider ("BytePlus — multimodal references…"), which
    // we already render. Strip that prefix rather than saying it twice on every line.
    const detail = m.description.startsWith(`${providerLabel} — `)
      ? m.description.slice(providerLabel.length + 3)
      : m.description
    return `- ${m.label} (${providerLabel}) — ${duration}, ${resolutions}. ${detail}`
  })
  return lines.join('\n')
}

type VideoOption = {
  choices?: readonly string[]
  default: unknown
  min?: number
  max?: number
}

function videoOptions(model: (typeof AI_VIDEO_MODELS)[ModelId]): Record<string, VideoOption> {
  return model.options as Record<string, VideoOption>
}

function videoChoiceList(option: VideoOption | undefined): string | null {
  return option?.choices?.map(normalizeResolution).join(' / ') ?? null
}

function videoDuration(model: (typeof AI_VIDEO_MODELS)[ModelId], options: Record<string, VideoOption>): string {
  if (model.provider === 'google') return 'Duration: approximately 10s, set by the model'
  if ('genjutsu' in model) return 'Duration: follows the clip (4–30s; longer clips use the first 30s)'
  if ('motionControl' in model && model.motionControl === true) return 'Duration: follows the motion video'
  const option = options.duration
  if (!option || option.min === undefined || option.max === undefined) return ''
  return option.min === option.max
    ? `Duration: ${option.min}s`
    : `Duration: ${option.min}–${option.max}s`
}

function videoInputSummary(model: (typeof AI_VIDEO_MODELS)[ModelId]): string {
  if (model.provider === 'google') {
    return 'Optional images in Generate; required video in Edit video'
  }
  if ('genjutsu' in model && model.genjutsu === 'restyle') {
    return 'Required clip; pick a style; up to 5 extra pictures'
  }
  if ('genjutsu' in model) {
    return 'Required clip and 1–8 pictures'
  }
  if ('motionControl' in model && model.motionControl === true) {
    return 'Required motion video and appearance image'
  }
  if ('supportsMultimodalRefs' in model && model.supportsMultimodalRefs === true) {
    return 'Optional multimodal references (images, video, or audio); optional first/last frames'
  }
  if ('supportsReferenceImages' in model && model.supportsReferenceImages === true) {
    return `Optional first/last frames; optional scene/style reference images (up to ${model.maxReferenceImages})`
  }
  if ('supportsFirstLastFrame' in model && model.supportsFirstLastFrame === true) {
    return 'Optional first/last frames'
  }
  if (model.requiresImage) return 'Required source image'
  if (model.modelId === AI_VIDEO_MODELS['happyhorse-1.1-r2v'].modelId) {
    return `Required 1–${HAPPYHORSE_R2V_MAX_REFERENCE_IMAGES} reference images`
  }
  if (model.requiresReferences) return 'Required 1–5 reference images'
  return 'No reference media'
}

/** Detailed image/video choice guide for Help & Docs. Every value comes from the same
 * registries and capability helpers that drive the creation forms and request validation. */
export function renderVideoCapabilities(): string {
  return (Object.keys(AI_VIDEO_MODELS) as ModelId[])
    .filter((id) => !('hidden' in AI_VIDEO_MODELS[id] && AI_VIDEO_MODELS[id].hidden === true))
    .map((id) => {
      const model = AI_VIDEO_MODELS[id]
      const options = videoOptions(model)
      const details = [videoInputSummary(model)]
      const ratio = videoChoiceList(options.ratio)
      if (ratio) details.push(`Aspect ratio: ${ratio}`)
      else if (model.requiresImage) details.push('Aspect ratio follows the source image')
      else if ('motionControl' in model && model.motionControl === true) details.push('Aspect ratio follows the motion inputs')
      if ('strictFrameRatio' in model && model.strictFrameRatio) {
        details.push('Frame-guided aspect ratio follows the first/last frame')
      }
      const duration = videoDuration(model, options)
      if (duration) details.push(duration)
      const resolution = videoChoiceList(options.resolution)
      if (resolution) details.push(`Resolution: ${resolution}`)
      if (options.quantity?.max !== undefined) {
        const quantity = options.quantity.max
        details.push(`Up to ${quantity} video${quantity === 1 ? '' : 's'} per request`)
      } else {
        details.push('1 video per request')
      }
      if (options.generateAudio) {
        const label = id === 'kling-3-0-motion' ? 'Keep original sound' : 'Output sound'
        details.push(`${label}: ${options.generateAudio.default ? 'on' : 'off'} by default`)
      } else if (model.provider === 'google' || id === 'kling-3-0-turbo') {
        details.push('Audio generated automatically; no audio toggle')
      } else if ('supportsAudio' in model && model.supportsAudio === true) {
        details.push('Native audio is always on; optional custom audio track')
      }
      // Wan's form shows DashScope Prompt Extend and hides the Sparkles Enhance button.
      if (options.promptExtend) details.push('Prompt Extend available')
      else details.push('Prompt enhancement available')
      return `- ${model.label} (${PROVIDER_LABELS[model.provider]}) — ${details.join('; ')}`
    })
    .join('\n')
}

/** Video credit rates, derived by asking the costing function rather than restating its rule. */
export function renderVideoCosts(): string {
  const rate720 = calculateVideoCreditCost('', 1, '720p')
  const rate1080 = calculateVideoCreditCost('', 1, '1080p')
  const seedance720 = calculateVideoCreditCost('seedance-2-0', 1, '720p')
  const seedance1080 = calculateVideoCreditCost('seedance-2-0', 1, '1080p')
  const rate4kSeedance = calculateVideoCreditCost('seedance-2-0', 1, '4k')
  const rate4kKling = calculateVideoCreditCost('kling-3-0', 1, '4k')
  const example = calculateVideoCreditCost('', 5, '720p')
  return [
    `- AI Video: ${rate720} credit per second at 720p, ${rate1080} credits per second at 1080p`,
    `  Seedance 2.0: ${seedance720} credits per second at 720p, ${seedance1080} at 1080p (unused credits come back once the clip's real cost is known)`,
    `  4K: ${rate4kSeedance} credits per second on Seedance 2.0, ${rate4kKling} on Kling 3.0/Omni`,
    `  (a 5-second 720p clip costs ${example} credits)`,
  ].join('\n')
}

// ── Images ──────────────────────────────────────────────────────────────────

export function renderImageModels(surface: ImageSurface): string {
  const ids = VALID_MODELS.filter(
    (id) => surface === 'studio' || !PIPELINE_EXCLUDED_IMAGE_MODELS.includes(id)
  )
  const models = ids
    .map((id) => {
      const m = AI_IMAGE_MODELS[id]
      return `- ${m.label} (${m.provider}) — ${m.description}`
    })
    .join('\n')
  return surface === 'pipeline'
    ? `${models}\n- Pipeline routing note — Seedream 5.0 Pro requires explicit operator or agent selection; auto-routing does not choose it.`
    : models
}

/** Detailed image model choice guide for Help & Docs. */
export function renderImageCapabilities(): string {
  return VALID_MODELS
    .map((id) => {
      const model = AI_IMAGE_MODELS[id]
      const details = [`Optional reference images (up to ${maxReferenceImagesFor(id)})`]
      if (id === 'seedream' || id === 'seedream-pro') {
        details.push('Fixed 2K output')
      } else {
        const sizes = Object.keys(GPT_IMAGE_2_SIZES).join(' / ')
        details.push(`Aspect ratio: ${sizes}`)
      }
      if (isGptImageModelId(id)) {
        details.push(`Quality: ${Object.keys(GPT_IMAGE_2_QUALITIES).map(titleCase).join(', ')}`)
      }
      const quantity = maxBatchFor(id)
      details.push(`Up to ${quantity} image${quantity === 1 ? '' : 's'} per request`)
      if (id === 'seedream') details.push('Negative prompt available')
      details.push('Prompt enhancement available')
      return `- ${model.label} (${model.provider}) — ${details.join('; ')}`
    })
    .join('\n')
}

export function renderImageCosts(): string {
  const unit = IMAGE_CREDITS_PER_IMAGE === 1 ? 'credit' : 'credits'
  // The batch ceiling is per-model, not global: MAX_BATCH_SIZE is only the Seedream cap, and the
  // route enforces `maxBatchFor(model)`. Name every model whose cap differs rather than quoting
  // the ceiling alone — the old wording promised 4 images from a model that returns 1.
  const exceptions = VALID_MODELS
    .filter((id) => maxBatchFor(id) !== MAX_BATCH_SIZE)
    .map((id) => `${AI_IMAGE_MODELS[id].label}: ${maxBatchFor(id)} per request`)
  const suffix = exceptions.length > 0 ? ` (${exceptions.join('; ')})` : ''
  return `- AI Image: ${IMAGE_CREDITS_PER_IMAGE} ${unit} per image (${HIGH_QUALITY_IMAGE_CREDITS} at High quality on GPT models), up to ${MAX_BATCH_SIZE} images per batch${suffix}`
}

/** Plain-language Auto mode guide, with the reference limit and credit wording sourced from
 * the same image constants used by Studio and its request validation. */
export function renderImageAutoMode(): string {
  return `Auto is the recommended starting point if you're unsure which model to choose. Add a plain-language prompt, choose an image count, and optionally add up to ${MAX_REFERENCE_IMAGES} reference images. Configure is free. It shows the selected model, format, quality, reason, warnings, and expected credits before you generate. Generate uses the exact configuration shown and does not silently switch models. Manual remains available when you want direct control.`
}

// ── Voice ─────────────────────────────────────────────────────────────────

/** Selectable voice models and cost rules, derived from the same registry as Audio Studio. */
export function renderVoiceModels(): string {
  return Object.values(AI_VOICE_MODELS)
    .filter((model) => model.available)
    .map(
      (model) =>
        `- ${model.name} — Voices: ${model.voices.map((voice) => voice.label).join(', ')}`
    )
    .join('\n')
}

export function renderVoiceCosts(): string {
  return Object.values(AI_VOICE_MODELS)
    .filter((model) => model.available)
    .map((model) => {
      const rate = model.charsPerCredit
      if (rate === null) throw new Error(`Selectable voice model has no credit rate: ${model.id}`)
      const example = calculateVoiceCreditCost(model.id, rate)
      return `- Voiceover (${model.name}): ${rate.toLocaleString()} characters per credit (${rate.toLocaleString()} characters cost ${example} ${example === 1 ? 'credit' : 'credits'})`
    })
    .join('\n')
}

export function renderAudioSceneCapabilities(): string {
  const maxReferenceMegabytes = AUDIO_SCENE_MAX_REFERENCE_BYTES / (1024 * 1024)
  return [
    `- Sound Scene (Seed Audio 1.0): Turn a direct brief into one mixed audio track with speech, ambience, and sound effects. Prompts can be up to ${AUDIO_SCENE_MAX_PROMPT_CHARS.toLocaleString()} characters.`,
    `- Sound Scene duration: ${AUDIO_SCENE_DURATION.min}–${AUDIO_SCENE_DURATION.max} seconds requested, with ${AUDIO_SCENE_DURATION.presets.join(', ')} second presets.`,
    `- Sound Scene references: Add up to ${AUDIO_SCENE_MAX_REFERENCES} compatible audio references. Each reference can contribute up to ${AUDIO_SCENE_MAX_REFERENCE_SECONDS} seconds and must be no larger than ${maxReferenceMegabytes} MB.`,
    `- Sound Scene image mode: When Image is available, use one PNG, JPEG, or WebP image instead of audio references; the image must be no larger than ${maxReferenceMegabytes} MB.`,
    '- Sound Scene timing: When Timing is available, insert 100-millisecond dialogue windows that place the following line between its start and end times.',
    '- Sound Scene output: MP3 audio with optional speech rate, loudness, and pitch controls.',
  ].join('\n')
}

export function renderAudioSceneCosts(): string {
  return `- Sound Scene (Seed Audio 1.0): 1 credit per started 30 seconds of requested duration (30 seconds cost ${calculateAudioSceneCredits(30)} credit; 31 seconds cost ${calculateAudioSceneCredits(31)} credits; 120 seconds cost ${calculateAudioSceneCredits(120)} credits)`
}

export function renderMusicCosts(): string {
  return `- Music: 30-second clip costs ${musicCredits('clip')} credit; longer track costs ${musicCredits('full')} credits. Longer-track duration is approximate.`
}

// ── Credits & pricing ───────────────────────────────────────────────────────

export function renderContentCosts(): string {
  return (Object.keys(CONTENT_CREDIT_COSTS) as Array<keyof typeof CONTENT_CREDIT_COSTS>)
    .map((format) => {
      const cost = CONTENT_CREDIT_COSTS[format]
      return `- ${titleCase(format)} output: ${cost} ${cost === 1 ? 'credit' : 'credits'}`
    })
    .join('\n')
}

/** Credit packages, including which one is flagged popular — the exact fact the old hand-copied
 *  prompt got wrong (it said Standard; the constant says Pro). */
export function renderPricingTiers(): string {
  return PRICING_TIERS.map((tier) => {
    const popular = 'isPopular' in tier && tier.isPopular ? ' — Most Popular' : ''
    return `- ${tier.name}: ${creditsFormat.format(tier.credits)} credits for $${tier.price} (${perCreditFormat.format(tier.perCredit)}/credit)${popular}`
  }).join('\n')
}

export function renderNewAccountBalance(): string {
  return `New accounts start with ${DEFAULT_CREDIT_BALANCE} credits.`
}

// ── Navigation ──────────────────────────────────────────────────────────────

export function renderNav(tier: HelpTier): string {
  const sections = [
    `PRIMARY NAVIGATION:\n${renderNavItems(navItems)}`,
    `ACCOUNT MENU:\n${renderNavItems(accountMenuItems)}`,
  ]
  if (tier === 'staff') sections.push(`STAFF NAVIGATION:\n${renderNavItems(staffOnlyNavItems)}`)
  return sections.join('\n\n')
}

/**
 * Every route the nav can reach, for validating the client-supplied `pathname` hint.
 * Pathname is a non-privileged convenience: it lets the assistant answer "how do I do this here?"
 * It is matched against this list before it can reach the prompt, so it cannot become an
 * injection vector. Privilege NEVER comes from the client.
 */
export function knownRoutes(tier: HelpTier = 'self-serve'): readonly string[] {
  return navItemsFor(tier).map((item) => item.href)
}

/**
 * Nav entries visible to a tier. Staff-only entries are withheld from self-serve everywhere,
 * including pathname resolution: a self-serve caller who posts `pathname: '/mission-control'`
 * must not get "The user is on Mission Control" back in their prompt. The tier is already
 * resolved server-side by the time either helper runs, so there is no reason to be tier-blind.
 */
function navItemsFor(tier: HelpTier) {
  const shared = [...navItems, ...accountMenuItems]
  return tier === 'staff' ? [...shared, ...staffOnlyNavItems] : shared
}

function renderNavItems(items: readonly { label: string; href: string }[]): string {
  return items.map((item) => `- ${item.label} — ${item.href}`).join('\n')
}

/** The nav label for a validated pathname, or null when it matches nothing known to that tier. */
export function navLabelForPath(
  pathname: string | null | undefined,
  tier: HelpTier = 'self-serve'
): string | null {
  if (typeof pathname !== 'string' || !pathname.startsWith('/')) return null
  const all = navItemsFor(tier)
  // Longest href first so `/dashboard/settings` never shadows a longer sibling route.
  const match = [...all]
    .sort((a, b) => b.href.length - a.href.length)
    .find((item) => pathname === item.href || (
      item.href !== DEFAULT_DASHBOARD_ROUTE && pathname.startsWith(`${item.href}/`)
    ))
  return match?.label ?? null
}
