/**
 * Job: `writer-article` — the free-form text writer, replayed from real runs.
 *
 * Mirrors the `modality: 'text'` branch of `generateContentForRun` (`src/lib/automation/pipeline.ts`)
 * by CALLING the same exported helpers it calls — `buildWriterPromptSpine`, `resolveWriterConstraints`,
 * `buildVerifiedSet`, `buildLengthLine`, `redLinesPromptBlock`, … — on the run's own stored rows:
 * `runs.brand_context_cache`, the pinned `lens_versions` row, `news` (article + verified sources),
 * the run's storyboard and selected-angle artifacts, and `runs.metadata.format_intent`.
 *
 * The same pattern `scripts/eng391-lens-contradiction-ab.ts` used, updated for the ENG-549 spine.
 * `selftest()` proves the rebuilt prompt contains the run's `brand_context_cache` and article text
 * verbatim before a single model call is made.
 *
 * Deterministic scores: JSON parses, body resolves, finish reason, word count vs the client's band.
 * Quality: pairwise judge on brief adherence, voice, groundedness and prose.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { MAX_MULTI_SOURCE_BODY_LENGTH } from '../../../src/lib/ai/grounded-judge'
import { parseAIResponse } from '../../../src/lib/ai/openrouter'
import { wrapUserContent } from '../../../src/lib/ai/prompt-safety'
import { GENERATE_FREEFORM_TEXT, getFreeformTextMaxTokens } from '../../../src/lib/ai/text-prompts'
import { isArticleTextRequest } from '../../../src/lib/automation/article-text-format'
import { resolveWriterConstraints, WRITER_CONSTRAINT_COLUMNS } from '../../../src/lib/clients/lens-writer-constraints'
import { resolveArticleBody } from '../../../src/lib/content/article-body'
import { buildVerifiedSet } from '../../../src/lib/content/claim-check'
import { operatorDirectionBlock, readFormatIntent } from '../../../src/lib/content/format-intent'
import { normalizeSources, NO_MODEL_SOURCES_BLOCK_RULE, type Source } from '../../../src/lib/content/sources'
import { buildProtectedTopicPrompt } from '../../../src/lib/content/topic-adherence'
import { operatorWordTarget, redLinesPromptBlock } from '../../../src/lib/content/writer-prompt-signals'
import { buildWriterPromptSpine } from '../../../src/lib/content/writer-prompt-spine'
import { assembleLensText } from '../../../src/lib/lens/lens-assembly'
import { buildLengthLine, NO_LENS_SENTINEL } from '../../../src/lib/lens/writer-constraints'

import {
  directCall,
  recordFromDirect,
  spread,
  wordCount,
  type BakeoffItem,
  type BakeoffJob,
  type CallRecord,
  type JobContext,
} from '../lib'

const RUN_SELECT = `
  id, client_workspace_id, created_at, brand_context_cache, metadata, selected_angle_index,
  lens_versions!runs_lens_version_id_fkey (
    id, version_number, json_payload, is_definitive, lens_type,
    ${WRITER_CONSTRAINT_COLUMNS.join(', ')}
  ),
  format_specs!runs_format_spec_id_fkey ( spec_name ),
  news!runs_news_id_fkey ( title, search_keyword, summary, deep_research_article, sources )
`

interface RunRow {
  id: string
  client_workspace_id: string
  created_at: string
  brand_context_cache: string | null
  metadata: unknown
  selected_angle_index: number | null
  lens_versions: Record<string, unknown> | null
  format_specs: { spec_name: string | null } | null
  news: {
    title: string | null
    search_keyword: string | null
    summary: string | null
    deep_research_article: string | null
    sources: unknown
  } | null
}

interface WriterItemMeta extends Record<string, unknown> {
  workspaceId: string
  workspaceName: string | null
  formatDescription: string
  lengthLine: string
  band: { min: number | null; max: number | null } | null
  targetWords: number | null
  lensHead: string
  systemPrompt: string
  userPrompt: string
  maxTokens: number
  brandContext: string
  articleContent: string
  /**
   * The run's own verified sources, carried so `writer-groundedness.ts` can put each candidate's
   * draft through the SAME publish gate production uses, against the SAME evidence the writer was
   * given. Without this the only groundedness signal is a quality judge that never sees the sources.
   */
  sources: unknown
}

