import { z } from 'zod'
import {
  HAIKU_MODEL,
  callOpenRouter,
  parseAIResponse,
} from '@/lib/ai/openrouter'
import type {
  CarouselRenderSlide,
  CarouselSlideKind,
} from '@/lib/content/carousel-render-contract'
import {
  resolveCarouselReferenceEntry,
  resolveCarouselSemanticStyleHints,
  resolveCarouselSlideTextSlots,
  type CarouselArchetypeRole,
  type CarouselStyleProfile,
  type CarouselTextSlotContract,
} from '@/lib/content/carousel-style-profile'

export interface CarouselCopyMetric {
  headlineLines: number
  bodyLines: number
  fitScale: number
  headlineOverflow?: boolean
  bodyOverflow?: boolean
}

export type CarouselCopyFitReason =
  | 'headline_underfilled'
  | 'headline_overfilled'
  | 'body_underfilled'
  | 'body_overfilled'
  | 'headline_forbidden'
  | 'headline_required'
  | 'body_forbidden'
  | 'body_required'
  | 'layout_scaled'
  | 'duplicate_headline'
  | 'body_incomplete'

export type CarouselCopyPolicyStatus = 'pass' | 'blocked'

export type CarouselTextMode =
  | 'headline_phrase'
  | 'complete_prose'
  | 'label'
  | 'quote'
  | 'cta'
  | 'none'

export interface CarouselGenerationCopyContract {
  position: number
  kind: CarouselSlideKind
  archetypeId: string
  archetypeRole: CarouselArchetypeRole
  source: 'reference_layout' | 'archetype'
  narrativeJob: string
  semanticPattern: Array<{
    visualRole: string
    contentKind: string
    intent?: string
  }>
  semanticStyleHints: Array<{
    visualRole: string
    contentKind: string
    baseColor?: string
    emphasisColor?: string
  }>
  headline: CarouselTextSlotContract & { textMode: CarouselTextMode }
  body: CarouselTextSlotContract & { textMode: CarouselTextMode }
}

export interface PreparedCarouselCopy {
  source: Pick<CarouselRenderSlide, 'headline' | 'body' | 'highlightPhrase'>
  fitted: Pick<CarouselRenderSlide, 'headline' | 'body' | 'highlightPhrase'>
  status: CarouselCopyPolicyStatus
  reasons: CarouselCopyFitReason[]
  rewriteAttempts: number
  contract: CarouselGenerationCopyContract
}

export interface CarouselCopyFitVerdict {
  status: 'pass' | 'rewrite'
  reasons: CarouselCopyFitReason[]
}

const HARD_COPY_REASONS = new Set<CarouselCopyFitReason>([
  'body_incomplete',
  'headline_required',
  'body_required',
  'headline_forbidden',
  'body_forbidden',
])

export function hasHardCarouselCopyFailure(
  reasons: readonly CarouselCopyFitReason[],
  metric?: Pick<
    CarouselCopyMetric,
    'headlineOverflow' | 'bodyOverflow' | 'headlineLines' | 'bodyLines'
  >,
  limits?: { headlineMaxLines?: number; bodyMaxLines?: number },
): boolean {
  return Boolean(
    metric?.headlineOverflow ||
    metric?.bodyOverflow ||
    (limits?.headlineMaxLines !== undefined &&
      (metric?.headlineLines ?? 0) > limits.headlineMaxLines) ||
    (limits?.bodyMaxLines !== undefined &&
      (metric?.bodyLines ?? 0) > limits.bodyMaxLines) ||
    reasons.some((reason) => HARD_COPY_REASONS.has(reason)),
  )
}

const rewriteSchema = z.object({
  headline: z.string().trim().max(180),
  body: z.string().trim().max(520),
  highlightPhrase: z.string().trim().max(80),
})

export const carouselWordCount = (value: string | undefined): number =>
  value?.trim().split(/\s+/).filter(Boolean).length ?? 0

