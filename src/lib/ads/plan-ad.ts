/**
 * ENG-1842: one template + one style + a short brief in, one Seedance 2.5 prompt and the exact
 * `start_video` arguments out. No network and no usage: the video still goes through
 * estimate_video_cost and start_video, so the price shown is the price charged.
 * Caption rules are from `02_Research/Ad-Formats_Research_v1_2026-11-03.md` §1. A hook pattern
 * (`ad-hooks.ts`) swaps the template's opening for one of the nine picked openings.
 */

import {
  AD_CUTDOWN_UNDER,
  AD_DURATION_DEFAULT,
  AD_DURATION_MAX,
  AD_DURATION_MIN,
  AD_RATIO,
  AD_TEMPLATES,
  findAdTemplate,
  type AdAudience,
  type AdBeat,
  type AdBeatJob,
  type AdCategory,
  type AdProductNeed,
  type AdTemplate,
} from '@/lib/ads/ad-templates'
import { AD_STYLES, findAdStyle, type AdStyle } from '@/lib/ads/ad-styles'
import { REEL_FRAME, REEL_SAFE_RECT } from '@/lib/clip-reel/reel-safe-zone'
import { AD_HOOK_PATTERNS, AD_HOOK_VAULT_SOURCE, findAdHookPattern, type AdGoal, type AdHookPattern } from '@/lib/ads/ad-hooks'

export const AD_VIDEO_MODEL = 'seedance-2-5' as const
export const AD_VIDEO_RESOLUTION = '720p' as const

/**
 * Where captions go: inside `REEL_SAFE_RECT` (`src/lib/clip-reel/reel-safe-zone.ts`), the same box the
 * reel renderer uses, so the burn-in step (ENG-1882) reads one constant. As fractions of the frame.
 */
export const AD_CAPTION_SAFE_AREA = {
  top: REEL_SAFE_RECT.y / REEL_FRAME.height,
  bottom: (REEL_FRAME.height - REEL_SAFE_RECT.y - REEL_SAFE_RECT.height) / REEL_FRAME.height,
  side: REEL_SAFE_RECT.x / REEL_FRAME.width,
} as const

/** Where captions go and how fast they run (Meta Reels safe zone, TikTok 5–10 words a second). */
export const AD_CAPTION_PLACEMENT =
  'Inside REEL_SAFE_RECT, centred: keep the top 14%, the bottom 35% and 6% each side clear. 5 to 10 words a second at most.'

/**
 * The two layers of an ad's look. An ad style is the footage (camera, light, setting). The captions
 * take the brand's reel style set (kind `reel`): font, weight, case, colours and layout. plan_ad
 * loads no style set: it passes the id through to the burn-in step (ENG-1882) and the AI check (ENG-1832).
 */
export const AD_CAPTION_LOOK_RULE = 'Styles are the footage look. Captions take the brand’s reel style set.'

/**
 * The no-invented-claims rule. A made-up rating, price, statistic or "clinically proven" is a Meta
 * rejection or a client complaint. plan_ad only states what the brief gives it; its own lines never
 * state a fact about the product. The prompt tells Seedance the same.
 */
export const AD_CLAIM_RULE =
  'Every claim, number, price, review line and comparison in the ad comes from the client’s brief or product page, or it is left out.'

/** The call to action when the brief has none. */
export const AD_GOAL_CTA: Record<AdGoal, string> = {
  awareness: 'Learn more.',
  sales: 'Shop now.',
  leads: 'Sign up now.',
}

export type AdBrief = {
  template: string
  style?: string
  product: string
  problem?: string
  hook?: string
  offer?: string
  cta?: string
  /** One claim taken word for word from the brief or the product page. H5 Bold claim captions it. */
  claim?: string
  /** What the ad is for. Sets the default call to action and which hook patterns fit. Default `sales`. */
  goal?: AdGoal
  /** The brand's reel style set for the captions (font, colours, layout). Unset: the brand's default reel look. */
  styleSetId?: string
  /** Who is on camera, for templates with a person. */
  person?: string
  durationSec?: number
  /** H1–H9 from list_ad_templates. Sets the opening shot and the hook caption. Unset keeps the template's own. */
  hookPattern?: string
  /** Which library images will go in as references, in this order: person, then product. */
  personImage?: boolean
  productImage?: boolean
}