/** `fetchSelectedAngleContext` from pipeline.ts — module-private there, mirrored here. */
async function angleContextFor(client: SupabaseClient, runId: string, idx: number | null): Promise<string> {
  if (idx === null || idx === undefined) return ''
  const { data } = await client
    .from('artifacts').select('content')
    .eq('run_id', runId).eq('artifact_type', 'angles')
    .order('created_at', { ascending: false }).limit(1).single()
  if (!data) return ''
  const angles = (data as { content: Record<string, unknown> }).content
  const menu = angles.angle_menu as unknown[] | undefined
  const a = (menu?.[idx] ?? (angles as Record<string, unknown>)[String(idx)]) as Record<string, unknown> | undefined
  if (!a) return ''
  const list = (v: unknown) => (Array.isArray(v) ? v.join(', ') : '')
  const semi = (v: unknown) => (Array.isArray(v) ? v.join('; ') : '')
  return `
## SELECTED ANGLE
- **Angle Type**: ${a.angle_type || 'N/A'}
- **Title**: ${a.angle_title || 'N/A'}
- **Thesis**: ${a.one_sentence_thesis || 'N/A'}
- **Key Focus**: ${list(a.key_focus)}
- **Suggested Hook**: ${a.suggested_hook || 'N/A'}
- **Key Quote**: ${a.key_quote || 'N/A'}
- **Emotional Arc**: ${a.emotional_arc || 'N/A'}
- **Supporting Evidence**: ${semi(a.explicit_support)}
`
}

function protectedTopicContext(metadata: unknown, article: RunRow['news']) {
  const record = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : {}
  const raw = record.generation_context
  const generationContext = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const protectedTopic = typeof generationContext.protectedTopic === 'string'
    ? generationContext.protectedTopic.trim()
    : article?.search_keyword?.trim() || article?.title?.trim() || ''
  const posture = generationContext.researchPosture === 'evergreen' ? 'evergreen' : 'current_news'
  return { protectedTopic, posture, prompt: buildProtectedTopicPrompt({ protectedTopic, posture }) } as const
}

async function buildPrompt(client: SupabaseClient, run: RunRow): Promise<WriterItemMeta | null> {
  const intent = readFormatIntent(run.metadata)
  if (!intent || intent.modality !== 'text') return null
  const lensVersion = run.lens_versions
  if (!lensVersion) return null
  const news = run.news
  const articleContent = news?.deep_research_article || news?.summary || ''
  if (!articleContent) return null

  const writerConstraints = resolveWriterConstraints(lensVersion as never)
  const lensMarkdown = assembleLensText(lensVersion as never, NO_LENS_SENTINEL)
  const brandContext = run.brand_context_cache || ''
  const provenanceSources = normalizeSources(news?.sources)
  const verifiedSet = buildVerifiedSet(provenanceSources as Source[], MAX_MULTI_SOURCE_BODY_LENGTH)
  const verifiedEvidence = verifiedSet.count === 0
    ? ''
    : `
## VERIFIED SOURCE EXCERPTS
These are the ONLY verified sources for this piece, and the publish gate will check every factual
claim you write against exactly this text. A figure, quotation or attribution that is not here
cannot be published — do not supply one from memory, and do not lengthen the piece by inventing
detail. If the evidence does not support the requested length, write the shorter true piece.

${wrapUserContent('web_source', verifiedSet.text, MAX_MULTI_SOURCE_BODY_LENGTH)}

---
`
  const { prompt: protectedTopicPrompt } = protectedTopicContext(run.metadata, news)
  const lengthLine = buildLengthLine({
    operatorWords: operatorWordTarget(intent),
    targetArticleWords: writerConstraints.targetArticleWords,
    articleLength: writerConstraints.articleLength,
  })
  const angleContext = await angleContextFor(client, run.id, run.selected_angle_index)
  const { data: sbArtifact } = await client
    .from('artifacts').select('content')
    .eq('run_id', run.id).eq('artifact_type', 'storyboard')
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  const storyboard = (sbArtifact as { content?: unknown } | null)?.content ?? null
  const storyboardBlock = storyboard ? `
## NARRATIVE OUTLINE (optional guidance — the REQUESTED FORMAT below always wins)
${JSON.stringify(storyboard, null, 2)}
` : ''
  const isArticle = isArticleTextRequest({ intent, formatSpecName: run.format_specs?.spec_name ?? null } as never)

  const userPrompt = buildWriterPromptSpine({
    protectedTopicPrompt,
    articleTitle: news?.title || 'Untitled Article',
    articleContent,
    verifiedEvidence,
    angleContext,
    storyboardBlock,
    lensMarkdown,
    writerConstraints,
    brandContext,
    lengthLine,
    framedRedLines: redLinesPromptBlock(brandContext, isArticle ? 'may_run_long' : 'hard_limit'),
    formatSection: `## REQUESTED FORMAT\n${intent.description}`,
    extraDirectives: operatorDirectionBlock(intent),
    closingInstruction: `Write the piece in EXACTLY the requested format, in the creator's voice, grounded in the source article${verifiedSet.count > 0 ? ' and — for every figure, quotation and attribution — in the VERIFIED SOURCE EXCERPTS above' : ''}. Use the selected angle and narrative outline as guidance where they help the requested format. Return the JSON shape defined in your system prompt.

${NO_MODEL_SOURCES_BLOCK_RULE}`,
  })

  return {
    workspaceId: run.client_workspace_id,
    workspaceName: null,
    formatDescription: intent.description,
    lengthLine,
    band: writerConstraints.articleLength ?? null,
    targetWords: operatorWordTarget(intent) ?? writerConstraints.targetArticleWords ?? null,
    lensHead: lensMarkdown.slice(0, 1_500),
    systemPrompt: `${GENERATE_FREEFORM_TEXT}\n\n${NO_MODEL_SOURCES_BLOCK_RULE}`,
    userPrompt,
    maxTokens: getFreeformTextMaxTokens(intent.words),
    brandContext,
    articleContent,
    sources: provenanceSources,
  }
}

