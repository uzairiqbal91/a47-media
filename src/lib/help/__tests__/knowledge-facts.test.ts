/**
 * U3 — the derived-facts module.
 *
 * Every assertion here derives its expected value from the source constant. That is the whole
 * point: a test reading `expect(out).toContain('$15')` is a second hand-copy of the pricing table
 * and recreates the exact bug this module exists to kill. These tests fail on real drift (a model
 * dropped from the roster, a hidden model leaking into help content) and stay green on legitimate
 * change (a new visible model, a new price).
 */
import { describe, it, expect } from 'vitest'
import {
  renderPlanPrices,
  renderContentCosts,
  renderVideoModels,
  renderVideoCapabilities,
  renderVideoCosts,
  renderImageModels,
  renderImageCapabilities,
  renderImageCosts,
  renderImageAutoMode,
  renderVoiceModels,
  renderVoiceCosts,
  renderAudioSceneCapabilities,
  renderAudioSceneCosts,
  renderNewAccountBalance,
  renderUsagePlans,
  renderNav,
  knownRoutes,
  navLabelForPath,
  visibleVideoModels,
} from '../knowledge-facts'
import { DEFAULT_CREDIT_BALANCE } from '@/lib/credits/constants'
import { PAID_PLANS, EXTRA_USAGE_AMOUNTS_USD, usageTimesFree } from '@/lib/billing/plans'
import { CONTENT_CREDIT_COSTS } from '@/lib/credits/content-costs'
import { AI_VIDEO_MODELS, PROVIDER_LABELS } from '@/lib/ai/ai-video-models'
import {
  formatUsageDollars,
  imageUsageCents,
  PLAN_WEEKLY_LIMIT_CENTS,
  videoUsageCents,
} from '@/lib/usage/prices'
import {
  AI_IMAGE_MODELS,
  MAX_BATCH_SIZE,
  MAX_REFERENCE_IMAGES,
  VALID_MODELS,
} from '@/lib/ai/ai-image-models'
import { AI_VOICE_MODELS, calculateVoiceCreditCost } from '@/lib/ai/ai-voice-models'
import { calculateAudioSceneCredits } from '@/lib/ai/audio-scene-model'
import { accountMenuItems, navItems, staffOnlyNavItems } from '@/lib/dashboard/nav-items'

const hiddenLabels = Object.values(AI_VIDEO_MODELS)
  .filter((m) => 'hidden' in m && m.hidden === true)
  .map((m) => m.label)

const visibleLabels = Object.values(AI_VIDEO_MODELS)
  .filter((m) => !('hidden' in m && m.hidden === true))
  .map((m) => m.label)

describe('renderVideoModels — hidden models never reach help content', () => {
  it('names Seedance 2.0 and never Seedance 1.5', () => {
    const out = renderVideoModels()
    expect(out).toContain('Seedance 2.0')
    expect(out).not.toContain('Seedance 1.5')
    expect(out).toContain('Wan 3.0')
    expect(out).not.toContain('Wan 2.7')
  })

  it('excludes every `hidden: true` label — so a newly hidden model is covered automatically', () => {
    const out = renderVideoModels()
    // The registry must actually be exercising this filter, or the assertion is vacuous.
    expect(hiddenLabels.length).toBeGreaterThan(0)
    for (const label of hiddenLabels) {
      // A hidden label that is a prefix of a visible one (e.g. "HappyHorse T2V" vs
      // "HappyHorse 1.1 T2V") is fine; assert the exact hidden label is absent.
      expect(out).not.toContain(`- ${label} (`)
    }
  })

  it('includes every visible entry — a new selectable model cannot be silently dropped', () => {
    const out = renderVideoModels()
    expect(visibleLabels.length).toBeGreaterThan(0)
    for (const label of visibleLabels) {
      expect(out).toContain(`- ${label} (`)
    }
  })

  it('carries each visible model’s duration bounds from the registry', () => {
    const out = renderVideoModels()
    for (const m of visibleVideoModels()) {
      const expected =
        m.minDuration === m.maxDuration
          ? `${m.minDuration}s`
          : `${m.minDuration}–${m.maxDuration}s`
      expect(out).toContain(expected)
    }
  })

  it('visibleVideoModels() and the registry agree on how many models are selectable', () => {
    expect(visibleVideoModels()).toHaveLength(visibleLabels.length)
  })
})

