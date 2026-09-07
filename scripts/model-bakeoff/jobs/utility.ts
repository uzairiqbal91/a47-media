/**
 * The small jobs. Prompts are copied from the production modules (they are module-private there
 * and take no model argument); the copies are marked with the source file so drift is findable.
 *
 *   caption-fit          — shorten a caption to a platform limit (rewrite-caption.ts). Sonnet today.
 *   classify-topics      — 5–10 topic tags for a feed article (article-classifier.ts). Haiku today.
 *   needs-search         — YES/NO: does this video prompt need web research? (topic-classifier.ts). Haiku today.
 *   enhance-video-prompt — turn a rough idea into a Seedance production prompt. Sonnet today.
 */
import { buildSeedanceEnhanceSystemPrompt } from '../../../src/lib/ai/seedance-enhance-prompt'
import { parseAIResponse } from '../../../src/lib/ai/openrouter'
import { resolveArticleBody } from '../../../src/lib/content/article-body'
import { captionLength } from '../../../src/lib/content/sources'

import {
  directCall,
  recordFromDirect,
  spread,
  type BakeoffItem,
  type BakeoffJob,
  type CallRecord,
  type JobContext,
} from '../lib'

const variantOf = (model: string, ctx: JobContext) => (ctx.reasoning ? `${model}@reasoning=${ctx.reasoning.effort}` : model)

// ── caption-fit ───────────────────────────────────────────────────────────────────────────────────

const CAPTION_LIMIT = 600
const CAPTION_PLATFORM = 'linkedin'

/** Copied from src/lib/social/rewrite-caption.ts `systemPrompt(budget, platform)`. */
function captionSystemPrompt(budget: number, platformName: string): string {
  return [
    `You rewrite social captions to fit a hard character limit.`,
    `Rewrite the caption for ${platformName} in ${budget} characters or fewer.`,
    ``,
    `Rules:`,
    `- Keep the main point, the specific facts, and the numbers. Do not add any fact, figure, name,`,
    `  quote or claim that is not in the original.`,
    `- Never invent a link, URL or handle. If the original has no link, the rewrite has none.`,
    `- Keep the original's language and tone. Do not add hashtags or emoji that were not there.`,
    `- It must read as a complete post, not a summary of one. No trailing ellipsis.`,
    `- Return ONLY the rewritten caption. No preamble, no quotes around it, no explanation.`,
  ].join('\n')
}

async function bodyItems(ctx: JobContext, limit: number, minChars: number, maxChars: number, cut: (body: string) => string): Promise<BakeoffItem[]> {
  const { data, error } = await ctx.sb
    .from('content_outputs').select('id, content, client_workspace_id, created_at')
    .eq('is_current', true)
    .gte('created_at', new Date(Date.now() - 45 * 86_400_000).toISOString())
    .order('created_at', { ascending: false }).limit(limit * 6)
  if (error) throw new Error(error.message)
  const rows = ((data ?? []) as Array<{ id: string; content: unknown; client_workspace_id: string }>)
    .map((r) => ({ id: r.id, ws: r.client_workspace_id, text: cut(resolveArticleBody(r.content)?.body ?? '') }))
    .filter((r) => r.text.length >= minChars && r.text.length <= maxChars)
  return spread(rows, (r) => r.ws, 3, limit).map((r) => ({ id: r.id, meta: { text: r.text, workspaceId: r.ws } }))
}

