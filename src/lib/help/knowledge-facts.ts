/**
 * Derived help facts — the single place volatile product facts become help content.
 *
 * Every renderer here reads a constant that ALREADY drives the UI. There is no parallel registry —
 * that would recreate the same bug at one remove. A price change in `PAID_PLANS` or a new entry
 * in `AI_VIDEO_MODELS` flows into Help & Docs with no content edit.
 *
 * Rules for anything added here:
 *   1. Import the fact; never transcribe it. If you type a number, you have written the next bug.
 *   2. Pure functions only — no I/O, no clock, no randomness. Same inputs, byte-identical output.
 *   3. If a cost is computed at request time rather than stored in a constant, it does NOT get a
 *      renderer. The narrative says the cost is shown on the generate screen before you confirm.
 */
import { DEFAULT_CREDIT_BALANCE } from '@/lib/credits/constants'
import {
  AUTO_RELOAD_AMOUNT_CENTS,
  EXTRA_USAGE_AMOUNTS_USD,
  EXTRA_USAGE_VALID_MONTHS,
  PAID_PLANS as BILLING_PLANS,
  usageTimesFree,
} from '@/lib/billing/plans'
import { CONTENT_CREDIT_COSTS } from '@/lib/credits/content-costs'
import {
  CAROUSEL_SLIDE_CENTS,
  FLARE_TYPICAL_COST_USD,
  formatUsageDollars,
  imageUsageCents,
  isExactCostImageModel,
  usageCents,
  VIDEO_ENHANCE_TYPICAL_CENTS,
  videoUsageCents,
  weeklyShare,
} from '@/lib/usage/prices'
import {
  AI_VIDEO_MODELS,
  HAPPYHORSE_R2V_MAX_REFERENCE_IMAGES,
  PROVIDER_LABELS,
  type ModelId,
  type Provider,
} from '@/lib/ai/ai-video-models'
import {
  AI_IMAGE_MODELS,
  GPT_IMAGE_2_QUALITIES,
  GPT_IMAGE_2_SIZES,
  isGptImageModelId,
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
import { MCP_PUBLIC_TOOLS } from '@/lib/mcp/public-tools'

export function renderMcpTools(): string {
  return MCP_PUBLIC_TOOLS.map((tool) => `- ${tool.name}: ${tool.line}`).join('\n')
}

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

/** ENG-1142: every price below is US cents of usage from `@/lib/usage/prices`, shown in dollars. */
const usd = formatUsageDollars

/** "$1" not "$1.00" for whole-dollar plan limits; cents stay ("$3.75"). */
function usdShort(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : usd(cents)
}

/** Share of a Creator week, for scale. */
function creatorShare(cents: number): string {
  return `${weeklyShare(cents, 'creator')}% of a Creator week`
}

/** About-per-second for a model, measured over a 10-second clip so rounding does not inflate it. */
function perSecond(model: string, resolution: string, generateAudio?: boolean): string {
  return usd(Math.ceil(videoUsageCents({ model, durationSec: 10, resolution, generateAudio }) / 10))
}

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
  if ('genjutsu' in model) return `Duration: follows the clip (4–${options.duration?.max ?? 30}s; longer clips are refused)`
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

/** Video usage rates, derived by asking the price module rather than restating its rule. */
export function renderVideoCosts(): string {
  const example = videoUsageCents({ model: 'seedance-2-0', durationSec: 5, resolution: '720p' })
  return [
    '- AI Video is charged per second of finished video; a reference clip\'s seconds count too. The exact amount shows before you generate.',
    `  Seedance 2.5: about ${perSecond('seedance-2-5', '480p')} a second at 480p, ${perSecond('seedance-2-5', '720p')} at 720p, ${perSecond('seedance-2-5', '1080p')} at 1080p (held at the top of the range; what the clip did not use comes back)`,
    `  Seedance 2.0: about ${perSecond('seedance-2-0', '720p')} a second at 720p, ${perSecond('seedance-2-0', '1080p')} at 1080p, ${perSecond('seedance-2-0', '4k')} at 4K (unused usage comes back once the clip's real cost is known)`,
    `  Kling 3.0 / Omni: about ${perSecond('kling-3-0', '720p', false)} a second at 720p without sound, ${perSecond('kling-3-0', '720p', true)} with sound; ${perSecond('kling-3-0', '1080p', false)} / ${perSecond('kling-3-0', '1080p', true)} at 1080p; ${perSecond('kling-3-0', '4k')} at 4K`,
    `  HappyHorse 1.1: about ${perSecond('happyhorse-1.1-t2v', '720p')} a second at 720p, ${perSecond('happyhorse-1.1-t2v', '1080p')} at 1080p; Wan 3.0: ${perSecond('wan3.0-t2v', '720p')} / ${perSecond('wan3.0-t2v', '1080p')}; Gemini Omni Flash: ${perSecond('gemini-omni-flash', '720p')} at 720p`,
    `  Genjutsu: about ${perSecond('genjutsu-motion-transfer', '480p')} per source second at 480p, ${perSecond('genjutsu-motion-transfer', '720p')} at 720p, ${perSecond('genjutsu-motion-transfer', '1080p')} at 1080p`,
    `  Genjutsu Light: about ${perSecond('genjutsu-light-motion-transfer', '480p')} per source second at 480p, ${perSecond('genjutsu-light-motion-transfer', '720p')} at 720p, ${perSecond('genjutsu-light-motion-transfer', '1080p')} at 1080p (clips up to 15 seconds)`,
    `  (a 5-second 720p Seedance 2.0 clip uses ${usd(example)}, ${creatorShare(example)})`,
    `- Video prompt Enhance: the rewrite's exact cost, about ${usd(VIDEO_ENHANCE_TYPICAL_CENTS)} a click`,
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
  // The batch ceiling is per-model, not global: MAX_BATCH_SIZE is only the Seedream cap, and the
  // route enforces `maxBatchFor(model)`. Name every model whose cap differs rather than quoting
  // the ceiling alone — the old wording promised 4 images from a model that returns 1.
  const exceptions = VALID_MODELS
    .filter((id) => maxBatchFor(id) !== MAX_BATCH_SIZE)
    .map((id) => `${AI_IMAGE_MODELS[id].label}: ${maxBatchFor(id)} per request`)
  const suffix = exceptions.length > 0 ? ` (${exceptions.join('; ')})` : ''
  const prices = VALID_MODELS
    .map((id) => isExactCostImageModel(id)
      ? `${AI_IMAGE_MODELS[id].label} its exact cost, about ${usd(usageCents(FLARE_TYPICAL_COST_USD))} (held at up to ${usd(imageUsageCents(id, 'high'))} on High quality, the rest comes back)`
      : `${AI_IMAGE_MODELS[id].label} ${usd(imageUsageCents(id))}`)
    .join('; ')
  return `- AI Image, per image: ${prices}. Up to ${MAX_BATCH_SIZE} images per batch${suffix}`
}

/** Plain-language Auto mode guide, with the reference limit and usage wording sourced from
 * the same image constants used by Studio and its request validation. */
export function renderImageAutoMode(): string {
  return `Auto is the recommended starting point if you're unsure which model to choose. Add a plain-language prompt, choose an image count, and optionally add up to ${MAX_REFERENCE_IMAGES} reference images. Configure is free. It shows the selected model, format, quality, reason, warnings, and expected usage before you generate. Generate uses the exact configuration shown and does not silently switch models. Manual remains available when you want direct control.`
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
      const perThousand = calculateVoiceCreditCost(model.id, 1000)
      return `- Voiceover (${model.name}): ${usd(perThousand)} per 1,000 characters (about a minute), at least ${usd(calculateVoiceCreditCost(model.id, 1))} a line`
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
  return `- Sound Scene (Seed Audio 1.0): ${usd(calculateAudioSceneCredits(AUDIO_SCENE_DURATION.min) / AUDIO_SCENE_DURATION.min)} per second of requested duration (30 seconds use ${usd(calculateAudioSceneCredits(30))}; 120 seconds use ${usd(calculateAudioSceneCredits(120))})`
}

export function renderMusicCosts(): string {
  return `- Music: a 30-second clip uses ${usd(musicCredits('clip'))}; a longer track uses ${usd(musicCredits('full'))}. Longer-track duration is approximate.`
}

// ── Usage & pricing ─────────────────────────────────────────────────────────

/**
 * How usage works: a weekly limit per plan, shown as a % used, and extra usage on top. A plan's week
 * is never given as a dollar amount (ENG-1637): "about 4× the usage of Free" instead.
 */
export function renderUsagePlans(): string {
  const paid = BILLING_PLANS.map(({ plan, label }) => `${label} about ${usageTimesFree(plan)}×`).join(', ')
  return [
    '- Paid actions show their price before they run. The weekly usage bar shows how much of this week is used, as a percentage.',
    '- Never state how many dollars of usage a plan or the Free plan gives per week; describe it as a share of the week, or compared with Free.',
    '- Free: free usage every week once your email is confirmed.',
    `- Weekly usage on paid plans, compared with Free: ${paid}.`,
    '- The week resets 7 days after it started; unused weekly usage does not roll over.',
    `- Extra usage is used only after the week runs out; bought extra usage lasts ${EXTRA_USAGE_VALID_MONTHS} months.`,
  ].join('\n')
}

/** Mission Control piece prices (price list). */
export function renderContentCosts(): string {
  return (Object.keys(CONTENT_CREDIT_COSTS) as Array<keyof typeof CONTENT_CREDIT_COSTS>)
    .map((format) => {
      const cost = CONTENT_CREDIT_COSTS[format]
      return `- ${titleCase(format)} output: ${usd(cost)}`
    })
    .concat(`- Carousel slides: ${usd(CAROUSEL_SLIDE_CENTS)} a slide on top of the piece`)
    .join('\n')
}

/** The plans and extra-usage amounts Settings → Billing sells (ENG-1143), from the same constants. */
export function renderPlanPrices(): string {
  const plans = BILLING_PLANS.map((p) =>
    `- ${p.label}: ${usdShort(p.monthlyCents)} a month, about ${usageTimesFree(p.plan)}× the usage of Free`)
  const amounts = EXTRA_USAGE_AMOUNTS_USD.map((a) => `$${a}`).join(', ')
  return plans.concat(
    `- Extra usage (people on a plan): ${amounts}. $1 buys $1 of usage, valid ${EXTRA_USAGE_VALID_MONTHS} months.`,
    `- Auto-reload (optional): ${usdShort(AUTO_RELOAD_AMOUNT_CENTS)} at a time, up to a monthly limit you set.`,
  ).join('\n')
}

export function renderNewAccountBalance(): string {
  return `New accounts start with ${usd(DEFAULT_CREDIT_BALANCE)} of extra usage and free usage every week once the email is confirmed.`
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
