import type { SupabaseClient } from '@supabase/supabase-js'

import {
  CONTENT_PIPELINE_OPERATIONS,
  createDefaultContentPipelineOperations,
  prepareRun,
  PrepareRunReadError,
  type ArtifactOperationOutput,
  type GenerateAnglesOperationOutput,
  type GenerateContentOperationOutput,
  type PrepareRunInput,
  type RunComplianceOperationOutput,
  type SelectAngleOperationOutput,
  type BuildStoryboardOperationOutput,
} from '@/lib/automation/orchestrator'
import {
  findWorkspaceMasterLensId,
  loadRunLensText,
  resolveApprovedLensVersion,
} from '@/lib/lens/approved-lens'
import { resolveWriterConstraints } from '@/lib/clients/lens-writer-constraints'
import type { ResearchPosture } from '@/lib/lens/writer-constraints'
import { researchTopicToArticle } from '@/lib/ai/research-topic'
import { markTurnUrl } from '@/lib/agent/agent-tools'
import {
  loadAgentTurnState,
  saveAgentTurnState,
} from '@/lib/agent/durable/turn-state-store'
import { scoreContent } from '@/lib/agent/confidence-scorer'
import {
  graphicQueuedHonestyFields,
  isGraphicImageStillOutstanding,
} from '@/lib/agent/graphic-queued-honesty'
import {
  categoryForModality,
  clampIntentInt,
  CUSTOM_TEXT_SPEC,
  INTENT_BOUNDS,
  isContentModality,
  isTextKind,
  presetSpecNameForMediaModality,
  type FormatIntent,
} from '@/lib/content/format-intent'
import { resolveWorkspaceReferences } from '@/lib/workspace/workspace-references'
import type {
  AgentEffectHandler,
  AgentEffectHandlerContext,
  AgentEffectHandlerOutcome,
} from '../executor'
import { AgentEffectExecutorError, clientForAgentEffectHandler } from '../executor'

export { CONTENT_PIPELINE_OPERATIONS }

type PipelineCheckpoint =
  | { runId: string }
  | GenerateAnglesOperationOutput
  | SelectAngleOperationOutput
  | { runId: string; storyboardId: string; storyboardData?: Record<string, unknown> }
  | {
      runId: string
      contentOutputId: string
      format?: string
      isCarousel?: boolean
      isAudio?: boolean
      contentData?: Record<string, unknown>
    }
  | {
      runId: string
      contentOutputId: string
      compliancePieceId: string | null
      gatedForApproval?: boolean
    }
  | ArtifactOperationOutput
  | { sourceIds: string[] }