export type AdPlanBeat = {
  startSec: number
  endSec: number
  job: AdBeatJob
  line?: string
  onScreen?: string
}

export type AdPlan = {
  template: { id: string; name: string; evidence: string }
  style: { id: string; name: string }
  hookPattern: { id: string; name: string } | null
  goal: AdGoal
  /** Hook patterns that pair with this template and suit the goal. */
  suggestedHookPatterns: string[]
  /** Things to look at before rendering, such as a hook pattern picked for another goal. */
  notes: string[]
  claimRule: typeof AD_CLAIM_RULE
  durationSec: number
  /** True when the cut is under 10 s and keeps only the template's cut-down beats. */
  cutdown: boolean
  prompt: string
  startVideo: {
    model: typeof AD_VIDEO_MODEL
    duration: number
    ratio: typeof AD_RATIO
    resolution: typeof AD_VIDEO_RESOLUTION
    generateAudio: boolean
  }
  beats: AdPlanBeat[]
  /** Burned in after the render. The video itself has no text. */
  captions: { startSec: number; endSec: number; text: string }[]
  captionStyle: AdStyle['captions']
  /** The hook caption's style. A hook pattern can differ from the rest of the ad (H4 runs word by word). */
  hookCaptionStyle: AdStyle['captions']
  captionPlacement: typeof AD_CAPTION_PLACEMENT
  /** Where the captions' font, colours and layout come from. Passed through, never loaded here. */
  captionLook: { styleSetId: string | null; source: 'style set' | 'brand default'; note: string }
  /** Brief fields the plan filled with a stand-in. The AI check (ENG-1832) fails an ad with no offer or cta. */
  missing: string[]
}

const DEFAULTS = {
  hook: 'Wait, you need to see this.',
  problem: 'the usual hassle',
  person: 'A person in their twenties in everyday clothes, natural hair and make-up',
} as const

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim()
}