/** The first paragraphs of a body, cut at a sentence boundary near 1,100 characters. */
function openingAsCaption(body: string): string {
  const plain = body.replace(/^#+ .*$/gm, '').replace(/\*\*/g, '').replace(/\[(.*?)\]\(.*?\)/g, '$1').trim()
  if (plain.length <= 1_100) return plain
  const cutAt = plain.lastIndexOf('. ', 1_100)
  return cutAt > 700 ? plain.slice(0, cutAt + 1) : plain.slice(0, 1_100)
}

export const captionFitJob: BakeoffJob = {
  name: 'caption-fit',
  tier: 'utility',
  supportsReasoning: true,
  baseline: 'anthropic/claude-sonnet-4.5',
  description: `Shorten a ~1,000-character caption to ${CAPTION_LIMIT} characters without adding facts or links.`,
  loadItems: (ctx, limit) => bodyItems(ctx, limit, 800, 1_200, openingAsCaption),
  async run(item, model, ctx): Promise<CallRecord> {
    const text = item.meta.text as string
    const result = await directCall({
      model,
      system: captionSystemPrompt(CAPTION_LIMIT, 'LinkedIn'),
      user: text,
      temperature: 0.3,
      maxTokens: 600,
      timeoutMs: 40_000,
      reasoning: ctx.reasoning,
    })
    const out = result.content.trim()
    const len = captionLength(out, CAPTION_PLATFORM)
    const hadUrl = /https?:\/\//i.test(text)
    return recordFromDirect('caption-fit', item, model, variantOf(model, ctx), result, {
      chars: len,
      // `finished` is not decoration. Scored as `len <= LIMIT` alone, this rewarded the exact
      // failure it exists to catch: `gemini-3.8-flash` returned 12 captions cut off MID-WORD after
      // ~575 reasoning tokens ate the 600-token budget, and scored 100% against Sonnet's 16%. The
      // shorter the truncation, the better it scored. A fit is only a fit if the model STOPPED.
      finished: result.ok ? result.finishReason === 'stop' : null,
      fits: result.ok ? len <= CAPTION_LIMIT && result.finishReason === 'stop' : null,
      inventedUrl: result.ok ? !hadUrl && /https?:\/\//i.test(out) : null,
      trailingEllipsis: result.ok ? /(\.\.\.|…)\s*$/.test(out) : null,
      ratio: result.ok && text.length > 0 ? Math.round((out.length / text.length) * 100) / 100 : null,
    })
  },
  pairwiseRubric: 'Two rewrites of the same caption to fit a hard character limit. Prefer the one that keeps the original\'s main point, specific facts and numbers, adds nothing (no new facts, links, hashtags or emoji), keeps the tone, and reads as a complete post rather than a summary. A rewrite over the limit or with a trailing ellipsis loses.',
  briefFor: (item) => `Limit: ${CAPTION_LIMIT} characters.\n\nOriginal caption:\n${item.meta.text as string}`,
}

// ── classify-topics ───────────────────────────────────────────────────────────────────────────────

/** Copied from src/lib/ai/article-classifier.ts `CLASSIFIER_SYSTEM_PROMPT`. */
const CLASSIFIER_SYSTEM_PROMPT = `You are a news article classifier. Given an article title and summary, return a JSON array of 5-10 lowercase topic tags.

Include TWO types of tags:
1. **Interest category tags** — use these exact labels when they apply: "politics", "business", "technology", "science", "health", "sports", "arts & culture", "world", "climate & environment", "opinion", "lifestyle", "education", "real estate", "food & dining", "travel", "fashion", "automotive", "cryptocurrency"
2. **Open vocabulary tags** — countries, regions, specific subtopics, industries, organizations, or notable entities mentioned (e.g., "malaysia", "electric vehicles", "opec", "artificial intelligence", "middle east")

Rules:
- ALL tags must be lowercase
- Return ONLY a valid JSON array of strings, nothing else
- Include 5-10 tags total
- Be specific: prefer "malaysia" over "asia", prefer "electric vehicles" over "cars"
- Include at least one interest category tag when applicable`

export const classifyTopicsJob: BakeoffJob = {
  name: 'classify-topics',
  tier: 'cheap',
  supportsReasoning: true,
  baseline: 'anthropic/claude-haiku-4.5',
  description: '5–10 topic tags for a real feed article (title + summary).',
  async loadItems(ctx, limit) {
    const { data, error } = await ctx.sb
      .from('feed_articles').select('id, title, summary, source')
      .not('summary', 'is', null)
      .order('created_at', { ascending: false }).limit(limit * 3)
    if (error) throw new Error(error.message)
    const rows = ((data ?? []) as Array<{ id: string; title: string; summary: string | null; source: string | null }>)
      .filter((r) => r.title && (r.summary ?? '').length > 80)
    return spread(rows, (r) => r.source ?? 'none', 4, limit).map((r) => ({ id: r.id, meta: { title: r.title, summary: r.summary } }))
  },
  async run(item, model, ctx): Promise<CallRecord> {
    const result = await directCall({
      model,
      system: CLASSIFIER_SYSTEM_PROMPT,
      user: `Title: ${item.meta.title as string}\nSummary: ${item.meta.summary as string}`,
      temperature: 0,
      maxTokens: 500,
      timeoutMs: 30_000,
      reasoning: ctx.reasoning,
    })
    const parsed = result.ok ? parseAIResponse<unknown>(result.content) : null
    const tags = Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string').map((t) => t.toLowerCase().trim()) : null
    return recordFromDirect('classify-topics', item, model, variantOf(model, ctx), result, {
      validArray: tags !== null,
      tagCount: tags?.length ?? null,
      countInRange: tags ? tags.length >= 5 && tags.length <= 10 : null,
      allLowercase: tags ? tags.every((t) => t === t.toLowerCase()) : null,
      tags: tags ? JSON.stringify(tags) : null,
    })
  },
}

// ── needs-search ──────────────────────────────────────────────────────────────────────────────────

/** Copied from src/lib/ai/topic-classifier.ts `CLASSIFIER_SYSTEM_PROMPT`. */
const NEEDS_SEARCH_PROMPT = `You decide whether a video prompt references a specific real-world topic that would benefit from web research for visual details.

Answer YES if the prompt mentions: a specific game, sport, brand, event, person, place, cultural reference, movie, TV show, historical event, technology product, or any other identifiable subject where knowing specific visual details would improve the video prompt.

Answer NO if the prompt is generic/abstract: sunsets, animals doing simple things, abstract motion, general nature scenes, generic people walking, etc.

Respond with only YES or NO. Nothing else.`

/**
 * Real video prompts. ⚠ These are what was SUBMITTED to the video provider — i.e. mostly the
 * enhancer's OUTPUT, because the operator's raw idea is never persisted (nothing stores the
 * enhance-prompt request body). Short prompts are the closest thing to a raw idea, so the corpus is
 * capped at 600 characters: an already-enhanced 2,000-character prompt is not an input either job
 * would see in production.
 */
async function videoPromptItems(ctx: JobContext, limit: number): Promise<BakeoffItem[]> {
  const { data, error } = await ctx.sb
    .from('ai_video_generations').select('id, prompt, publisher_id, client_workspace_id, created_at')
    .not('prompt', 'is', null)
    .gte('created_at', new Date(Date.now() - 90 * 86_400_000).toISOString())
    .order('created_at', { ascending: false }).limit(limit * 25)
  if (error) throw new Error(error.message)
  const seen = new Set<string>()
  const rows = ((data ?? []) as Array<{ id: string; prompt: string; publisher_id: string | null; client_workspace_id: string | null }>)
    .filter((r) => {
      const p = r.prompt.trim()
      if (p.length < 20 || p.length > 600) return false
      const key = p.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  return spread(rows, (r) => r.client_workspace_id ?? r.publisher_id ?? 'none', 4, limit)
    .map((r) => ({ id: r.id, meta: { prompt: r.prompt.trim() } }))
}

export const needsSearchJob: BakeoffJob = {
  name: 'needs-search',
  tier: 'cheap',
  supportsReasoning: true,
  baseline: 'anthropic/claude-haiku-4.5',
  description: 'YES/NO: does this real video prompt name a specific topic worth researching?',
  loadItems: videoPromptItems,
  async run(item, model, ctx): Promise<CallRecord> {
    const result = await directCall({
      model,
      system: NEEDS_SEARCH_PROMPT,
      user: item.meta.prompt as string,
      temperature: 0,
      maxTokens: 5,
      timeoutMs: 20_000,
      reasoning: ctx.reasoning,
    })
    const answer = result.content.trim().toUpperCase()
    return recordFromDirect('needs-search', item, model, variantOf(model, ctx), result, {
      answer: answer.startsWith('YES') ? 'YES' : answer.startsWith('NO') ? 'NO' : 'OTHER',
      wellFormed: result.ok ? answer.startsWith('YES') || answer.startsWith('NO') : null,
    })
  },
}

// ── enhance-video-prompt ──────────────────────────────────────────────────────────────────────────

export const enhanceVideoPromptJob: BakeoffJob = {
  name: 'enhance-video-prompt',
  tier: 'utility',
  supportsReasoning: true,
  baseline: 'anthropic/claude-sonnet-4.5',
  description: 'Turn a real operator video idea into a Seedance 2.5 production prompt (no reference images).',
  loadItems: videoPromptItems,
  async run(item, model, ctx): Promise<CallRecord> {
    const result = await directCall({
      model,
      system: buildSeedanceEnhanceSystemPrompt('2.5'),
      user: `Audio: the model generates synchronized audio; describe sound where relevant.\nDuration: 8 seconds.\n\nUser's video idea:\n${item.meta.prompt as string}`,
      temperature: 0.7,
      maxTokens: 600,
      timeoutMs: 40_000,
      reasoning: ctx.reasoning,
    })
    return recordFromDirect('enhance-video-prompt', item, model, variantOf(model, ctx), result, {
      chars: result.content.length,
      // See the note on `caption-fit`: under the cap because it was truncated is not under the cap.
      finished: result.ok ? result.finishReason === 'stop' : null,
      underCap: result.ok ? result.content.length <= 1_500 && result.finishReason === 'stop' : null,
      hasPreamble: result.ok ? /^(here|sure|certainly|okay)/i.test(result.content.trim()) : null,
    })
  },
  pairwiseRubric: 'Two production prompts written for the same video idea, for a text-to-video model. Prefer the one that is more filmable: concrete subject, setting, camera and motion; faithful to the operator\'s idea without inventing a different scene; specific rather than generic adjectives; no preamble or commentary; within a sensible length. Penalise vagueness, contradiction, and instructions the video model cannot follow.',
  briefFor: (item) => `Operator's idea:\n${item.meta.prompt as string}`,
}
