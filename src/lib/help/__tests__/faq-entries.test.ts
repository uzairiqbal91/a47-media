/**
 * U6 — `/dashboard/help` reads derived facts instead of hand-copying them.
 *
 * Asserted against the exported entries rather than the rendered page: there is no
 * server-component page test anywhere in `src/app`, and establishing async-RSC rendering in
 * vitest inside a help-content change would be the wrong place to do it. Extracting the data
 * makes these plain unit tests — and upgrades R10 from a convention into a shared object.
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  FAQ_ENTRIES,
  GETTING_STARTED_STEPS,
  HELP_TOPICS,
  faqEntryText,
  bulletsFrom,
} from '../faq-entries'
import {
  renderVideoModels,
  renderVideoCapabilities,
  renderPlanPrices,
  renderImageModels,
  renderImageCapabilities,
  renderImageCosts,
  renderImageAutoMode,
  renderMusicCosts,
  visibleVideoModels,
} from '../knowledge-facts'

/** Escape a model label so it can be matched literally — labels carry `.` and other metachars. */
function escapeForRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
import { PAID_PLANS, EXTRA_USAGE_AMOUNTS_USD, usageTimesFree } from '@/lib/billing/plans'
import { AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'
import { AI_IMAGE_MODELS } from '@/lib/ai/ai-image-models'
import { MCP_PUBLIC_TOOLS } from '@/lib/mcp/public-tools'

const allText = FAQ_ENTRIES.map(faqEntryText).join('\n')

describe('FAQ entries — sourced from the constants, not hand-copied', () => {
  it('keeps the MCP tool reference and prices aligned with Settings and the downloadable skill', () => {
    const entry = FAQ_ENTRIES.find((item) => item.id === 'mcp-tools')
    expect(entry?.bullets).toEqual(MCP_PUBLIC_TOOLS.map((tool) => `${tool.name}: ${tool.line}`))
  })

  it('cover every plan (price and usage compared with Free) and every extra-usage amount (ENG-1143)', () => {
    for (const plan of PAID_PLANS) {
      expect(allText).toContain(plan.label)
      expect(allText).toContain(`$${plan.monthlyCents / 100} a month, about ${usageTimesFree(plan.plan)}× the usage of Free`)
    }
    // ENG-1637: never a weekly dollar amount ("$3.75 a week" reads as $15 of a $19 plan).
    expect(allText).not.toMatch(/of usage a week/)
    for (const amount of EXTRA_USAGE_AMOUNTS_USD) expect(allText).toContain(`$${amount}`)
  })

  it('carry the pricing block exactly as the assistant renders it', () => {
    const pricingBullets = renderPlanPrices().split('\n').map((l) => l.replace(/^- /, ''))
    const entry = FAQ_ENTRIES.find((e) => /buy more usage/i.test(e.question))
    expect(entry).toBeDefined()
    expect(entry!.bullets).toEqual(pricingBullets)
  })

  it('name no video model that renderVideoModels() excludes as hidden', () => {
    const hidden = Object.values(AI_VIDEO_MODELS)
      .filter((m) => 'hidden' in m && m.hidden === true)
      .map((m) => m.label)
    expect(hidden.length).toBeGreaterThan(0)
    // Skip a hidden label that is a proper substring of a visible one ("Seedance 2.0" would be
    // found inside a legitimate "Seedance 2.0 Fast" roster line). Without this the guard reds on
    // correct output the moment the registry hides the shorter of a pair, and the obvious "fix"
    // is to weaken it back to the shape check it just replaced.
    const visible = visibleVideoModels().map((m) => m.label)
    for (const label of hidden.filter((h) => !visible.some((v) => v.includes(h)))) {
      // Match the whole label anywhere, not `${label} (` — the trailing " (" was a roster-line
      // shape, so a hidden model named in ordinary prose ("Seedance 1.5 is still available")
      // slipped past this guard entirely.
      expect(allText).not.toMatch(new RegExp(escapeForRegExp(label), 'i'))
    }
    expect(allText).not.toContain('Seedance 1.5')
  })

  it('name every model a user can actually select', () => {
    const roster = renderVideoModels()
    for (const model of visibleVideoModels()) {
      expect(roster).toContain(model.label)
      expect(allText).toContain(model.label)
    }
  })

  // Containment alone lets a bullet list drift from the renderer while still mentioning every
  // label. Pin the model bullets to the renderer's EXACT output so a change to the roster has to
  // flow through, rather than being separately maintained here.
  it('render their model bullets as the exact renderer output, not a paraphrase', () => {
    const videoEntry = FAQ_ENTRIES.find((e) => e.question === 'How do I generate an AI video?')
    const imageEntry = FAQ_ENTRIES.find((e) => e.question === 'How do I generate an AI image?')
    expect(videoEntry).toBeDefined()
    expect(imageEntry).toBeDefined()

    expect(videoEntry!.bullets).toEqual(bulletsFrom(renderVideoModels()))
    expect(imageEntry!.bullets).toEqual(bulletsFrom(renderImageModels('studio')))

    const costEntry = FAQ_ENTRIES.find((e) => e.question.startsWith('How much do'))
    expect(costEntry).toBeDefined()
    expect(costEntry!.bullets).toEqual(expect.arrayContaining(bulletsFrom(renderImageCosts())))
  })

  it('includes dedicated image and video capability comparison guides', () => {
    const imageEntry = FAQ_ENTRIES.find((e) => e.id === 'image-model-options')
    const videoEntry = FAQ_ENTRIES.find((e) => e.id === 'video-options')

    expect(imageEntry).toBeDefined()
    expect(videoEntry).toBeDefined()
    expect(imageEntry!.bullets).toEqual(bulletsFrom(renderImageCapabilities()))
    expect(videoEntry!.bullets).toEqual(bulletsFrom(renderVideoCapabilities()))
    expect(faqEntryText(imageEntry!)).toMatch(/optional reference images/i)
    expect(faqEntryText(videoEntry!)).toMatch(/required source image|multimodal references/i)
  })

  it('guides unsure image creators through Auto before retaining Manual controls', () => {
    const generateEntry = FAQ_ENTRIES.find((entry) => entry.id === 'generate-image')
    const modelEntry = FAQ_ENTRIES.find((entry) => entry.id === 'image-model-options')

    expect(generateEntry).toBeDefined()
    expect(modelEntry).toBeDefined()
    expect(faqEntryText(generateEntry!)).toContain(renderImageAutoMode())
    expect(faqEntryText(modelEntry!)).toContain(renderImageAutoMode())
    expect(faqEntryText(generateEntry!)).toMatch(/Prompt.*Configure.*Generate/i)
    expect(faqEntryText(modelEntry!)).toMatch(/Auto.*recommended.*unsure/i)
    expect(faqEntryText(modelEntry!)).toMatch(/Manual.*direct control/i)

    for (const model of Object.values(AI_IMAGE_MODELS)) {
      expect(faqEntryText(modelEntry!)).toContain(model.label)
    }
  })

  it('mention neither the hackathon nor Figma', () => {
    expect(allText.toLowerCase()).not.toContain('hackathon')
    expect(allText.toLowerCase()).not.toContain('figma')
  })

  it('offers voice and Library help without retired newsroom products', () => {
    expect(FAQ_ENTRIES.some((entry) => entry.question === 'How do I generate audio?')).toBe(true)
    expect(FAQ_ENTRIES.some((entry) => entry.question === 'Where can I find past generations?')).toBe(true)
    expect(allText).not.toMatch(/avatar|story studio|reels|house lens|content workflow/i)
  })

  it('documents Sound Scene as the default mixed-audio workflow', () => {
    const entry = FAQ_ENTRIES.find((item) => item.id === 'generate-voice')
    expect(entry).toBeDefined()

    const text = faqEntryText(entry!)
    expect(text).toMatch(/Audio Studio contains Sound Scene and Voiceover/i)
    expect(text).toMatch(/mixed audio|speech.*ambience|ambience.*sound effects/i)
    expect(text).toMatch(/direct .*brief|describe what you want to hear/i)
    expect(text).toMatch(/up to 3 compatible audio references/i)
    expect(text).toMatch(/one image instead of audio references/i)
    expect(text).toMatch(/5.?120 seconds/i)
    expect(text).toMatch(/MP3|download/i)
    expect(text).toMatch(/checking generation|do not submit it again/i)
    expect(text).toMatch(/timing.*100.?millisecond.*windows/i)
    expect(text).not.toMatch(/for your account/i)
  })

  it('explains Music creation and prices from the shared cost renderer', () => {
    const entry = FAQ_ENTRIES.find((item) => item.id === 'generate-music')
    expect(entry).toBeDefined()
    expect(faqEntryText(entry!)).toMatch(/Song or Background music.*30-second clip or a longer track/i)
    expect(faqEntryText(entry!)).toMatch(/enabled accounts/i)
    expect(entry!.bullets).toEqual(bulletsFrom(renderMusicCosts()))
    expect(entry!.action?.href).toBe('/dashboard/ai-audio?mode=music')
    expect(entry!.guide?.href).toBe('https://ai.google.dev/gemini-api/docs/lyria-prompt-guide')
  })

  it('uses navigation-neutral wording for the Library', () => {
    const entry = FAQ_ENTRIES.find((item) => item.question === 'Where can I find past generations?')
    const text = faqEntryText(entry!)

    expect(text).toMatch(/open Library from navigation/i)
    expect(text).not.toMatch(/sidebar|delete/i)
  })

  it('describes usage using only the three visible media types', () => {
    const entry = FAQ_ENTRIES.find((item) => item.question === 'How does usage work?')
    expect(entry?.answer).toMatch(/images, videos, and audio/i)
    expect(entry?.answer).not.toMatch(/avatar|stor(?:y|ies)|reels|content workflow/i)
  })

  it('does not claim generation content is never handled by third-party providers', () => {
    const entry = FAQ_ENTRIES.find((item) => item.id === 'security-and-privacy')

    expect(entry?.answer).not.toMatch(/never share.*third part/i)
    expect(entry?.answer).toMatch(/generation providers/i)
  })

  it('does not promise a refund without referring users to the recorded usage outcome', () => {
    const entry = FAQ_ENTRIES.find((item) => item.id === 'generation-failure')

    expect(entry?.answer).not.toMatch(/(credits|usage) (are|is) refunded automatically/i)
    expect(entry?.answer).toMatch(/usage activity/i)
    expect(entry?.answer).toMatch(/Settings → Usage/i)
    expect(entry?.action).toEqual({ label: 'View usage activity', href: '/dashboard/settings?tab=usage' })
  })

  it('takes refund questions to Usage while keeping purchase prompts on Billing', () => {
    const entry = FAQ_ENTRIES.find((item) => item.id === 'credits-and-refunds')
    const purchaseEntry = FAQ_ENTRIES.find((item) => item.id === 'buy-credits')

    expect(entry?.answer).toMatch(/Settings → Usage/i)
    expect(entry?.action).toEqual({ label: 'View usage activity', href: '/dashboard/settings?tab=usage' })
    expect(purchaseEntry?.action).toEqual({ label: 'Buy extra usage', href: '/dashboard/settings?tab=credits' })
  })
})

describe('FAQ entries — structural integrity after the extraction', () => {
  it('uses stable unique IDs and one of the supported topic groups for every entry', () => {
    const ids = FAQ_ENTRIES.map((entry) => entry.id)
    expect(new Set(ids).size).toBe(ids.length)

    for (const entry of FAQ_ENTRIES) {
      expect(entry.id).toMatch(/^[a-z0-9-]+$/)
      expect(HELP_TOPICS.some((topic) => topic.id === entry.topic)).toBe(true)
    }
  })

  it('marks the mock-aligned popular help rows in their display order', () => {
    expect(FAQ_ENTRIES.filter((entry) => entry.popular).map((entry) => entry.id)).toEqual([
      'generation-time',
      'generation-failure',
      'credits-and-refunds',
      'download-or-reuse',
    ])
  })

  it('every entry has a non-empty question and answer', () => {
    expect(FAQ_ENTRIES.length).toBeGreaterThan(0)
    for (const entry of FAQ_ENTRIES) {
      expect(entry.question.trim()).not.toBe('')
      expect(entry.summary.trim()).not.toBe('')
      expect(entry.answer.trim()).not.toBe('')
      expect(entry.summary).not.toBe(entry.answer)
    }
  })

  it('keeps article actions inside the product', () => {
    for (const entry of FAQ_ENTRIES) {
      if (!entry.action) continue
      expect(entry.action.label.trim()).not.toBe('')
      expect(entry.action.href.startsWith('/dashboard/')).toBe(true)
    }
  })

  it('links each audio mode to its provider guidance', () => {
    const scene = FAQ_ENTRIES.find((entry) => entry.id === 'generate-voice')
    const music = FAQ_ENTRIES.find((entry) => entry.id === 'generate-music')
    expect(scene?.guide?.href).toMatch(/^https:\/\/seed\.bytedance\.com\//)
    expect(music?.guide?.href).toMatch(/^https:\/\/ai\.google\.dev\//)
  })

  it('every bullet is a non-empty single line — nothing collapsed during rendering', () => {
    for (const entry of FAQ_ENTRIES) {
      for (const bullet of entry.bullets ?? []) {
        expect(bullet.trim()).not.toBe('')
        expect(bullet).not.toContain('\n')
        expect(bullet.startsWith('- ')) .toBe(false)
      }
    }
  })

  it('bullets are unique within an entry — they are React keys on the page', () => {
    for (const entry of FAQ_ENTRIES) {
      const bullets = entry.bullets ?? []
      expect(new Set(bullets).size).toBe(bullets.length)
    }
  })

  it('questions are unique', () => {
    const questions = FAQ_ENTRIES.map((e) => e.question)
    expect(new Set(questions).size).toBe(questions.length)
  })

  it('getting-started steps are numbered 1..n and every link is an app route', () => {
    expect(GETTING_STARTED_STEPS.length).toBeGreaterThan(0)
    GETTING_STARTED_STEPS.forEach((step, i) => {
      expect(step.step).toBe(i + 1)
      expect(step.title.trim()).not.toBe('')
      expect(step.description.trim()).not.toBe('')
      expect(step.link.startsWith('/')).toBe(true)
    })
  })

  it('does not duplicate a plan price in getting-started prose', () => {
    const text = GETTING_STARTED_STEPS.map((s) => s.description).join('\n')
    for (const plan of PAID_PLANS) {
      expect(text).not.toContain(`$${plan.monthlyCents / 100}`)
    }
  })

  it('starts with Image, Video, Voice, Library, then credit management', () => {
    expect(GETTING_STARTED_STEPS.map((step) => step.link)).toEqual([
      '/dashboard/ai-images',
      '/dashboard/ai-videos',
      '/dashboard/ai-audio',
      '/dashboard/library',
      '/dashboard/settings?tab=credits',
    ])
  })

})

describe('the page is a renderer, not a third copy of the facts', () => {
  const pageSource = fs.readFileSync(
    path.join(process.cwd(), 'src/app/dashboard/help/page.tsx'),
    'utf8'
  )

  // NOTE ON WHAT THIS BLOCK CAN AND CANNOT PROVE. Scanning page source can only support NEGATIVE
  // claims — "this literal is absent" is true of the shipped file no matter how it is rendered.
  // The inverse, `toContain('FAQ_ENTRIES')`, proves nothing: an identifier stays present in a
  // leftover import after the page reverts to a hardcoded array, so that guard would stay green
  // through exactly the regression it exists to catch. See
  // docs/solutions/best-practices/structural-test-guards-that-match-the-import-not-the-call.md.
  // The two negative scans below are the real guard; a positive import check was removed.

  it('holds no inline pricing literal of its own', () => {
    for (const plan of PAID_PLANS) {
      expect(pageSource).not.toContain(`$${plan.monthlyCents / 100}`)
      expect(pageSource).not.toContain(`${plan.label} (`)
    }
    expect(pageSource).not.toMatch(/\d+\s+credits/i)
  })

  it('holds no inline model literal of its own', () => {
    const labels = Object.values(AI_VIDEO_MODELS).map((m) => m.label)
    for (const label of labels) {
      expect(pageSource).not.toContain(label)
    }
    expect(pageSource).not.toContain('Seedream')
    expect(pageSource).not.toContain('GPT Image')
  })

  it('does not import or render a chatbot', () => {
    expect(pageSource).not.toContain('FAQChatWidget')
    expect(pageSource).not.toContain('/api/help/chat')
  })

  it('does not present OpenAI infrastructure as A47 system status', () => {
    const componentSource = fs.readFileSync(
      path.join(process.cwd(), 'src/components/help/HelpSearch.tsx'),
      'utf8'
    )
    const source = `${pageSource}\n${componentSource}`

    expect(source).not.toContain('status.openai.com')
    expect(source).not.toMatch(/all systems operational|check system status/i)
  })
})