describe('renderVideoCosts — derived from the price module, not from its rule restated', () => {
  const perSecond = (model: string, resolution: string, generateAudio?: boolean) =>
    formatUsageDollars(Math.ceil(videoUsageCents({ model, durationSec: 10, resolution, generateAudio }) / 10))

  it('quotes the per-second usage the app actually charges, in dollars', () => {
    const out = renderVideoCosts()
    expect(out).toContain(`${perSecond('seedance-2-0', '720p')} a second at 720p`)
    expect(out).toContain(`${perSecond('seedance-2-0', '4k')} at 4K`)
    expect(out).toContain(`${perSecond('kling-3-0', '720p', false)} a second at 720p without sound`)
    expect(out).toContain(`${perSecond('kling-3-0', '720p', true)} with sound`)
    expect(out).toContain(formatUsageDollars(videoUsageCents({ model: 'seedance-2-0', durationSec: 5, resolution: '720p' })))
    expect(out).not.toMatch(/credit/i)
  })
})

describe('renderVideoCapabilities — derived from the model registry and form contracts', () => {
  it('documents every selectable model with its input and control differences', () => {
    const out = renderVideoCapabilities()

    for (const model of visibleVideoModels()) {
      expect(out).toContain(`- ${model.label} (${PROVIDER_LABELS[model.provider]})`)
    }

    expect(out).toContain('Seedance 2.0 (BytePlus) — Optional multimodal references')
    expect(out).toContain('Wan 3.0 I2V (DashScope) — Required source image')
    expect(out).toContain('Kling 3.0 Omni (Kling) — Optional first/last frames')
    expect(out).toContain('Kling Motion Control (Kling) — Required motion video and appearance image')
    expect(out).toContain('Gemini Omni Flash (Google) — Optional images in Generate; required video in Edit video')
    expect(out).toContain('HappyHorse 1.1 R2V (DashScope) — Required 1–9 reference images')
  })

  it('does not expose hidden legacy models in the user guide', () => {
    const out = renderVideoCapabilities()
    for (const label of hiddenLabels) expect(out).not.toContain(`- ${label} (`)
  })

  it('documents prompt enhancement, and Prompt Extend where that replaces the Enhance button', () => {
    const lines = renderVideoCapabilities().split('\n')

    for (const model of visibleVideoModels()) {
      const entry = AI_VIDEO_MODELS[model.id as keyof typeof AI_VIDEO_MODELS]
      const line = lines.find(row => row.includes(`- ${model.label} (`))
      if ('promptExtend' in entry.options) {
        expect(line).toContain('Prompt Extend available')
        expect(line).not.toContain('Prompt enhancement available')
      } else {
        expect(line).toContain('Prompt enhancement available')
      }
    }
  })
})

describe('renderImageModels — surface-scoped', () => {
  it('the AI Images studio lists every model the selector offers, Pro included', () => {
    const out = renderImageModels('studio')
    for (const model of Object.values(AI_IMAGE_MODELS)) {
      expect(out).toContain(model.label)
    }
  })

  it('the pipeline surface lists Seedream 5.0 Pro for explicit reference-guided selection', () => {
    const out = renderImageModels('pipeline')
    expect(out).toContain(AI_IMAGE_MODELS['seedream'].label)
    expect(out).toContain(AI_IMAGE_MODELS['gpt-image-2.5-flare'].label)
    expect(out).toContain(AI_IMAGE_MODELS['seedream-pro'].label)
  })

  it('keeps the consumer-only Nano Banana Flash model out of pipeline guidance', () => {
    expect(renderImageModels('studio')).toContain('Nano Banana Flash')
    expect(renderImageModels('pipeline')).not.toContain('Nano Banana Flash')
  })

  it('states the per-image usage and batch cap from their constants', () => {
    const out = renderImageCosts()
    expect(out).toContain(`${AI_IMAGE_MODELS['seedream'].label} ${formatUsageDollars(imageUsageCents('seedream'))}`)
    expect(out).toContain(`${AI_IMAGE_MODELS['nano-banana-pro'].label} ${formatUsageDollars(imageUsageCents('nano-banana-pro'))}`)
    expect(out).toMatch(/GPT Image 2\.5 Flare its exact cost/)
    expect(out).toContain(`${MAX_BATCH_SIZE} images per batch`)
    expect(out).not.toMatch(/credit/i)
  })
})