function sentence(value: string): string {
  const trimmed = clean(value)
  if (!trimmed) return ''
  return /[.!?"]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

export function clampAdDuration(durationSec: number | undefined): number {
  const rounded = Math.round(durationSec ?? AD_DURATION_DEFAULT)
  if (!Number.isFinite(rounded)) return AD_DURATION_DEFAULT
  return Math.min(AD_DURATION_MAX, Math.max(AD_DURATION_MIN, rounded))
}

function fill(text: string | undefined, values: Record<string, string>): string {
  if (!text) return ''
  // `{claim|look at this}` says the fallback when the brief has no claim.
  const filled = text.replace(/\{(\w+)(?:\|([^}]*))?\}/g, (_, key: string, fallback?: string) => values[key] || (fallback ?? ''))
  // "{offer}. {cta}" with an offer that already ends a sentence, or with no offer at all.
  return clean(filled.replace(/([.!?])\./g, '$1').replace(/^[\s.]+/, ''))
    .replace(/(^|[.!?] )([a-z])/g, (_, before: string, letter: string) => before + letter.toUpperCase())
    // A "pov:" caption stays lower case and never doubles when the hook already starts with it.
    .replace(/^pov:\s*(pov:\s*)?/i, 'pov: ')
}

/**
 * Brief captions, in one place. A claim is the hook caption for every hook pattern.
 * A problem the brief did not give is left blank, never a stand-in.
 */
function briefCaption(
  caption: string | undefined,
  job: AdBeat['job'],
  values: Record<string, string>,
  problemGiven: boolean,
): string | undefined {
  const next = job === 'hook' && values.claim ? '{claim}' : caption
  if (!problemGiven && next?.includes('{problem}')) return ''
  return next
}

/** Prompt text. A problem the brief did not give is left out, never a stand-in. */
function promptFill(text: string | undefined, values: Record<string, string>, problemGiven: boolean): string {
  let source = text
  if (!problemGiven && source?.includes('{problem}')) {
    source = source
      .replace(/:\s*\{problem\}\.\s*/g, '. ')
      .replace(/\s+(with|for)\s+\{problem\}/gi, '')
      .replace(/\{problem\}/g, '')
  }
  return fill(source, values)
}

/**
 * Retimes the beats to the cut, keeping their proportions. A cut under 10 s keeps only the
 * `cutdown` beats, and its last beat carries the offer so the short cut still has one.
 */
function timeBeats(template: AdTemplate, durationSec: number): AdBeat[] {
  const cutdown = durationSec < AD_CUTDOWN_UNDER
  const kept = cutdown ? template.beats.filter((beat) => beat.cutdown) : template.beats
  const total = kept.reduce((sum, beat) => sum + (beat.endSec - beat.startSec), 0)
  let elapsed = 0
  return kept.map((beat, index) => {
    const startSec = Math.round((elapsed / total) * durationSec)
    elapsed += beat.endSec - beat.startSec
    const endSec = index === kept.length - 1 ? durationSec : Math.round((elapsed / total) * durationSec)
    const last = index === kept.length - 1
    const withOffer = (text: string | undefined) => (text && !text.includes('{offer}') ? `{offer}. ${text}` : text)
    return {
      ...beat,
      startSec,
      endSec,
      ...(cutdown && last ? { line: withOffer(beat.line), onScreen: withOffer(beat.onScreen) } : {}),
    }
  })
}

/** Swaps the template's hook beat for the pattern's opening, keeping its timing and cut-down mark. */
function withHookPattern(template: AdTemplate, pattern: AdHookPattern | null): AdTemplate {
  if (!pattern) return template
  return {
    ...template,
    beats: template.beats.map((beat) => {
      if (beat.job !== 'hook') return beat
      const line = pattern.hook.line === undefined ? beat.line : pattern.hook.line ?? undefined
      return { ...beat, camera: pattern.hook.camera, action: pattern.hook.action, onScreen: pattern.hook.onScreen, line }
    }),
  }
}

function castLines(template: AdTemplate, person: string, brief: AdBrief): string[] {
  const lines: string[] = []
  if (template.cast === 'one person') {
    lines.push(`${sentence(person)} Same face and clothes in every moment.`)
  } else if (template.cast === 'two people') {
    lines.push('Two people, the same two in every moment.')
  } else if (template.cast === 'hands only') {
    lines.push('Only hands show. No face.')
  } else {
    lines.push('No people.')
  }
  let image = 1
  if (brief.personImage && template.cast !== 'none' && template.cast !== 'hands only') {
    lines.push(`@Image ${image} supplies the person’s face and clothes.`)
    image += 1
  }
  if (brief.productImage) {
    lines.push(`@Image ${image} (${clean(brief.product)}) supplies the product. Keep its exact packaging, label, colours and proportions.`)
  }
  return lines
}

export type AdPlanResult = { ok: true; plan: AdPlan } | { ok: false; error: string }

export function planAd(brief: AdBrief): AdPlanResult {
  const template = findAdTemplate(brief.template)
  if (!template) {
    return { ok: false, error: `No template called "${clean(brief.template)}". Call list_ad_templates.` }
  }
  const style: AdStyle | null = brief.style ? findAdStyle(brief.style) : findAdStyle(template.styles[0])
  if (!style) {
    return { ok: false, error: `No style called "${clean(brief.style)}". Call list_ad_templates.` }
  }
  const product = clean(brief.product)
  if (!product) return { ok: false, error: 'Name the product.' }
  const pattern = brief.hookPattern ? findAdHookPattern(brief.hookPattern) : null
  if (brief.hookPattern && !pattern) {
    return { ok: false, error: `No hook pattern called "${clean(brief.hookPattern)}". Call list_ad_templates.` }
  }
  if (pattern?.needsPerson && template.cast !== 'one person' && template.cast !== 'two people') {
    return { ok: false, error: `${pattern.id} ${pattern.name} needs someone talking to the camera. ${template.name} has no one on camera.` }
  }

  const goal: AdGoal = brief.goal ?? 'sales'
  const missing: string[] = []
  const defaults = { ...DEFAULTS, cta: AD_GOAL_CTA[goal] }
  const pick = (key: 'hook' | 'problem' | 'cta' | 'person'): string => {
    const value = clean(brief[key])
    if (value) return value
    missing.push(key)
    return defaults[key]
  }
  const values: Record<string, string> = {
    product,
    hook: pick('hook'),
    problem: pick('problem'),
    cta: pick('cta'),
    offer: clean(brief.offer),
    claim: clean(brief.claim),
  }
  if (!values.offer) missing.push('offer')
  // A claim is the hook caption, so a missing hook line is not a gap.
  if (values.claim) {
    const hookAt = missing.indexOf('hook')
    if (hookAt >= 0) missing.splice(hookAt, 1)
  }
  const notes: string[] = []
  // H5 with no claim captions the hook line instead, never a claim of its own.
  if (pattern?.id === 'H5' && !values.claim) {
    missing.push('claim')
    notes.push('H5 Bold claim had no claim from the brief, so the hook line is the headline.')
  }
  if (pattern && !pattern.goals.includes(goal)) {
    notes.push(`${pattern.id} ${pattern.name} suits ${pattern.goals.join(' and ')} ads; this one is for ${goal}.`)
  }
  const suggestedHookPatterns = AD_HOOK_PATTERNS.filter(
    (candidate) =>
      candidate.goals.includes(goal) &&
      candidate.pairsWith.includes(template.id) &&
      !(candidate.needsPerson && template.cast !== 'one person' && template.cast !== 'two people'),
  ).map((candidate) => candidate.id)
  const person = template.cast === 'one person' || template.cast === 'two people' ? pick('person') : ''

  const durationSec = clampAdDuration(brief.durationSec)
  const cutdown = durationSec < AD_CUTDOWN_UNDER
  // A template with someone on camera always speaks its lines; a style's sound only matters without one.
  const spoken = (template.cast === 'one person' || template.cast === 'two people') && template.beats.some((beat) => beat.line)
  const beats: AdPlanBeat[] = []
  const timeline: string[] = []
  // H2 with no offer falls back to the hook line; `missing` already flags the offer.
  const offerFirst = pattern?.id === 'H2' && Boolean(values.offer)
  const problemGiven = Boolean(clean(brief.problem))
  for (const beat of timeBeats(withHookPattern(template, pattern), durationSec)) {
    const line = spoken ? sentence(promptFill(beat.line, values, problemGiven).replace(/^["']|["']$/g, '')) : ''
    const fallsBack = (pattern?.id === 'H2' && !offerFirst) || (pattern?.id === 'H5' && !values.claim)
    let caption = beat.job === 'hook' && fallsBack ? '{hook}' : beat.onScreen
    // Offer-first: the offer sits over the hook, so no later caption repeats it (it is still said).
    if (offerFirst && beat.job !== 'hook') caption = beat.job === 'offer' ? '' : caption?.replace('{offer}. ', '')
    caption = briefCaption(caption, beat.job, values, problemGiven)
    const onScreen = fill(caption, values)
    beats.push({
      startSec: beat.startSec,
      endSec: beat.endSec,
      job: beat.job,
      ...(line ? { line } : {}),
      ...(onScreen ? { onScreen } : {}),
    })
    const said = line ? ` They say: "${line}"` : ''
    timeline.push(`${beat.startSec}-${beat.endSec}s: ${sentence(promptFill(beat.camera, values, problemGiven))} ${sentence(promptFill(beat.action, values, problemGiven))}${said}`)
  }

  const prompt = [
    `Vertical ${AD_RATIO}, exactly ${durationSec} seconds. ${template.name} ad for ${product}.`,
    `${sentence(style.camera)} ${sentence(style.texture)}`,
    `Setting: ${sentence(style.setting)}`,
    ...castLines(template, person, brief),
    ...timeline,
    spoken ? 'Only their voice and room tone. No background music.' : 'No speech and no music. Music is added after.',
    'No subtitles or on-screen text. No logos other than the product’s own. No floating product.',
    spoken
      ? 'They say only the lines written here, word for word. No other claims, numbers, prices, ratings or reviews.'
      : 'No claims, numbers, prices, ratings or reviews anywhere in the video.',
  ].filter(Boolean).join(' ')

  return {
    ok: true,
    plan: {
      template: { id: template.id, name: template.name, evidence: template.evidence },
      style: { id: style.id, name: style.name },
      hookPattern: pattern ? { id: pattern.id, name: pattern.name } : null,
      goal,
      suggestedHookPatterns,
      notes,
      claimRule: AD_CLAIM_RULE,
      durationSec,
      cutdown,
      prompt,
      startVideo: {
        model: AD_VIDEO_MODEL,
        duration: durationSec,
        ratio: AD_RATIO,
        resolution: AD_VIDEO_RESOLUTION,
        generateAudio: spoken,
      },
      beats,
      captions: beats.filter((beat) => beat.onScreen).map((beat) => ({ startSec: beat.startSec, endSec: beat.endSec, text: beat.onScreen as string })),
      captionStyle: style.captions,
      hookCaptionStyle: pattern?.hookCaptions ?? style.captions,
      captionPlacement: AD_CAPTION_PLACEMENT,
      captionLook: clean(brief.styleSetId)
        ? { styleSetId: clean(brief.styleSetId), source: 'style set', note: `Captions take reel style set ${clean(brief.styleSetId)}: its font, colours and layout.` }
        : { styleSetId: null, source: 'brand default', note: 'Captions take the brand’s default reel look: its font, colours and layout.' },
      missing,
    },
  }
}

export type AdLibraryFilter = {
  /** Keeps the hook patterns that suit this goal. */
  goal?: AdGoal
  category?: AdCategory
  audience?: AdAudience
  needs?: AdProductNeed
}

const fitsCategory = (categories: readonly AdCategory[], category: AdCategory | undefined) =>
  !category || category === 'any' || categories.includes(category) || categories.includes('any')

/**
 * What list_ad_templates returns: the hook patterns, and every template and style, by id and name,
 * with their tags. A filter keeps the templates and styles that fit; `any` entries always fit a category.
 */
export function listAdLibrary(filter: AdLibraryFilter = {}) {
  const templates = AD_TEMPLATES.filter(
    (template) =>
      fitsCategory(template.tags.category, filter.category) &&
      (!filter.audience || template.tags.audience.includes(filter.audience)) &&
      (!filter.needs || template.tags.needs.includes(filter.needs)),
  )
  return {
    shape: {
      ratio: AD_RATIO,
      durationSec: { min: AD_DURATION_MIN, max: AD_DURATION_MAX, default: AD_DURATION_DEFAULT, cutdownUnder: AD_CUTDOWN_UNDER },
      model: AD_VIDEO_MODEL,
    },
    ...(filter.goal || filter.category || filter.audience || filter.needs ? { filter } : {}),
    claimRule: AD_CLAIM_RULE,
    captionLook: AD_CAPTION_LOOK_RULE,
    goals: AD_GOAL_CTA,
    hookPatterns: AD_HOOK_PATTERNS.filter((pattern) => !filter.goal || pattern.goals.includes(filter.goal)).map((pattern) => ({
      id: pattern.id,
      name: pattern.name,
      opening: pattern.opening,
      evidence: pattern.evidence,
      seenIn: pattern.seenIn,
      pairsWith: [...pattern.pairsWith],
      emotion: [...pattern.emotion],
      goals: [...pattern.goals],
      ...(pattern.needsPerson ? { needsPerson: true } : {}),
    })),
    hookPatternEmotions: `Emotion groups follow ${AD_HOOK_VAULT_SOURCE} (HubSpot Media). Write the hook line in the brand's own voice.`,
    templates: templates.map((template) => ({
      id: template.id,
      name: template.name,
      bestFor: template.bestFor,
      cast: template.cast,
      tags: { category: [...template.tags.category], audience: [...template.tags.audience], needs: [...template.tags.needs] },
      styles: [...template.styles],
      hookPatterns: AD_HOOK_PATTERNS.filter((pattern) => pattern.pairsWith.includes(template.id) && (!filter.goal || pattern.goals.includes(filter.goal))).map((pattern) => pattern.id),
      beats: template.beats.map((beat) => beat.job),
      evidence: template.evidence,
    })),
    styles: AD_STYLES.filter((style) => fitsCategory(style.category, filter.category)).map((style) => ({
      id: style.id,
      name: style.name,
      bestFor: style.bestFor,
      category: [...style.category],
      sound: style.sound,
      captions: style.captions,
      source: style.source,
    })),
  }
}