/** The gate: the rebuilt prompt must carry the run's own stored inputs verbatim. */
export function selftest(meta: WriterItemMeta): void {
  if (meta.brandContext && !meta.userPrompt.includes(meta.brandContext)) {
    throw new Error('rebuilt prompt does not contain brand_context_cache verbatim')
  }
  if (!meta.userPrompt.includes(meta.articleContent)) {
    throw new Error('rebuilt prompt does not contain the source article verbatim')
  }
}

export const writerArticleJob: BakeoffJob = {
  name: 'writer-article',
  tier: 'general',
  supportsReasoning: true,
  baseline: 'anthropic/claude-sonnet-4.5',
  description: 'The free-form text writer on real runs: real lens, guideline, sources, storyboard and format request.',

  async loadItems(ctx: JobContext, limit: number): Promise<BakeoffItem[]> {
    const { data, error } = await ctx.sb
      .from('runs')
      .select(RUN_SELECT)
      .not('brand_context_cache', 'is', null)
      .gte('created_at', new Date(Date.now() - 45 * 86_400_000).toISOString())
      .order('created_at', { ascending: false })
      .limit(limit * 20)
    if (error) throw new Error(error.message)
    const rows = (data as unknown as RunRow[]).filter((r) => {
      const intent = readFormatIntent(r.metadata)
      return intent?.modality === 'text'
        && (r.brand_context_cache ?? '').length > 0
        && !!(r.news?.deep_research_article || r.news?.summary)
        && !!r.lens_versions
    })
    const chosen = spread(rows, (r) => r.client_workspace_id, 3, limit)
    const items: BakeoffItem[] = []
    for (const run of chosen) {
      const meta = await buildPrompt(ctx.sb, run)
      if (!meta) continue
      selftest(meta)
      const { data: ws } = await ctx.sb.from('client_workspaces').select('name').eq('id', run.client_workspace_id).single()
      meta.workspaceName = (ws as { name?: string } | null)?.name ?? null
      items.push({ id: run.id, meta })
    }
    return items
  },

  async run(item: BakeoffItem, model: string, ctx: JobContext): Promise<CallRecord> {
    const meta = item.meta as WriterItemMeta
    const result = await directCall({
      model,
      system: meta.systemPrompt,
      user: meta.userPrompt,
      temperature: 0.7,
      maxTokens: meta.maxTokens,
      timeoutMs: 240_000,
      responseFormat: { type: 'json_object' },
      reasoning: ctx.reasoning,
    })
    const variant = ctx.reasoning ? `${model}@reasoning=${ctx.reasoning.effort}` : model
    const parsed = result.ok ? parseAIResponse<unknown>(result.content) : null
    const body = parsed ? resolveArticleBody(parsed)?.body ?? null : null
    const words = body ? wordCount(body) : null
    const band = meta.band
    const inBand = words === null || !band
      ? null
      : (band.min == null || words >= band.min) && (band.max == null || words <= band.max)
    return recordFromDirect('writer-article', item, model, variant, result, {
      jsonValid: parsed !== null,
      bodyResolved: body !== null,
      finishStop: result.finishReason === 'stop',
      words,
      bandMin: band?.min ?? null,
      bandMax: band?.max ?? null,
      inBand,
      targetWords: meta.targetWords,
    })
  },

  pairwiseRubric: [
    'You are an experienced editor comparing two drafts written for the SAME brief.',
    'Judge, in this order: (1) does it deliver the requested format and length; (2) is every figure,',
    'quotation and attribution grounded in the source material given (invented specifics are',
    'disqualifying); (3) does it read in the creator\'s voice as described in the lens; (4) is the',
    'prose clean, specific and publishable, free of filler, hype and AI-sounding patterns.',
    'Prefer the draft a client would publish with fewer edits. Length beyond the brief is not a merit.',
  ].join(' '),

  briefFor(item: BakeoffItem): string {
    const meta = item.meta as WriterItemMeta
    return [
      `Workspace: ${meta.workspaceName ?? meta.workspaceId}`,
      `Requested format: ${meta.formatDescription}`,
      meta.lengthLine ? meta.lengthLine : 'No length stated.',
      `Creator lens (opening):\n${meta.lensHead}`,
      `Source article (opening):\n${meta.articleContent.slice(0, 2_500)}`,
    ].join('\n\n')
  },
}

/** How a record's output is rendered for the judge: the resolved body, not the JSON envelope. */
export function renderWriterArticle(record: CallRecord): string {
  const parsed = record.output ? parseAIResponse<unknown>(record.output) : null
  const body = parsed ? resolveArticleBody(parsed)?.body : null
  return body ?? record.output ?? '(no output)'
}