describe('renderImageCapabilities — derived from the image registry', () => {
  it('documents each image model’s references, shape, quality, and batch behavior', () => {
    const out = renderImageCapabilities()

    for (const id of VALID_MODELS) {
      expect(out).toContain(`- ${AI_IMAGE_MODELS[id].label} (${AI_IMAGE_MODELS[id].provider})`)
    }
    // ENG-1138 — GPT Image 2 is retired and no longer described as a choice.
    expect(out).not.toContain('- GPT Image 2 (')

    expect(out).toContain('Seedream 5.0 (BytePlus) — Optional reference images (up to 14)')
    expect(out).toContain('Seedream 5.0 Pro (BytePlus) — Optional reference images (up to 10)')
    expect(out).toContain('GPT Image 2.5 Flare (OpenAI) — Optional reference images (up to 10)')
    expect(out).toContain('Nano Banana Pro (Google) — Optional reference images (up to 14)')
    expect(out).toContain('Nano Banana Flash (Google) — Optional reference images (up to 10)')
    expect(out).toContain('Quality: Low, Medium, High')
    expect(out).toContain('Up to 4 images per request')
    expect(out).toContain('Up to 1 image per request')
  })

  it('documents prompt enhancement for every image model', () => {
    const lines = renderImageCapabilities().split('\n')

    for (const id of VALID_MODELS) {
      expect(lines.find(line => line.includes(`- ${AI_IMAGE_MODELS[id].label} (`))).toContain('Prompt enhancement available')
    }
  })
})

describe('renderImageAutoMode — plain-language configuration guidance', () => {
  it('recommends Auto and explains its free, reviewable, exact configuration', () => {
    const out = renderImageAutoMode()

    expect(out).toMatch(/Auto.*recommended.*unsure/i)
    expect(out).toMatch(/plain-language prompt/i)
    expect(out).toContain(`${MAX_REFERENCE_IMAGES} reference images`)
    expect(out).toMatch(/Configure is free/i)
    expect(out).toMatch(/selected model, format, quality, reason, warnings, and expected usage/i)
    expect(out).toMatch(/exact configuration shown/i)
    expect(out).toMatch(/not silently switch models/i)
    expect(out).toMatch(/Manual.*direct control/i)
  })
})

describe('Audio Studio facts — derived from the model registry', () => {
  it('describes the supported Sound Scene timing windows', () => {
    const out = renderAudioSceneCapabilities()

    expect(out).toMatch(/Seed Audio 1\.0/i)
    expect(out).toMatch(/3,000 characters/i)
    expect(out).toMatch(/5.?120 seconds/i)
    expect(out).toMatch(/15, 30, 60, 90, 120/i)
    expect(out).toMatch(/up to 3 compatible audio references/i)
    expect(out).toMatch(/30 seconds/i)
    expect(out).toMatch(/10 MB/i)
    expect(out).toMatch(/MP3/i)
    expect(out).toMatch(/speech rate.*loudness.*pitch/i)
    expect(out).toMatch(/one PNG, JPEG, or WebP image/i)
    expect(out).toMatch(/timing.*100.?millisecond.*windows/i)
  })

  it('explains duration billing independently of voiceover character billing', () => {
    expect(renderAudioSceneCosts()).toContain(`${formatUsageDollars(calculateAudioSceneCredits(5) / 5)} per second of requested duration`)
    expect(renderAudioSceneCosts()).toContain(`120 seconds use ${formatUsageDollars(calculateAudioSceneCredits(120))}`)
    expect(renderVoiceCosts()).toContain('per 1,000 characters')
  })
  it('lists every selectable model and voice', () => {
    const out = renderVoiceModels()
    for (const model of Object.values(AI_VOICE_MODELS).filter((model) => model.available)) {
      expect(out).toContain(model.name)
      for (const voice of model.voices) expect(out).toContain(voice.label)
    }
    for (const model of Object.values(AI_VOICE_MODELS).filter((model) => !model.available)) {
      expect(out).not.toContain(model.name)
    }
  })

  it('states each model’s per-1,000-character usage, derived from the price function', () => {
    const out = renderVoiceCosts()
    for (const model of Object.values(AI_VOICE_MODELS).filter((model) => model.available)) {
      expect(out).toContain(`${model.name}): ${formatUsageDollars(calculateVoiceCreditCost(model.id, 1000))} per 1,000 characters`)
    }
    for (const model of Object.values(AI_VOICE_MODELS).filter((model) => !model.available)) {
      expect(out).not.toContain(model.name)
    }
  })
})