export interface ContentEffectCapabilities {
  prepare: (
    input: PrepareRunInput & { client: SupabaseClient; context: AgentEffectHandlerContext },
  ) => Promise<{ runId: string }>
  generateAngles: (
    input: { runId: string; client: SupabaseClient; context: AgentEffectHandlerContext },
  ) => Promise<GenerateAnglesOperationOutput>
  selectAngle: (
    input: { runId: string; client: SupabaseClient; context: AgentEffectHandlerContext },
  ) => Promise<SelectAngleOperationOutput>
  buildStoryboard: (
    input: { runId: string; client: SupabaseClient; context: AgentEffectHandlerContext },
  ) => Promise<{ runId: string; storyboardId: string; storyboardData?: Record<string, unknown> }>
  generateContent: (
    input: { runId: string; client: SupabaseClient; context: AgentEffectHandlerContext },
  ) => Promise<{
    runId: string
    contentOutputId: string
    format?: string
    isCarousel?: boolean
    isAudio?: boolean
    contentData?: Record<string, unknown>
  }>
  runCompliance: (
    input: {
      runId: string
      publisherId: string
      client: SupabaseClient
      contentOutputId: string
      context: AgentEffectHandlerContext
    },
  ) => Promise<{
    runId: string
    contentOutputId: string
    compliancePieceId: string | null
    gatedForApproval?: boolean
  }>
  renderCarousel: (
    input: {
      runId: string
      publisherId: string
      client: SupabaseClient
      contentOutputId: string
      isCarousel?: boolean
      context: AgentEffectHandlerContext
    },
  ) => Promise<ArtifactOperationOutput>
  synthesizeAudio: (
    input: {
      runId: string
      publisherId: string
      client: SupabaseClient
      contentOutputId: string
      isAudio?: boolean
      context: AgentEffectHandlerContext
    },
  ) => Promise<ArtifactOperationOutput>
  finalize: (
    input: {
      runId: string
      contentOutputId: string
      client: SupabaseClient
      context: AgentEffectHandlerContext
    },
  ) => Promise<{ checkpoint: { runId: string; contentOutputId: string }; result: unknown }>
  research: (
    input: {
      topic: string
      sourceUrls: string[]
      explicitPosture?: ResearchPosture
      client: SupabaseClient
      context: AgentEffectHandlerContext
    },
  ) => Promise<{ articleId: string; sourceIds: string[]; researchPosture: ResearchPosture }>
  persistArticle: (
    input: {
      articleId: string
      sourceIds: string[]
      researchPosture: ResearchPosture
      client: SupabaseClient
      context: AgentEffectHandlerContext
    },
  ) => Promise<{ checkpoint: { articleId: string; researchPosture: ResearchPosture }; result: unknown }>
  review: (
    input: {
      contentOutputId: string
      action: 'approve' | 'reject'
      reason?: string
      client: SupabaseClient
      context: AgentEffectHandlerContext
    },
  ) => Promise<{ checkpoint: { contentOutputId: string; newStatus: string }; result: unknown }>
}

const PAID_PIPELINE_OPERATIONS = new Set<string>([
  'generate-angles',
  'select-angle',
  'build-storyboard',
  'generate-content',
])

function serviceClientFromContext(context: AgentEffectHandlerContext): SupabaseClient {
  try {
    return clientForAgentEffectHandler(context)
  } catch {
    return {} as SupabaseClient
  }
}

function stringArg(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  return typeof value === 'string' ? value.trim() : ''
}

export async function resolveResearchPosture(
  client: SupabaseClient,
  workspaceId: string,
  explicitPosture?: ResearchPosture,
): Promise<ResearchPosture> {
  if (explicitPosture === 'evergreen' || explicitPosture === 'current_news') return explicitPosture

  try {
    const masterLens = await findWorkspaceMasterLensId(client, workspaceId)
    if (!masterLens.ok) {
      throw new AgentEffectExecutorError(
        'DATABASE_UNAVAILABLE',
        503,
        undefined,
        'Workspace research posture could not be read; retry.',
      )
    }
    if (!masterLens.lensId) return 'current_news'
    const approved = await resolveApprovedLensVersion(client, masterLens.lensId)
    if (approved.outcome === 'error') {
      throw new AgentEffectExecutorError(
        'DATABASE_UNAVAILABLE',
        503,
        undefined,
        'Approved research posture could not be read; retry.',
      )
    }
    if (!approved.version) return 'current_news'
    return resolveWriterConstraints(approved.version).researchPosture ?? 'current_news'
  } catch (error) {
    if (error instanceof AgentEffectExecutorError) throw error
    throw new AgentEffectExecutorError(
      'DATABASE_UNAVAILABLE',
      503,
      undefined,
      'Workspace research posture could not be read; retry.',
    )
  }
}

/** Resolve the same lens identity for generation that research uses for workspace defaults. */
export async function resolveGenerationLensId(
  client: SupabaseClient,
  workspaceId: string,
): Promise<string> {
  const masterLens = await findWorkspaceMasterLensId(client, workspaceId)
  if (!masterLens.ok) {
    throw new PrepareRunReadError('Workspace Master Lens could not be read; retry the run')
  }
  return masterLens.lensId ?? ''
}

