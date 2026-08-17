/**
 * Derived help facts — the single place volatile product facts become help content.
 *
 * The Help Assistant used to hand-copy prices, model names, and credit costs into a 138-line
 * prompt string. Nothing linked that string to the app, so every product change since ~March 2026
 * silently invalidated part of it: the prompt advertised Seedance 1.5 (hidden), a 6-step Create
 * wizard (a redirect), and Standard as the popular tier (it is Pro).
 *
 * Every renderer here reads a constant that ALREADY drives the UI. There is no parallel registry —
 * that would recreate the same bug at one remove. A price change in `PRICING_TIERS` or a new entry
 * in `AI_VIDEO_MODELS` flows into both help surfaces with no content edit.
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
  PROVIDER_LABELS,
  type Provider,
} from '@/lib/ai/ai-video-models'
import {
  AI_IMAGE_MODELS,
  IMAGE_CREDITS_PER_IMAGE,
  MAX_BATCH_SIZE,
  maxBatchFor,
  type ImageModelId,
} from '@/lib/ai/ai-image-models'
import { AI_VOICE_MODELS, calculateVoiceCreditCost } from '@/lib/ai/ai-voice-models'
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
const PIPELINE_EXCLUDED_IMAGE_MODELS: readonly ImageModelId[] = []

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

/** Video credit rates, derived by asking the costing function rather than restating its rule. */
export function renderVideoCosts(): string {
  const rate720 = calculateVideoCreditCost('', 1, '720p')
  const rate1080 = calculateVideoCreditCost('', 1, '1080p')
  const example = calculateVideoCreditCost('', 5, '720p')
  return [
    `- AI Video: ${rate720} credit per second at 720p, ${rate1080} credits per second at 1080p`,
    `  (a 5-second 720p clip costs ${example} credits)`,
  ].join('\n')
}

// ── Images ──────────────────────────────────────────────────────────────────

export function renderImageModels(surface: ImageSurface): string {
  const ids = (Object.keys(AI_IMAGE_MODELS) as ImageModelId[]).filter(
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

export function renderImageCosts(): string {
  const unit = IMAGE_CREDITS_PER_IMAGE === 1 ? 'credit' : 'credits'
  // The batch ceiling is per-model, not global: MAX_BATCH_SIZE is only the Seedream cap, and the
  // route enforces `maxBatchFor(model)`. Name every model whose cap differs rather than quoting
  // the ceiling alone — the old wording promised 4 images from a model that returns 1.
  const exceptions = (Object.keys(AI_IMAGE_MODELS) as ImageModelId[])
    .filter((id) => maxBatchFor(id) !== MAX_BATCH_SIZE)
    .map((id) => `${AI_IMAGE_MODELS[id].label}: ${maxBatchFor(id)} per request`)
  const suffix = exceptions.length > 0 ? ` (${exceptions.join('; ')})` : ''
  return `- AI Image: ${IMAGE_CREDITS_PER_IMAGE} ${unit} per image, up to ${MAX_BATCH_SIZE} images per batch${suffix}`
}

// ── Voice ─────────────────────────────────────────────────────────────────

/** Selectable voice models and cost rules, derived from the same registry as Voice Studio. */
export function renderVoiceModels(): string {
  return Object.values(AI_VOICE_MODELS)
    .map(
      (model) =>
        `- ${model.name} — Voices: ${model.voices.map((voice) => voice.label).join(', ')}`
    )
    .join('\n')
}

export function renderVoiceCosts(): string {
  return Object.values(AI_VOICE_MODELS)
    .map((model) => {
      const example = calculateVoiceCreditCost(model.id, model.wordsPerCredit)
      return `- AI Voice (${model.name}): ${model.wordsPerCredit} words per credit (${model.wordsPerCredit} words cost ${example} ${example === 1 ? 'credit' : 'credits'})`
    })
    .join('\n')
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