describe('renderPlanPrices — the plans and extra usage Settings → Billing sells (ENG-1143)', () => {
  it('lists every plan with its monthly price and its usage compared with Free, from PAID_PLANS (ENG-1637)', () => {
    const out = renderPlanPrices()
    for (const plan of PAID_PLANS) {
      expect(out).toContain(`- ${plan.label}: $${plan.monthlyCents / 100} a month, about ${usageTimesFree(plan.plan)}× the usage of Free`)
    }
    expect(out).toContain('Creator: $19 a month, about 4×')
    expect(out).toContain('Publisher: $300 a month, about 69×')
    expect(out).not.toMatch(/of usage a week/)
  })

  it('names every extra-usage amount, the 12-month validity and auto-reload', () => {
    const out = renderPlanPrices()
    for (const amount of EXTRA_USAGE_AMOUNTS_USD) expect(out).toContain(`$${amount}`)
    expect(out).toContain('valid 12 months')
    expect(out).toContain('Auto-reload')
  })

  it('renders one line per plan plus extra usage and auto-reload', () => {
    expect(renderPlanPrices().split('\n')).toHaveLength(PAID_PLANS.length + 2)
  })
})

describe('renderContentCosts — key-for-key with CONTENT_CREDIT_COSTS', () => {
  it('covers every format at its exact usage, plus the per-slide carousel line', () => {
    const out = renderContentCosts()
    const entries = Object.entries(CONTENT_CREDIT_COSTS)
    expect(out.split('\n')).toHaveLength(entries.length + 1)
    for (const [format, cost] of entries) {
      const label = format.charAt(0).toUpperCase() + format.slice(1)
      expect(out).toContain(`${label} output: ${formatUsageDollars(cost)}`)
    }
  })
})

describe('renderNewAccountBalance', () => {
  it('reads DEFAULT_CREDIT_BALANCE and the free weekly limit rather than restating numbers', () => {
    expect(renderNewAccountBalance()).toContain(`${formatUsageDollars(DEFAULT_CREDIT_BALANCE)} of extra usage`)
    expect(renderNewAccountBalance()).toContain('free usage every week once the email is confirmed')
    expect(renderNewAccountBalance()).not.toContain(`$${PLAN_WEEKLY_LIMIT_CENTS.free / 100} of free usage`)
  })
})

describe('renderUsagePlans — weekly limits from PLAN_WEEKLY_LIMIT_CENTS', () => {
  it('compares every paid plan with Free and never gives a week in dollars (ENG-1637)', () => {
    const out = renderUsagePlans()
    expect(out).toContain('Free: free usage every week once your email is confirmed')
    expect(out).toContain('Creator about 4×, Editor about 10×, Producer about 22×, Publisher about 69×')
    for (const cents of Object.values(PLAN_WEEKLY_LIMIT_CENTS).filter(Boolean)) {
      expect(out).not.toContain(formatUsageDollars(cents))
    }
    expect(out).toContain('Never state how many dollars of usage a plan or the Free plan gives per week')
    expect(out).not.toMatch(/credit/i)
  })
})

describe('renderNav — tiering', () => {
  it('keeps creator tools in primary navigation and Settings/Help in the account menu', () => {
    const out = renderNav('self-serve')
    const [primary, account] = out.split('\n\nACCOUNT MENU:\n')
    expect(primary).toContain('PRIMARY NAVIGATION:')
    expect(account).toBeDefined()
    for (const item of navItems) {
      expect(primary).toContain(`- ${item.label} — ${item.href}`)
    }
    for (const item of accountMenuItems) {
      expect(primary).not.toContain(`- ${item.label} — ${item.href}`)
      expect(account).toContain(`- ${item.label} — ${item.href}`)
    }
    for (const item of staffOnlyNavItems) {
      expect(out).not.toContain(item.label)
    }
    expect(out).not.toContain('Mission Control')
  })

  it('staff additionally get every staff-only entry', () => {
    const out = renderNav('staff')
    expect(out).toContain('STAFF NAVIGATION:')
    for (const item of [...navItems, ...accountMenuItems, ...staffOnlyNavItems]) {
      expect(out).toContain(`- ${item.label} — ${item.href}`)
    }
    expect(out).toContain('Mission Control')
  })
})