const COMPLETE_PROSE_END = /[.!?…](?:["'”’\])}]+)?$/u
const DANGLING_PROSE_END = /\b(?:and|as|at|by|for|from|in|of|on|or|the|to|with)\s*[.!?…]?["'”’\])}]*$/iu

export function isCompleteCarouselProse(value: string | undefined): boolean {
  const normalized = value?.trim() ?? ''
  if (!normalized) return true
  return COMPLETE_PROSE_END.test(normalized) && !DANGLING_PROSE_END.test(normalized)
}

export function carouselSlideKindForPosition(
  position: number,
  totalSlides: number,
): CarouselSlideKind {
  if (position === 1) return 'cover'
  if (position === 3) return 'receipt'
  if (position === 4) return 'decode'
  if (position === totalSlides && totalSlides > 1) return 'close'
  return 'news'
}

function narrativeJob(kind: CarouselSlideKind): string {
  if (kind === 'cover') return 'State the hook and core development without resolving the whole story.'
  if (kind === 'receipt') return 'Explain the numbers, evidence, transaction, or mechanism.'
  if (kind === 'decode') return 'Explain the supported consequence or why the event matters.'
  if (kind === 'close') return 'Complete the story with a supported takeaway; use a CTA only when the reference does.'
  return 'Add a distinct factual development that is not already covered by another slide.'
}

export function resolveCarouselTextMode(
  slot: 'headline' | 'body',
  archetypeRole: CarouselArchetypeRole,
  contract: CarouselTextSlotContract,
): CarouselTextMode {
  if (contract.presence === 'forbidden') return 'none'
  if (slot === 'headline') return 'headline_phrase'
  if (archetypeRole === 'close_cta') return 'cta'
  return 'complete_prose'
}

export function compileCarouselGenerationCopyContracts(
  profile: CarouselStyleProfile,
  totalSlides: number,
): CarouselGenerationCopyContract[] {
  return Array.from({ length: totalSlides }, (_, index) => {
    const position = index + 1
    const kind = carouselSlideKindForPosition(position, totalSlides)
    const slots = resolveCarouselSlideTextSlots(profile, { position, kind })
    const semanticPattern = resolveCarouselReferenceEntry(profile, { position, kind })
      ?.layout?.semanticElements?.map((element) => ({
        visualRole: element.role,
        contentKind: element.kind,
        ...(element.intent ? { intent: element.intent } : {}),
      })) ?? []
    const semanticStyleHints = resolveCarouselSemanticStyleHints(profile, { position, kind })
      .map((style) => ({
        visualRole: style.visualRole,
        contentKind: style.contentKind,
        ...(style.colorSemantics?.baseColor ? { baseColor: style.colorSemantics.baseColor } : {}),
        ...(style.colorSemantics?.emphasisColor ? { emphasisColor: style.colorSemantics.emphasisColor } : {}),
      }))
    return {
      position,
      kind,
      archetypeId: slots.archetype.id,
      archetypeRole: slots.archetype.role,
      source: slots.source,
      narrativeJob: narrativeJob(kind),
      semanticPattern,
      semanticStyleHints,
      headline: {
        ...slots.headline,
        textMode: resolveCarouselTextMode('headline', slots.archetype.role, slots.headline),
      },
      body: {
        ...slots.body,
        textMode: resolveCarouselTextMode('body', slots.archetype.role, slots.body),
      },
    }
  })
}

export function formatCarouselGenerationCopyContracts(
  contracts: CarouselGenerationCopyContract[],
): string {
  return contracts.map((contract) => [
    `Slide ${contract.position} (${contract.kind}; ${contract.archetypeRole}; ${contract.source}):`,
    `- narrative job: ${contract.narrativeJob}`,
    ...(contract.semanticPattern.length > 0
      ? [`- reference information pattern: ${contract.semanticPattern.map((element) =>
          `${element.visualRole}=${element.contentKind}${element.intent ? ` (${element.intent})` : ''}`,
        ).join('; ')}. Use equivalent article facts only; never reuse reference facts.`]
      : []),
    ...(contract.semanticStyleHints.length > 0
      ? [`- semantic style hints: ${contract.semanticStyleHints.map((hint) => [
          `${hint.visualRole}=${hint.contentKind}`,
          hint.baseColor ? `base ${hint.baseColor}` : '',
          hint.emphasisColor ? `emphasis ${hint.emphasisColor}` : '',
        ].filter(Boolean).join(' ')).join('; ')}. Apply these categories to equivalent new-story facts only. A category-specific base colour applies only when that field contains that semantic category; it is not a global text-colour rule. Prefer highlight_phrase from the highest-confidence styled headline category that is actually present in the new story.`]
      : []),
    `- headline: ${contract.headline.presence}; ${contract.headline.minWords}-${contract.headline.maxWords} words; target ${contract.headline.targetLines}, max ${contract.headline.maxLines} rendered lines; ${contract.headline.textMode}`,
    ...(contract.headline.colorSemantics?.emphasisColor
      ? [`- headline colour semantics: base ${contract.headline.colorSemantics.baseColor}; emphasis ${contract.headline.colorSemantics.emphasisColor}; ${contract.headline.colorSemantics.emphasisMode} emphasis. Choose highlight_phrase from the new story's most meaningful entity, outcome, statistic, or action; never copy the reference words.`]
      : []),
    `- body: ${contract.body.presence}; ${contract.body.minWords}-${contract.body.maxWords} words; target ${contract.body.targetLines}, max ${contract.body.maxLines} rendered lines; ${contract.body.textMode}`,
  ].join('\n')).join('\n')
}

function joinCopyLead(lead: string, body: string): string {
  const normalizedLead = lead.trim()
  const normalizedBody = body.trim()
  if (!normalizedLead) return normalizedBody
  if (!normalizedBody) return normalizedLead
  const separator = /[.!?]$/.test(normalizedLead) ? ' ' : '. '
  return `${normalizedLead}${separator}${normalizedBody}`
}

/**
 * Enforce structural slot prohibitions before asking a model to improve copy density.
 * A model retry may shorten prose, but it must not be the only thing preventing hidden copy from
 * surviving in a layout that has no matching slot. Content moved out of a forbidden slot is merged
 * into the available slot so the renderer never silently discards the story's key information.
 */
export function normalizeCarouselCopyForSlots(
  slide: CarouselRenderSlide,
  profile: CarouselStyleProfile,
): Pick<CarouselRenderSlide, 'headline' | 'body' | 'highlightPhrase'> & { changed: boolean } {
  const slots = resolveCarouselSlideTextSlots(profile, slide)
  let headline = slide.headline.trim()
  let body = slide.body?.trim() ?? ''
  let highlightPhrase = slide.highlightPhrase
  let changed = false

  if (slots.headline.presence === 'forbidden' && headline) {
    if (slots.body.presence !== 'forbidden') body = joinCopyLead(headline, body)
    headline = ''
    highlightPhrase = undefined
    changed = true
  }
  if (slots.body.presence === 'forbidden' && body) {
    if (slots.headline.presence !== 'forbidden') headline = joinCopyLead(headline, body)
    body = ''
    changed = true
  }

  return { headline, body, highlightPhrase, changed }
}

const numericTokens = (value: string | undefined): string[] =>
  value?.match(/\d[\d,.%-]*/g)?.map((token) => token.toLocaleLowerCase()) ?? []

function respectsSlotWordBudget(
  value: string,
  slot: ReturnType<typeof resolveCarouselSlideTextSlots>['headline'],
): boolean {
  const words = carouselWordCount(value)
  if (slot.presence === 'forbidden') return words === 0
  if (slot.presence === 'required' && words === 0) return false
  if (words === 0) return true
  return words >= slot.minWords && words <= slot.maxWords
}

function dedupeReasons(reasons: CarouselCopyFitReason[]): CarouselCopyFitReason[] {
  return Array.from(new Set(reasons))
}

export function evaluateCarouselCopyContract(
  slide: CarouselRenderSlide,
  profile: CarouselStyleProfile,
  siblingHeadlines: string[] = [],
): CarouselCopyFitVerdict {
  const slots = resolveCarouselSlideTextSlots(profile, slide)
  const headlineWords = carouselWordCount(slide.headline)
  const bodyWords = carouselWordCount(slide.body)
  const reasons: CarouselCopyFitReason[] = []

  if (slots.headline.presence === 'forbidden' && headlineWords > 0) reasons.push('headline_forbidden')
  if (slots.headline.presence === 'required' && headlineWords === 0) reasons.push('headline_required')
  if (slots.body.presence === 'forbidden' && bodyWords > 0) reasons.push('body_forbidden')
  if (slots.body.presence === 'required' && bodyWords === 0) reasons.push('body_required')

  if (slots.headline.presence !== 'forbidden' && headlineWords > 0) {
    if (headlineWords < slots.headline.minWords) reasons.push('headline_underfilled')
    if (headlineWords > slots.headline.maxWords) reasons.push('headline_overfilled')
  }
  if (slots.body.presence !== 'forbidden' && bodyWords > 0) {
    if (bodyWords < slots.body.minWords) reasons.push('body_underfilled')
    if (bodyWords > slots.body.maxWords) reasons.push('body_overfilled')
    if (
      resolveCarouselTextMode('body', slots.archetype.role, slots.body) === 'complete_prose' &&
      !isCompleteCarouselProse(slide.body)
    ) reasons.push('body_incomplete')
  }
  if (siblingHeadlines.some((headline) => headlineSimilarity(slide.headline, headline) >= 0.72)) {
    reasons.push('duplicate_headline')
  }

  const uniqueReasons = dedupeReasons(reasons)
  return { status: uniqueReasons.length ? 'rewrite' : 'pass', reasons: uniqueReasons }
}

const headlineTokens = (value: string): Set<string> =>
  new Set(
    value
      .toLocaleLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((token) => token.length > 1),
  )

export function headlineSimilarity(left: string, right: string): number {
  const leftTokens = headlineTokens(left)
  const rightTokens = headlineTokens(right)
  if (leftTokens.size === 0 || rightTokens.size === 0) return 0
  const intersection = [...leftTokens].filter((token) => rightTokens.has(token)).length
  const union = new Set([...leftTokens, ...rightTokens]).size
  return union > 0 ? intersection / union : 0
}

export function evaluateCarouselCopyFit(
  slide: CarouselRenderSlide,
  metric: CarouselCopyMetric,
  profile: CarouselStyleProfile,
  siblingHeadlines: string[] = [],
): CarouselCopyFitVerdict {
  const slots = resolveCarouselSlideTextSlots(profile, slide)
  const headlineSlot = slots.headline
  const bodySlot = slots.body
  const headlineWords = carouselWordCount(slide.headline)
  const bodyWords = carouselWordCount(slide.body)
  const headlineActive = headlineSlot.presence === 'required' || headlineWords > 0
  const bodyActive = bodySlot.presence === 'required' || bodyWords > 0
  const reasons: CarouselCopyFitReason[] = [
    ...evaluateCarouselCopyContract(slide, profile, siblingHeadlines).reasons,
  ]
  if (
    headlineSlot.presence !== 'forbidden' &&
    headlineActive &&
    metric.headlineLines < headlineSlot.targetLines &&
    headlineWords < headlineSlot.minWords
  ) reasons.push('headline_underfilled')
  if (
    headlineSlot.presence !== 'forbidden' &&
    headlineActive &&
    (metric.headlineOverflow ||
    metric.headlineLines > headlineSlot.maxLines ||
    headlineWords > headlineSlot.maxWords)
  ) reasons.push('headline_overfilled')
  if (
    bodySlot.presence !== 'forbidden' &&
    bodyActive &&
    metric.bodyLines < bodySlot.targetLines &&
    bodyWords < bodySlot.minWords
  ) reasons.push('body_underfilled')
  if (
    bodySlot.presence !== 'forbidden' &&
    bodyActive &&
    (metric.bodyOverflow ||
    metric.bodyLines > bodySlot.maxLines ||
    bodyWords > bodySlot.maxWords)
  ) reasons.push('body_overfilled')
  if (metric.fitScale < 0.94) reasons.push('layout_scaled')
  const uniqueReasons = dedupeReasons(reasons)
  return { status: uniqueReasons.length ? 'rewrite' : 'pass', reasons: uniqueReasons }
}

const SYSTEM_PROMPT = `You are a precise newsroom carousel copy fitter.

Rewrite only the supplied slide copy so it fits the measured visual layout.
Preserve the story's meaning, named entities, numbers, attribution, and factual certainty.
You may use relevant context explicitly present in the supplied article title or summary.
Never invent facts, quotes, consequences, dates, figures, or background information.
Do not add filler merely to reach a length target.
The headline must be a complete, compelling phrase.
The body must be complete prose, not fragments.
Choose a meaningful phrase copied exactly from the rewritten headline for highlightPhrase. When
semantic emphasis colours are supplied, prefer the story's key entity, outcome, statistic, or
action; never emphasize filler words.
Return JSON only.`

export async function rewriteCarouselCopyToFit(params: {
  slide: CarouselRenderSlide
  metric: CarouselCopyMetric
  profile: CarouselStyleProfile
  articleTitle: string
  articleSummary: string
  reasons: CarouselCopyFitReason[]
  siblingSlides: Array<Pick<CarouselRenderSlide, 'position' | 'kind' | 'headline' | 'body'>>
}): Promise<Pick<CarouselRenderSlide, 'headline' | 'body' | 'highlightPhrase'> | null> {
  if (!process.env.OPENROUTER_API_KEY) return null
  const slots = resolveCarouselSlideTextSlots(params.profile, params.slide)
  const headlineSlot = slots.headline
  const bodySlot = slots.body
  const prompt = `Article title: ${params.articleTitle}
Article summary: ${params.articleSummary || '(not available)'}

Slide role: ${params.slide.kind}
Current headline: ${params.slide.headline}
Current body: ${params.slide.body || ''}
Current highlighted phrase: ${params.slide.highlightPhrase || '(none)'}

This slide must own a distinct narrative job:
- news: state a new event or development
- receipt: explain the numbers, transaction, evidence, or mechanism
- decode: explain consequences or why the event matters
- close: give the supported takeaway without repeating the hook

Other slides already cover:
${params.siblingSlides.map((slide) => `- Slide ${slide.position} (${slide.kind}): ${slide.headline}${slide.body ? ` — ${slide.body}` : ''}`).join('\n') || '- none'}

Do not reuse another slide's headline angle or merely add/remove one adjective. This slide's headline
must have less than 72% meaningful-word overlap with every headline above.

Measured result:
- headline lines: ${params.metric.headlineLines}
- body lines: ${params.metric.bodyLines}
- layout scale: ${params.metric.fitScale}
- failures: ${params.reasons.join(', ')}

Required capacity:
- capacity source: ${slots.source}
- headline presence: ${headlineSlot.presence}
- headline: ${headlineSlot.minWords}-${headlineSlot.maxWords} words, target ${headlineSlot.targetLines} rendered lines
- body presence: ${bodySlot.presence}
- body: ${bodySlot.minWords}-${bodySlot.maxWords} words, target ${bodySlot.targetLines} rendered lines
- if a slot is forbidden, return an empty string for it
- highlighted phrase: empty when headline is forbidden; otherwise 2-5 words copied exactly from the headline
${headlineSlot.colorSemantics?.emphasisColor
  ? `- detected colour pattern: base ${headlineSlot.colorSemantics.baseColor}, emphasis ${headlineSlot.colorSemantics.emphasisColor}, mode ${headlineSlot.colorSemantics.emphasisMode}`
  : '- no detected semantic emphasis colour; keep highlightPhrase meaningful for the brand accent fallback'}

Return:
{"headline":"...","body":"...","highlightPhrase":"..."}`

  try {
    const raw = await callOpenRouter(SYSTEM_PROMPT, prompt, {
      model: HAIKU_MODEL,
      temperature: 0.2,
      maxTokens: 420,
      timeout: 30_000,
      maxRetries: 1,
      responseFormat: { type: 'json_object' },
    })
    const parsed = rewriteSchema.safeParse(parseAIResponse(raw))
    if (!parsed.success) return null
    const highlight = parsed.data.highlightPhrase
    if (headlineSlot.presence === 'forbidden' && parsed.data.headline) return null
    if (headlineSlot.presence === 'required' && !parsed.data.headline) return null
    if (bodySlot.presence === 'forbidden' && parsed.data.body) return null
    if (bodySlot.presence === 'required' && !parsed.data.body) return null
    if (!respectsSlotWordBudget(parsed.data.headline, headlineSlot)) return null
    if (!respectsSlotWordBudget(parsed.data.body, bodySlot)) return null
    if (
      resolveCarouselTextMode('body', slots.archetype.role, bodySlot) === 'complete_prose' &&
      !isCompleteCarouselProse(parsed.data.body)
    ) return null
    if (highlight && !parsed.data.headline.toLocaleLowerCase().includes(highlight.toLocaleLowerCase())) return null
    const requiredNumbers = new Set([
      ...numericTokens(params.slide.headline),
      ...numericTokens(params.slide.body),
    ])
    const rewrittenNumbers = new Set(numericTokens(`${parsed.data.headline} ${parsed.data.body}`))
    if ([...requiredNumbers].some((token) => !rewrittenNumbers.has(token))) return null
    if (parsed.data.headline && params.siblingSlides.some(
      (slide) => headlineSimilarity(parsed.data.headline, slide.headline) >= 0.72,
    )) return null
    return {
      headline: parsed.data.headline,
      body: parsed.data.body,
      highlightPhrase: highlight || undefined,
    }
  } catch (error) {
    console.warn(`[html-carousel] copy-fit rewrite failed for slide ${params.slide.position}:`, error)
    return null
  }
}

export async function prepareCarouselCopyForSlots(params: {
  source: Pick<CarouselRenderSlide, 'headline' | 'body' | 'highlightPhrase'>
  position: number
  totalSlides: number
  profile: CarouselStyleProfile
  articleTitle: string
  articleSummary: string
  siblingSlides: Array<Pick<CarouselRenderSlide, 'position' | 'kind' | 'headline' | 'body'>>
  maxRewriteAttempts?: number
}): Promise<PreparedCarouselCopy> {
  const contract = compileCarouselGenerationCopyContracts(params.profile, params.totalSlides)[params.position - 1]
  const source = {
    headline: params.source.headline.trim(),
    body: params.source.body?.trim() ?? '',
    highlightPhrase: params.source.highlightPhrase?.trim() || undefined,
  }
  let slide: CarouselRenderSlide = {
    position: params.position,
    kind: contract.kind,
    ...source,
    styleArchetypeId: contract.archetypeId,
    styleArchetypeRole: contract.archetypeRole,
    asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' },
  }
  const normalized = normalizeCarouselCopyForSlots(slide, params.profile)
  slide = {
    ...slide,
    headline: normalized.headline,
    body: normalized.body,
    highlightPhrase: normalized.highlightPhrase,
  }
  let verdict = evaluateCarouselCopyContract(
    slide,
    params.profile,
    params.siblingSlides.map((sibling) => sibling.headline),
  )
  let rewriteAttempts = 0
  const maxRewriteAttempts = params.maxRewriteAttempts ?? 2

  while (verdict.status === 'rewrite' && rewriteAttempts < maxRewriteAttempts) {
    rewriteAttempts++
    const rewritten = await rewriteCarouselCopyToFit({
      slide,
      metric: {
        headlineLines: contract.headline.targetLines,
        bodyLines: contract.body.targetLines,
        fitScale: 1,
      },
      profile: params.profile,
      articleTitle: params.articleTitle,
      articleSummary: params.articleSummary,
      reasons: verdict.reasons,
      siblingSlides: params.siblingSlides,
    })
    if (!rewritten) continue
    slide = { ...slide, ...rewritten }
    verdict = evaluateCarouselCopyContract(
      slide,
      params.profile,
      params.siblingSlides.map((sibling) => sibling.headline),
    )
  }

  return {
    source,
    fitted: {
      headline: slide.headline,
      body: slide.body,
      highlightPhrase: slide.highlightPhrase,
    },
    status: verdict.status === 'pass' ? 'pass' : 'blocked',
    reasons: verdict.reasons,
    rewriteAttempts,
    contract,
  }
}