/**
 * The R22 citation-only projection, applied to a `news.sources` row on the way back to the model:
 * url/title/outlet/date only. The stored row also carries the fetched page excerpt and its hash, which
 * exist for the publish-time claim check and must never re-enter model context (ENG-176 KTD24).
 */
function citationOnlySource(source: unknown): Record<string, unknown> {
  const row = source && typeof source === 'object' ? source as Record<string, unknown> : {}
  const url = typeof row.url === 'string' ? row.url : ''
  return {
    url,
    ...(typeof row.title === 'string' ? { title: row.title } : {}),
    ...(typeof row.source_name === 'string' ? { source_name: row.source_name } : {}),
    ...(typeof row.published_date === 'string' ? { published_date: row.published_date } : {}),
  }
}

function requirePrior(
  prior: Record<string, unknown>,
  key: string,
): string {
  const value = prior[key]
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Prior checkpoint is missing ${key}.`)
  }
  return value
}

async function runCheckpointed(
  context: AgentEffectHandlerContext,
  input: {
    submitted?: boolean
    run: () => Promise<PipelineCheckpoint>
  },
): Promise<AgentEffectHandlerOutcome> {
  try {
    if (input.submitted) await context.effects.beginSubmission()
    const checkpoint = await input.run()
    await context.effects.markSucceeded(checkpoint)
    return { state: 'succeeded', result: checkpoint }
  } catch (error) {
    await context.effects.markFailed(error)
    throw error
  }
}

function normalizeModality(args: Record<string, unknown>): string {
  const raw = stringArg(args, 'modality') || stringArg(args, 'format')
  return raw.toLowerCase() === 'infographic' ? 'image' : raw.toLowerCase()
}

async function prepareInputFromArgs(
  context: AgentEffectHandlerContext,
  client: SupabaseClient,
): Promise<PrepareRunInput & { client: SupabaseClient; context: AgentEffectHandlerContext }> {
  const args = context.command.args
  let lensId = stringArg(args, 'lens_id')
  let formatSpecId = stringArg(args, 'format_spec_id')
  let formatIntent: FormatIntent | undefined

  const canQuery = typeof (client as { from?: unknown }).from === 'function'
  if (!lensId && canQuery) {
    lensId = await resolveGenerationLensId(client, context.workspaceId)
  }

  const modality = normalizeModality(args)
  if (!isContentModality(modality)) throw new Error('Invalid content modality.')
  const description = stringArg(args, 'format_description').slice(
    0,
    INTENT_BOUNDS.descriptionMaxChars,
  )
  const targetWords = clampIntentInt(args.target_words, INTENT_BOUNDS.maxWords)
  const targetSlides = clampIntentInt(args.target_slides, INTENT_BOUNDS.maxSlides)
  const targetSeconds = clampIntentInt(args.target_seconds, INTENT_BOUNDS.maxSeconds)
  const textKind = modality === 'text' && isTextKind(args.text_kind)
    ? args.text_kind
    : undefined

  if (!formatSpecId && modality === 'text' && canQuery) {
    const { data } = await client
      .from('format_specs')
      .select('id')
      .eq('format', CUSTOM_TEXT_SPEC.format)
      .eq('spec_name', CUSTOM_TEXT_SPEC.specName)
      .maybeSingle()
    formatSpecId = data?.id ?? ''
  } else if (!formatSpecId && canQuery) {
    const preset = presetSpecNameForMediaModality(
      modality as 'carousel' | 'audio' | 'image' | 'video',
      {
      slides: targetSlides,
      seconds: targetSeconds,
      },
    )
    const { data } = await client
      .from('format_specs')
      .select('id')
      .eq('is_active', true)
      .eq('spec_name', preset)
      .maybeSingle()
    formatSpecId = data?.id ?? ''
    if (!formatSpecId) {
      const { data: fallback } = await client
        .from('format_specs')
        .select('id')
        .eq('is_active', true)
        .eq('format', categoryForModality(modality))
        .order('spec_name')
        .limit(1)
        .maybeSingle()
      formatSpecId = fallback?.id ?? ''
    }
  }

  if (description) {
    formatIntent = {
      modality,
      description,
      ...(textKind ? { textKind } : {}),
      ...(targetWords ? { words: targetWords } : {}),
      ...(targetSlides ? { slides: targetSlides } : {}),
      ...(targetSeconds ? { seconds: targetSeconds } : {}),
    }
  }

  let adHocReferences: string[] | undefined
  if (Array.isArray(args.reference_images) && args.reference_images.length > 0) {
    const checked = resolveWorkspaceReferences(
      args.reference_images.filter((value): value is string => typeof value === 'string').slice(0, 6),
      context.workspaceId,
    )
    if (!checked.ok) throw new Error('Reference image is not owned by this workspace.')
    adHocReferences = checked.refs.map((reference) => `${reference.bucket}/${reference.path}`)
  }

  return {
    publisherId: context.actorUserId,
    lensId,
    formatSpecId,
    formatIntent,
    articleNewsId: stringArg(args, 'article_id'),
    clientWorkspaceId: context.workspaceId,
    conversationId: context.task.conversationId ?? undefined,
    adHocReferences,
    client,
    context,
  }
}

export function createContentEffectHandlers(
  capabilities: ContentEffectCapabilities,
): Partial<Record<'generate_full_pipeline' | 'research_topic' | 'review_content', AgentEffectHandler>> {
  return {
    async generate_full_pipeline(context) {
      const client = serviceClientFromContext(context)
      switch (context.operationKey) {
      case 'prepare':
        return await runCheckpointed(context, {
          run: async () => {
            try {
              return await capabilities.prepare(await prepareInputFromArgs(context, client))
            } catch (error) {
              if (error instanceof PrepareRunReadError) {
                throw new AgentEffectExecutorError(
                  'DATABASE_UNAVAILABLE',
                  503,
                  undefined,
                  error.message,
                )
              }
              throw error
            }
          },
        })
      case 'generate-angles': {
        const prepare = await context.effects.getPriorCheckpoint('prepare')
        return await runCheckpointed(context, {
          submitted: true,
          run: async () => await capabilities.generateAngles({
            runId: requirePrior(prepare, 'runId'),
            client,
            context,
          }),
        })
      }
      case 'select-angle': {
        const prepare = await context.effects.getPriorCheckpoint('prepare')
        return await runCheckpointed(context, {
          submitted: true,
          run: async () => await capabilities.selectAngle({
            runId: requirePrior(prepare, 'runId'),
            client,
            context,
          }),
        })
      }
      case 'build-storyboard': {
        const prepare = await context.effects.getPriorCheckpoint('prepare')
        return await runCheckpointed(context, {
          submitted: true,
          run: async () => await capabilities.buildStoryboard({
            runId: requirePrior(prepare, 'runId'),
            client,
            context,
          }),
        })
      }
      case 'generate-content': {
        const prepare = await context.effects.getPriorCheckpoint('prepare')
        return await runCheckpointed(context, {
          submitted: true,
          run: async () => await capabilities.generateContent({
            runId: requirePrior(prepare, 'runId'),
            client,
            context,
          }),
        })
      }
      case 'run-compliance': {
        const generated = await context.effects.getPriorCheckpoint('generate-content')
        return await runCheckpointed(context, {
          run: async () => await capabilities.runCompliance({
            runId: requirePrior(generated, 'runId'),
            publisherId: context.actorUserId,
            client,
            contentOutputId: requirePrior(generated, 'contentOutputId'),
            context,
          }),
        })
      }
      case 'render-carousel': {
        const generated = await context.effects.getPriorCheckpoint('generate-content')
        return await runCheckpointed(context, {
          run: async () => await capabilities.renderCarousel({
            runId: requirePrior(generated, 'runId'),
            publisherId: context.actorUserId,
            client,
            contentOutputId: requirePrior(generated, 'contentOutputId'),
            context,
          }),
        })
      }
      case 'synthesize-audio': {
        const generated = await context.effects.getPriorCheckpoint('generate-content')
        return await runCheckpointed(context, {
          run: async () => await capabilities.synthesizeAudio({
            runId: requirePrior(generated, 'runId'),
            publisherId: context.actorUserId,
            client,
            contentOutputId: requirePrior(generated, 'contentOutputId'),
            context,
          }),
        })
      }
      case 'finalize': {
        const generated = await context.effects.getPriorCheckpoint('generate-content')
        const final = await capabilities.finalize({
          runId: requirePrior(generated, 'runId'),
          contentOutputId: requirePrior(generated, 'contentOutputId'),
          client,
          context,
        })
        await context.effects.markSucceeded(final.checkpoint)
        await context.effects.finalize(final.result)
        return { state: 'succeeded', result: final.result }
      }
      default:
        throw new Error(`Unsupported content pipeline operation: ${context.operationKey}`)
      }
    },

    async research_topic(context) {
      const client = serviceClientFromContext(context)
      const topic = stringArg(context.command.args, 'topic')
      if (context.operationKey === 'research') {
        const sourceUrls = Array.isArray(context.command.args.source_urls)
          ? context.command.args.source_urls.map(String)
          : []
        const postureArg = stringArg(context.command.args, 'research_posture')
        const explicitPosture = postureArg === 'evergreen' || postureArg === 'current_news'
          ? postureArg
          : undefined
        return await runCheckpointed(context, {
          run: async () => await capabilities.research({
            topic,
            sourceUrls,
            explicitPosture,
            client,
            context,
          }),
        })
      }
      if (context.operationKey === 'persist_article') {
        const research = await context.effects.getPriorCheckpoint('research')
        const persisted = await capabilities.persistArticle({
          articleId: requirePrior(research, 'articleId'),
          sourceIds: Array.isArray(research.sourceIds) ? research.sourceIds.map(String) : [],
          researchPosture: research.researchPosture === 'evergreen' ? 'evergreen' : 'current_news',
          client,
          context,
        })
        await context.effects.markSucceeded(persisted.checkpoint)
        await context.effects.finalize(persisted.result)
        return { state: 'succeeded', result: persisted.result }
      }
      throw new Error(`Unsupported research operation: ${context.operationKey}`)
    },

    async review_content(context) {
      const client = serviceClientFromContext(context)
      const action = stringArg(context.command.args, 'action')
      const reviewed = await capabilities.review({
        contentOutputId: stringArg(context.command.args, 'content_output_id'),
        action: action === 'reject' ? 'reject' : 'approve',
        reason: stringArg(context.command.args, 'reason') || undefined,
        client,
        context,
      })
      await context.effects.markSucceeded(reviewed.checkpoint)
      await context.effects.finalize(reviewed.result)
      return { state: 'succeeded', result: reviewed.result }
    },
  }
}

export function createDefaultContentEffectCapabilities(): ContentEffectCapabilities {
  const operations = createDefaultContentPipelineOperations()
  return {
    async prepare(input) {
      const result = await prepareRun(input, input.client)
      if (result.skipped) throw new Error(result.reason)
      return { runId: result.runId }
    },
    async generateAngles(input) {
      return await operations.generateAngles(input)
    },
    async selectAngle(input) {
      // U3 / R25: the chat path used to hand `selectBestAngle` an EMPTY lens, so every angle the
      // agent picked was chosen with no brand voice at all — while the automation path, running
      // the same operation through `runContentPipelineOperations`, passed the real one. Same
      // decision, two different amounts of the client in it.
      //
      // Resolved from the run rather than threaded down from `prepare`: this is a durable effect,
      // so a value carried between steps rides the checkpoint ledger, and the lens document runs
      // to ~19k characters. One read at the point of use costs less and cannot go stale.
      return await operations.selectAngle({
        ...input,
        lensMarkdown: await loadRunLensText(input.client, input.runId),
      })
    },
    async buildStoryboard(input) {
      // Deliberately still empty: `buildStoryboard` re-reads the run's lens version itself and
      // never touches this argument (see `createDefaultContentPipelineOperations`). Passing the
      // resolved text here would be dead data that reads like a second source of the same thing.
      return await operations.buildStoryboard({
        ...input,
        lensMarkdown: '',
      })
    },
    async generateContent(input) {
      return await operations.generateContent(input)
    },
    async runCompliance(input) {
      return await operations.runCompliance(input)
    },
    async renderCarousel(input) {
      return await operations.renderCarousel({
        ...input,
        isCarousel: input.isCarousel ?? normalizeModality(input.context.command.args) === 'carousel',
      })
    },
    async synthesizeAudio(input) {
      return await operations.synthesizeAudio({
        ...input,
        isAudio: input.isAudio ?? normalizeModality(input.context.command.args) === 'audio',
      })
    },
    async finalize(input) {
      // Include runs.status — the generate-content checkpoint strips `isGraphicQueued`, so
      // ENG-217 honesty markers must be re-derived from the live run row (awaiting_image / rendering).
      const { data: output } = await input.client
        .from('content_outputs')
        .select('content, review_status, confidence_score, runs(status, news(title), format_specs(spec_name))')
        .eq('id', input.contentOutputId)
        .eq('is_current', true)
        .single()
      const outputRecord = output as Record<string, unknown> | null
      const content = (
        outputRecord?.content && typeof outputRecord.content === 'object'
          ? outputRecord.content
          : {}
      ) as Record<string, unknown>
      const run = Array.isArray(outputRecord?.runs)
        ? outputRecord?.runs[0]
        : outputRecord?.runs
      const runRecord = run && typeof run === 'object' ? run as Record<string, unknown> : {}
      const formatSpec = Array.isArray(runRecord.format_specs)
        ? runRecord.format_specs[0]
        : runRecord.format_specs
      const formatName = (
        formatSpec && typeof formatSpec === 'object'
          ? (formatSpec as Record<string, unknown>).spec_name
          : undefined
      )
      const scoring = scoreContent({
        content,
        formatSpecName: typeof formatName === 'string' ? formatName : undefined,
      })
      // ENG-267 — ALWAYS `pending_review`, and the workspace's `agent_config` is no longer read
      // here at all. It used to select an auto-approve threshold that could return `'approved'`,
      // which is the value `blockedByApprovalGate` clears on across all six publish surfaces.
      // `confidence_score` stays as a DISPLAY signal only — see the scorer's note.
      await input.client
        .from('content_outputs')
        .update({
          review_status: 'pending_review',
          confidence_score: scoring.score,
        })
        .eq('id', input.contentOutputId)
      const news = Array.isArray(runRecord.news) ? runRecord.news[0] : runRecord.news
      const title = news && typeof news === 'object'
        ? (news as Record<string, unknown>).title
        : undefined
      const runStatus = typeof runRecord.status === 'string' ? runRecord.status : null
      return {
        checkpoint: {
          runId: input.runId,
          contentOutputId: input.contentOutputId,
        },
        result: {
          success: true,
          data: {
            runId: input.runId,
            format: typeof formatName === 'string' ? formatName : 'Content',
            // ENG-267 — a constant now, not a decision (see the sibling site in agent-tools.ts).
            reviewStatus: 'pending_review' as const,
            confidenceScore: scoring.score,
            article: typeof title === 'string' ? title : 'Article',
            gatedForApproval: false,
            // Live chat is external_effect → this finalize, NOT executeGenerateFullPipeline.
            // Without these markers the model reports a queued graphic as created (ENG-217).
            ...(isGraphicImageStillOutstanding(runStatus) ? graphicQueuedHonestyFields() : {}),
          },
        },
      }
    },
    async research(input) {
      const researchPosture = await resolveResearchPosture(
        input.client,
        input.context.workspaceId,
        input.explicitPosture,
      )
      const turnState = await loadAgentTurnState(
        input.client,
        input.context.task.id,
        input.context.workspaceId,
      )
      const result = await researchTopicToArticle({
        topic: input.topic,
        userId: input.context.actorUserId,
        serviceClient: input.client,
        sourceUrls: input.sourceUrls,
        posture: researchPosture,
      })
      if (!result.ok) {
        for (const url of input.sourceUrls) {
          markTurnUrl(turnState.urls, url, 'refused', result.error)
        }
        if (
          result.reason === 'no_survivors'
          && turnState.research.outcome !== 'factual'
        ) {
          turnState.research.outcome = 'unverified'
        }
        await saveAgentTurnState(
          input.client,
          input.context.task.id,
          input.context.workspaceId,
          turnState,
        )
        throw new Error(result.error)
      }
      turnState.research.outcome = result.article.sources.length > 0 ? 'factual' : 'unverified'
      for (const url of result.article.pinned_urls) {
        markTurnUrl(turnState.urls, url, 'read')
      }
      await saveAgentTurnState(
        input.client,
        input.context.task.id,
        input.context.workspaceId,
        turnState,
      )
      return {
        articleId: result.article.news_id,
        sourceIds: result.article.sources.map((source) => source.url),
        researchPosture,
      }
    },
    async persistArticle(input) {
      // `news_id` (uuid) is the article identity every consumer resolves on — `prepareRun` takes
      // `articleNewsId`, and `news.id` is an unrelated bigint. Filtering on `id` matched nothing, so
      // this operation never once settled (ENG-193).
      const { data: article, error } = await input.client
        .from('news')
        .select('news_id, title, summary, sources')
        .eq('news_id', input.articleId)
        .eq('publisher_id', input.context.actorUserId)
        .single()
      if (error || !article) throw new Error('Persisted research article could not be loaded.')
      const sources = Array.isArray(article.sources) ? article.sources : []
      return {
        checkpoint: { articleId: article.news_id, researchPosture: input.researchPosture },
        result: {
          success: true,
          data: {
            article_id: article.news_id,
            title: article.title,
            summary: article.summary,
            source_count: sources.length,
            // CITATION-ONLY, matching the inline path's return (ENG-176 KTD24). `news.sources` carries
            // the fetched page excerpt and its hash; that text must not ride back into the model's next
            // turn, so it is projected out here rather than left to the safe-output renderer.
            sources: sources.map((source) => citationOnlySource(source)),
          },
        },
      }
    },
    async review(input) {
      const nextStatus = input.action === 'approve' ? 'approved' : 'rejected'
      await input.client
        .from('content_outputs')
        .update({
          review_status: nextStatus,
          reviewed_by: input.context.actorUserId,
          reviewed_at: new Date().toISOString(),
          ...(input.action === 'reject' && input.reason
            ? { rejection_reason: input.reason }
            : {}),
        })
        .eq('id', input.contentOutputId)
      return {
        checkpoint: {
          contentOutputId: input.contentOutputId,
          newStatus: nextStatus,
        },
        result: {
          success: true,
          data: {
            contentOutputId: input.contentOutputId,
            action: input.action,
            newStatus: nextStatus,
            reason: input.reason ?? null,
          },
        },
      }
    },
  }
}

export const CONTENT_EFFECT_HANDLERS = createContentEffectHandlers(
  createDefaultContentEffectCapabilities(),
)

export function isPaidContentPipelineOperation(operationKey: string): boolean {
  return PAID_PIPELINE_OPERATIONS.has(operationKey)
}