describe('pathname validation helpers', () => {
  it('knownRoutes covers primary and account navigation from their shared data source', () => {
    const routes = knownRoutes('self-serve')
    for (const item of [...navItems, ...accountMenuItems]) {
      expect(routes).toContain(item.href)
    }
  })

  it('knownRoutes adds staff hrefs for staff and withholds them from self-serve', () => {
    const staffRoutes = knownRoutes('staff')
    const selfServeRoutes = knownRoutes('self-serve')
    expect(staffOnlyNavItems.length).toBeGreaterThan(0)
    for (const item of staffOnlyNavItems) {
      expect(staffRoutes).toContain(item.href)
      expect(selfServeRoutes).not.toContain(item.href)
    }
  })

  it('defaults to the self-serve route set when no tier is given', () => {
    expect(knownRoutes()).toEqual(knownRoutes('self-serve'))
  })

  it('maps primary and account paths to their data-driven labels', () => {
    expect(navLabelForPath('/dashboard')).toBe('Home')
    expect(navLabelForPath('/dashboard/ai-images')).toBe('Create')
    expect(navLabelForPath('/dashboard/ai-videos')).toBeNull()
    expect(navLabelForPath('/dashboard/ai-voice')).toBeNull()
    expect(navLabelForPath('/dashboard/library')).toBe('Library')
    expect(navLabelForPath('/dashboard/settings')).toBe('Settings')
    expect(navLabelForPath('/dashboard/help')).toBe('Help Center')
  })

  it('rejects retired self-serve pathname hints', () => {
    expect(navLabelForPath('/dashboard/ai-avatars')).toBeNull()
    expect(navLabelForPath('/dashboard/story-studio')).toBeNull()
    expect(navLabelForPath('/dashboard/reels')).toBeNull()
  })

  // A nav label is the only client-influenced text that reaches the prompt, so it is scoped to
  // the tier that can actually see that surface: a self-serve caller must not be able to name a
  // staff-only route and have the assistant echo it back.
  it('resolves a staff-only route only for the staff tier', () => {
    expect(navLabelForPath('/mission-control', 'staff')).toBe('Mission Control')
    expect(navLabelForPath('/mission-control', 'self-serve')).toBeNull()
    expect(navLabelForPath('/mission-control')).toBeNull()
  })

  it('returns null for anything unrecognized, absolute-looking or not', () => {
    expect(navLabelForPath('/dashboard/not-a-page')).toBeNull()
    expect(navLabelForPath('https://evil.test')).toBeNull()
    expect(navLabelForPath('/dashboard/ai-videosX')).toBeNull()
    expect(navLabelForPath('')).toBeNull()
    expect(navLabelForPath(null)).toBeNull()
    expect(navLabelForPath(undefined)).toBeNull()
    expect(navLabelForPath(42 as unknown as string)).toBeNull()
  })
})

describe('renderers are pure', () => {
  it('two calls with the same inputs produce byte-identical output', () => {
    expect(renderPlanPrices()).toBe(renderPlanPrices())
    expect(renderContentCosts()).toBe(renderContentCosts())
    expect(renderVideoModels()).toBe(renderVideoModels())
    expect(renderVideoCosts()).toBe(renderVideoCosts())
    expect(renderImageModels('studio')).toBe(renderImageModels('studio'))
    expect(renderImageCosts()).toBe(renderImageCosts())
    expect(renderVoiceModels()).toBe(renderVoiceModels())
    expect(renderVoiceCosts()).toBe(renderVoiceCosts())
    expect(renderNav('staff')).toBe(renderNav('staff'))
  })

  it('different inputs produce different output — the tier argument is load-bearing', () => {
    expect(renderNav('staff')).not.toBe(renderNav('self-serve'))
    expect(renderImageModels('studio')).not.toBe(renderImageModels('pipeline'))
  })
})
