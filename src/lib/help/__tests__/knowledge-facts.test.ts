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
  renderPricingTiers,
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
  renderNav,
  knownRoutes,
  navLabelForPath,
  visibleVideoModels,
} from '../knowledge-facts'
import { PRICING_TIERS, DEFAULT_CREDIT_BALANCE } from '@/lib/credits/constants'
import { CONTENT_CREDIT_COSTS } from '@/lib/credits/content-costs'
import { AI_VIDEO_MODELS, calculateVideoCreditCost, PROVIDER_LABELS } from '@/lib/ai/ai-video-models'
import {
  AI_IMAGE_MODELS,
  IMAGE_CREDITS_PER_IMAGE,
  MAX_BATCH_SIZE,
  MAX_REFERENCE_IMAGES,
  VALID_MODELS,
} from '@/lib/ai/ai-image-models'
import { AI_VOICE_MODELS, calculateVoiceCreditCost } from '@/lib/ai/ai-voice-models'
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

describe('renderVideoCosts — derived from the costing function, not from its rule restated', () => {
  it('quotes the 720p and 1080p per-second rates the app actually charges', () => {
    const out = renderVideoCosts()
    expect(out).toContain(`${calculateVideoCreditCost('', 1, '720p')} credit per second at 720p`)
    expect(out).toContain(`${calculateVideoCreditCost('', 1, '1080p')} credits per second at 1080p`)
    expect(out).toContain(`${calculateVideoCreditCost('seedance-2-0', 1, '4k')} credits per second on Seedance 2.0`)
    expect(out).toContain(`${calculateVideoCreditCost('kling-3-0', 1, '4k')} on Kling 3.0/Omni`)
    expect(out).toContain(`${calculateVideoCreditCost('', 5, '720p')} credits`)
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

  it('states the per-image cost and batch cap from their constants', () => {
    const out = renderImageCosts()
    expect(out).toContain(`${IMAGE_CREDITS_PER_IMAGE} credit per image`)
    expect(out).toContain(`${MAX_BATCH_SIZE} images per batch`)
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
    expect(out).toMatch(/selected model, format, quality, reason, warnings, and expected credits/i)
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
    expect(renderAudioSceneCosts()).toContain('1 credit per started 30 seconds of requested duration')
    expect(renderAudioSceneCosts()).toContain('31 seconds cost 2 credits')
    expect(renderVoiceCosts()).toContain('characters per credit')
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

  it('states each model’s billing unit and a derived one-unit example', () => {
    const out = renderVoiceCosts()
    for (const model of Object.values(AI_VOICE_MODELS).filter((model) => model.available)) {
      const rate = model.charsPerCredit
      if (rate === null) throw new Error(`${model.name} is selectable without a credit rate`)
      expect(out).toContain(`${rate.toLocaleString()} characters per credit`)
      expect(out).toContain(`${calculateVoiceCreditCost(model.id, rate)} credit`)
    }
    for (const model of Object.values(AI_VOICE_MODELS).filter((model) => !model.available)) {
      expect(out).not.toContain(model.name)
    }
  })
})

describe('renderPricingTiers — the exact table that already renders Settings → Billing', () => {
  it('reproduces every tier’s name, credit count, and dollar price', () => {
    const out = renderPricingTiers()
    for (const tier of PRICING_TIERS) {
      expect(out).toContain(tier.name)
      expect(out).toContain(`${tier.credits.toLocaleString('en-US')} credits for $${tier.price}`)
    }
  })

  it('flags exactly the tier the constant flags — Pro today, whatever it says tomorrow', () => {
    const out = renderPricingTiers()
    const popular = PRICING_TIERS.filter((t) => 'isPopular' in t && t.isPopular)
    expect(popular).toHaveLength(1)
    const lines = out.split('\n')
    const flagged = lines.filter((l) => l.includes('Most Popular'))
    expect(flagged).toHaveLength(1)
    expect(flagged[0]).toContain(popular[0].name)
    // Guards the specific drift that motivated this work: the old prompt said Standard.
    expect(popular[0].name).toBe('Pro')
  })

  it('renders one line per tier and nothing extra', () => {
    expect(renderPricingTiers().split('\n')).toHaveLength(PRICING_TIERS.length)
  })
})

describe('renderContentCosts — key-for-key with CONTENT_CREDIT_COSTS', () => {
  it('covers every format at its exact cost', () => {
    const out = renderContentCosts()
    const entries = Object.entries(CONTENT_CREDIT_COSTS)
    expect(out.split('\n')).toHaveLength(entries.length)
    for (const [format, cost] of entries) {
      const label = format.charAt(0).toUpperCase() + format.slice(1)
      expect(out).toContain(`${label} output: ${cost} ${cost === 1 ? 'credit' : 'credits'}`)
    }
  })
})

describe('renderNewAccountBalance', () => {
  it('reads DEFAULT_CREDIT_BALANCE rather than restating a number', () => {
    expect(renderNewAccountBalance()).toContain(`${DEFAULT_CREDIT_BALANCE} credits`)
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
    expect(renderPricingTiers()).toBe(renderPricingTiers())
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
