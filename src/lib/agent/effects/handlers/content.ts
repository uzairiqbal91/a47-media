import { resolveGenerationLanguage } from '@/lib/i18n/resolve-generation-language'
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
import { isSourceClass } from '@/lib/content/sources'
import { MAX_CITED_SOURCES } from '@/lib/content/source-budget'
import {
  parseSourceQualityReport,
  recordSourceQualityDrops,
  sourceQualityFields,
  type SourceQualityReport,
} from '@/lib/agent/source-quality-fields'
import {
  WIDEN_TOKEN_DAYS,
  clampWindowDays,
  effectiveResearchPosture,
  resolveWindowDays,
  type WidenToken,
} from '@/lib/ai/recency-window'
import {
  parseRecencyWindowReport,
  recencyWindowFields,
  recordRecencyWidening,
  type RecencyWindowReport,
} from '@/lib/agent/recency-window-fields'
import {
  markTurnUrl,
  recordEffectiveWindow,
  researchDeadlineMs,
  turnRecencyDetection,
} from '@/lib/agent/agent-tools'
import {
  loadAgentTurnState,
  saveAgentTurnState,
} from '@/lib/agent/durable/turn-state-store'
import { appendTaskEvent } from '@/lib/agent/durable/task-event-store'
import {
  articleIdRescueFailureNote,
  articleIdRescueFields,
  resolveArticleIdWithRescue,
  type ArticleIdRescue,
} from '@/lib/agent/article-id-rescue'
// ENG-267 / ENG-365 — `determineReviewStatus` and `scoreContent` are deliberately NOT imported
// here. Both are deleted; neither may come back. This is the exact line a status-deciding helper
// gets imported back in on, and ENG-197 already reintroduced an auto-approve chain at this handler
// once. See the finalize handler.
import {
  graphicQueuedHonestyFields,
  isGraphicImageStillOutstanding,
} from '@/lib/agent/graphic-queued-honesty'
import {
  carouselQaHasHardBlocker,
  carouselRequiresQaEvidence,
  readCarouselQaFromCarouselCopy,
  summarizeCarouselQa,
  type CarouselQaSummary,
} from '@/lib/content/carousel-qa-snapshot'
import {
  categoryForModality,
  clampIntentInt,
  CUSTOM_TEXT_SPEC,
  extractSlideCountFromDescription,
  INTENT_BOUNDS,
  isCarouselFidelityMode,
  DEFAULT_CAROUSEL_RENDER_METHOD,
  isContentModality,
  isTextKind,
  presetSpecNameForMediaModality,
  type FormatIntent,
} from '@/lib/content/format-intent'
import { editSeedreamCarouselVariant } from '@/lib/content/edit-seedream-carousel-variant'
import type {
  SeedreamBoundingBoxSelection,
  SeedreamEditSelection,
} from '@/lib/content/carousel-seedream-edit'
import { resolveWorkspaceReferences } from '@/lib/workspace/workspace-references'
import { readCarouselStyleContractFromCopy } from '@/lib/content/carousel-style-contract'
import type {
  AgentEffectHandler,
  AgentEffectHandlerContext,
  AgentEffectHandlerOutcome,
} from '../executor'
import { AgentEffectExecutorError, clientForAgentEffectHandler } from '../executor'

export { CONTENT_PIPELINE_OPERATIONS }

type PipelineCheckpoint =
  // ENG-334 — `prepare` may carry the rescue that fired at operation 1 of 9. Optional so a run
  // recorded before this change replays; the checkpoint is where it has to live, because only
  // `finalize`'s return reaches the model and the two are eight operations apart.
  | { runId: string; articleIdRescue?: ArticleIdRescue }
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
    /** §15 (R15) — the compliance verdict, announced in chat by the wrapper below. */
    guideline?: GuidelineChatNotice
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
      /** ENG-335 R4 — the model's widen token, if it sent one. Widens the window; never narrows it. */
      widenSearch?: WidenToken
      client: SupabaseClient
      context: AgentEffectHandlerContext
    },
  ) => Promise<{
    articleId: string
    sourceIds: string[]
    researchPosture: ResearchPosture
    /** ENG-335 R12 — carried onto the checkpoint so `persistArticle` can rebuild the window report. */
    recency: RecencyWindowReport
    /** ENG-276 R11 — the gate's report, carried for the same reason and through the same layers. */
    sourceQuality: SourceQualityReport
    /** ENG-276 — the run's searched-slot target, so the rebuilt note can size "thin" correctly. */
    searchFillTarget: number
  }>
  persistArticle: (
    input: {
      articleId: string
      sourceIds: string[]
      researchPosture: ResearchPosture
      /**
       * ENG-335 R12/KTD7 — the window report, threaded from the `research` checkpoint.
       *
       * It has to come through the checkpoint rather than be re-derived here: `persistArticle` is a
       * separate durable operation that re-reads the `news` row, and on a replay the search has long
       * since finished. Re-deriving would either report a window nothing ran under or silently omit
       * the block on exactly the runs that were retried.
       */
      recency?: RecencyWindowReport
      /** ENG-276 R11 — the gate's report, threaded from the `research` checkpoint for the same reason. */
      sourceQuality?: SourceQualityReport
      /** ENG-276 — the run's searched-slot target, so a replayed note sizes "thin" correctly. */
      searchFillTarget?: number
      client: SupabaseClient
      context: AgentEffectHandlerContext
    },
  ) => Promise<{
    checkpoint: {
      articleId: string
      researchPosture: ResearchPosture
      recency?: RecencyWindowReport
      sourceQuality?: SourceQualityReport
      searchFillTarget?: number
    }
    result: unknown
  }>
  review: (
    input: {
      contentOutputId: string
      action: 'approve' | 'reject'
      reason?: string
      client: SupabaseClient
      context: AgentEffectHandlerContext
    },
  ) => Promise<{ checkpoint: { contentOutputId: string; newStatus: string }; result: unknown }>
  editCarouselImage: (
    input: {
      contentOutputId: string
      sourceVariantId: string
      slideNumber: number
      instruction: string
      selection: SeedreamEditSelection
      protectedAreas?: SeedreamBoundingBoxSelection[]
      client: SupabaseClient
      context: AgentEffectHandlerContext
    },
  ) => Promise<{
    checkpoint: {
      contentOutputId: string
      sourceVariantId: string
      variantId: string
      slideNumber: number
    }
    result: unknown
  }>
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

/**
 * Settle a `runs` row the pipeline just threw out of, and say why in the chat it came from.
 *
 * The direct tool path has done the first half since March (`agent-tools.ts`, "Mark run as failed
 * to prevent orphaned 'generating' rows"). The durable path — the only path chat has used since the
 * 2026-07-23 cutover — decomposes that same pipeline into checkpointed operations and inherited
 * none of it, so a refused generation left `runs.status` at `generating` until
 * `/api/cron/reap-stranded-tasks` swept it 15+ minutes later. The operator watched a spinner for
 * work that had already died — twice over, because the agent retried into the same refusal and the
 * second corpse looked identical to the first.
 *
 * The chat note is the half that was never anywhere. `historyToModelMessages` keeps only
 * `role in (user, agent) AND message_type = 'text'`, and tool results are not persisted at all, so
 * the reason reaches the model inside the failing turn and is GONE by the next one. Asked "what's
 * the technical issue?" one turn later, the agent had no record to read and invented a fluent,
 * plausible, entirely fictional one — "Angle selection failed: All angles were rejected during
 * quality review", a string that exists nowhere in this repo, naming a stage that had demonstrably
 * succeeded (the run had a selected angle, a storyboard, and 2,115 tokens of finished article).
 * A confident wrong diagnosis costs an operator more than a blunt "it failed" does, so the reason
 * is now written where the next turn will read it, in the shape the graphics queue already uses for
 * its own out-of-band notices.
 *
 * Best-effort throughout: this runs on a path that is ALREADY failing, and nothing it does may
 * replace the pipeline error its caller is about to rethrow.
 */
export async function settleFailedPipelineRun(
  context: AgentEffectHandlerContext,
  client: SupabaseClient,
  error: unknown,
): Promise<void> {
  const reason = error instanceof Error ? error.message : String(error)

  let runId: string | null = null
  try {
    const prepare = await context.effects.getPriorCheckpoint('prepare')
    const candidate = (prepare as { runId?: unknown } | null)?.runId
    if (typeof candidate === 'string' && candidate) runId = candidate
  } catch {
    // `prepare` itself failed, so there is no run to settle. The notice below still applies.
  }

  if (runId) {
    try {
      // CAS on `generating`, for the reaper's reason: never overwrite a terminal status that a
      // later successful write already put there.
      await client
        .from('runs')
        .update({ status: 'failed', skip_reason: reason.slice(0, 500) })
        .eq('id', runId)
        .eq('status', 'generating')
    } catch (updateError) {
      console.error('[content effect] failed run not settled:', updateError)
    }
  }

  const conversationId = context.task.conversationId
  if (!conversationId) return
  try {
    await client.from('agent_messages').insert({
      conversation_id: conversationId,
      workspace_id: context.workspaceId,
      task_id: context.task.id,
      role: 'agent',
      message_type: 'text',
      content: `Generation did not complete and nothing was saved. The pipeline reported: ${reason}`,
      metadata: { generation_failure: { run_id: runId, tool: 'generate_full_pipeline' } },
    })
  } catch (noticeError) {
    console.error('[content effect] failure notice not persisted:', noticeError)
  }
}

/**
 * §15 R15 / KTD15 — what the operator is told when a strict rule broke.
 *
 * Announced HERE rather than from inside the pipeline for the same reason `settleFailedPipelineRun`
 * is: `generateContentForRun` has a run id and a Supabase client and NO conversation. The trusted
 * task context lives on this side, and the workspace/task ids on the message row come from it —
 * never from anything the model supplied.
 *
 * BEST-EFFORT, ALWAYS. The piece is already persisted when this runs. A failed insert here is a
 * lost notice, and the plan is explicit that a lost notice never undoes a saved piece — so every
 * failure route is swallowed after logging. It also announces ONLY a violation: a `compliant`,
 * `not_applicable` or `judge_failed` verdict is a non-event and narrating it would train the
 * operator to ignore the one message that matters.
 *
 * ⚠ CHAT IS NOT THE ONLY SURFACE, deliberately (KTD15). An unattended automation run has no
 * conversation to announce into, so a blocked piece would be invisible until someone attempted a
 * publish. The content feed carries the same verdict (U10); this is the announcement, not the
 * record.
 */
export interface GuidelineChatNotice {
  verdict: string
  violations: Array<{ redLine: string; reason: string; category: string | null }>
  lengthViolations: Array<{ code: string; actual: number; max?: number; min?: number }>
  repair: { attempted: boolean; accepted: boolean; outcome: string } | null
}

export async function postGuidelineNotice(
  context: AgentEffectHandlerContext,
  client: SupabaseClient,
  guideline: GuidelineChatNotice | undefined,
): Promise<void> {
  if (!guideline || guideline.verdict !== 'violated') return
  const conversationId = context.task.conversationId
  if (!conversationId) return

  const quoted = guideline.violations.map((v) => {
    const list = v.category === 'things_we_never_do' ? 'things we never do' : 'red lines'
    return `- ${list}: \u201C${v.redLine}\u201D${v.reason ? ` \u2014 ${v.reason}` : ''}`
  })
  for (const v of guideline.lengthViolations) {
    quoted.push(
      v.code === 'article_words_over'
        ? `- article length: ${v.actual} words, over this publication\u2019s ${v.max}-word maximum`
        : `- article length: ${v.actual} words, under this publication\u2019s ${v.min}-word minimum`,
    )
  }

  // The repair is stated plainly in all three of its shapes, because "we tried and it did not
  // stick" and "we did not try" are different facts and the operator acts differently on each.
  const repairLine = !guideline.repair || !guideline.repair.attempted
    ? 'No correction was attempted.'
    : guideline.repair.accepted
      ? 'A correction was applied and the rule is still broken.'
      : guideline.repair.outcome === 'fidelity_refused'
        ? 'A correction was written but rejected because it would have changed a fact, so the original text was kept.'
        : `A correction was attempted and did not complete (${guideline.repair.outcome}), so the original text was kept.`

  try {
    await client.from('agent_messages').insert({
      conversation_id: conversationId,
      workspace_id: context.workspaceId,
      task_id: context.task.id,
      role: 'agent',
      message_type: 'text',
      content:
        `The piece was saved, but it breaks this publication\u2019s own standing rules and is held back `
        + `from publishing until someone on the A47 team clears it.\n\n${quoted.join('\n')}\n\n${repairLine}`,
      metadata: {
        guideline_violation: {
          verdict: guideline.verdict,
          rules: guideline.violations.map((v) => v.redLine),
          repair: guideline.repair,
        },
      },
    })
  } catch (noticeError) {
    console.error('[guideline-check] violation notice not persisted:', noticeError)
  }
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
    // ENG-276 R7/KTD7 — the durable twin of the citation projection in `research-topic.ts`. The
    // schemas mark this optional, so a producer that omits it fails SILENTLY: the durable path would
    // show the operator five unlabelled sources while the inline path labelled one of them a press
    // release, and nothing would go red. Both producers emit, or neither should declare.
    ...(isSourceClass(row.source_class) ? { source_class: row.source_class } : {}),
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
    /**
     * ENG-334 — the rescue this operation itself performed, for the one operation that runs BEFORE
     * there is a checkpoint to read it from. Every later operation reads it from `prepare`.
     */
    localRescue?: () => ArticleIdRescue | null
  },
): Promise<AgentEffectHandlerOutcome> {
  try {
    if (input.submitted) await context.effects.beginSubmission()
    const checkpoint = await input.run()
    await context.effects.markSucceeded(checkpoint)
    return { state: 'succeeded', result: checkpoint }
  } catch (error) {
    // ENG-334 (R5/AE11): a run that was rescued and then failed must still tell the model WHICH
    // article it used. Otherwise the model retries uninformed — which in the original incident meant
    // resending the same mistyped id twice and inventing a backend outage for the operator. Attached
    // before `markFailed` so the ledger's error text carries it too.
    if (context.command.toolName === 'generate_full_pipeline' && error instanceof Error) {
      const rescue = input.localRescue?.() ?? await priorArticleIdRescue(context)
      if (rescue) {
        error.message = `${error.message}\n\n${articleIdRescueFailureNote(rescue)}`
      }
    }
    await context.effects.markFailed(error)
    // The ledger is settled; the `runs` row and the conversation are not, and neither is anything
    // else's job. Placed HERE rather than at each `case` because all eight failable pipeline
    // operations already funnel through this one catch, so a ninth added later is covered without
    // anyone remembering to. `finalize` is the one operation outside it, and deliberately: by then
    // the content output exists, so the run is `completed`-with-a-lost-write, not a failure — which
    // is exactly the distinction the reaper already draws for it.
    if (context.command.toolName === 'generate_full_pipeline') {
      await settleFailedPipelineRun(context, serviceClientFromContext(context), error)
    }
    throw error
  }
}

function normalizeModality(args: Record<string, unknown>): string {
  const raw = stringArg(args, 'modality') || stringArg(args, 'format')
  return raw.toLowerCase() === 'infographic' ? 'image' : raw.toLowerCase()
}

/**
 * ENG-334 — which article this run generates from, decided by the server.
 *
 * Resolution order, and every branch of it matters:
 *   supplied + accessible  → use it, untouched (deliberately generating from another article works)
 *   supplied + miss        → this turn's recorded identity, disclosed and counted (the incident)
 *   omitted  + recorded    → this turn's recorded identity (the instructed path after this change)
 *   nothing usable         → the self-correcting error, BEFORE any run row is created
 *
 * Runs before the lens and format-spec lookups so an unresolvable id costs nothing.
 */
async function resolveArticleIdForRun(
  context: AgentEffectHandlerContext,
  client: SupabaseClient,
): Promise<{ articleNewsId: string; articleIdRescue: ArticleIdRescue | null }> {
  const suppliedArticleId = stringArg(context.command.args, 'article_id')

  // A turn-state read failure is retryable, never "no research ran". Swallowing it would turn a
  // rescuable typo into `article not found` and tell the model research never happened this turn —
  // the same false explanation the incident ended in.
  let recordedArticleId: string | null = null
  try {
    const turnState = await loadAgentTurnState(client, context.task.id, context.workspaceId)
    recordedArticleId = turnState.research.articleId ?? null
  } catch {
    throw new PrepareRunReadError('Agent turn state could not be read; retry the run')
  }

  const resolution = await resolveArticleIdWithRescue({
    client,
    suppliedArticleId,
    recordedArticleId,
    // The authenticated turn actor — never a tool argument, never the service identity.
    actorUserId: context.actorUserId,
    toolName: 'generate_full_pipeline',
    audit: {
      taskId: context.task.id,
      workspaceId: context.workspaceId,
      toolCallId: context.command.toolCallId,
      effectId: context.effect.id,
    },
  })
  if (resolution.outcome === 'read_error') throw new PrepareRunReadError(resolution.message)
  if (resolution.outcome === 'unresolvable') throw new Error(resolution.message)
  return { articleNewsId: resolution.articleId, articleIdRescue: resolution.rescue }
}

async function prepareInputFromArgs(
  context: AgentEffectHandlerContext,
  client: SupabaseClient,
): Promise<PrepareRunInput & {
  client: SupabaseClient
  context: AgentEffectHandlerContext
  articleIdRescue: ArticleIdRescue | null
}> {
  const args = context.command.args
  let lensId = stringArg(args, 'lens_id')
  let formatSpecId = stringArg(args, 'format_spec_id')
  let formatIntent: FormatIntent | undefined

  const canQuery = typeof (client as { from?: unknown }).from === 'function'
  // Same `canQuery` fence the lens and format-spec lookups use: a caller with no queryable client
  // (unit contexts) keeps today's pass-through behavior rather than resolving against nothing.
  const article = canQuery
    ? await resolveArticleIdForRun(context, client)
    : { articleNewsId: stringArg(args, 'article_id'), articleIdRescue: null }
  if (!lensId && canQuery) {
    lensId = await resolveGenerationLensId(client, context.workspaceId)
  }

  const modality = normalizeModality(args)
  if (!isContentModality(modality)) throw new Error('Invalid content modality.')
  const description = stringArg(args, 'format_description').slice(
    0,
    INTENT_BOUNDS.descriptionMaxChars,
  )
  // ENG-343 — the craft direction, clamped at the WRITE seam. `readFormatIntent` clamps it again
  // on the way back out, because what lands in `runs.metadata` is client-writable from there on.
  const instructions = stringArg(args, 'instructions').slice(0, INTENT_BOUNDS.instructionsMaxChars)
  const targetWords = clampIntentInt(args.target_words, INTENT_BOUNDS.maxWords)
  // QA-022: a count stated only in prose ("5-slide carousel") still wins over the preset default.
  const targetSlides = clampIntentInt(args.target_slides, INTENT_BOUNDS.maxSlides)
    ?? (modality === 'carousel' ? extractSlideCountFromDescription(description) : undefined)
  const targetSeconds = clampIntentInt(args.target_seconds, INTENT_BOUNDS.maxSeconds)
  const textKind = modality === 'text' && isTextKind(args.text_kind)
    ? args.text_kind
    : undefined
  const carouselFidelityMode = isCarouselFidelityMode(args.carousel_fidelity_mode)
    ? args.carousel_fidelity_mode
    : undefined
  const carouselStyleMismatchAcknowledged = args.acknowledge_style_count_mismatch === true
  // The durable chat path shares the product default with manual and automation renders.
  const carouselRenderMethod = modality === 'carousel' ? DEFAULT_CAROUSEL_RENDER_METHOD : undefined

  if (
    modality === 'carousel'
    && carouselFidelityMode === 'brand_adapted'
    && !carouselStyleMismatchAcknowledged
  ) {
    throw new Error(
      'Brand-adapted carousel counts require explicit operator acknowledgement. Explain that slides beyond the selected reference are extrapolated and will not match it position-for-position, then retry with acknowledge_style_count_mismatch: true only if the operator agrees.',
    )
  }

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
      ...(instructions ? { instructions } : {}),
      ...(textKind ? { textKind } : {}),
      ...(targetWords ? { words: targetWords } : {}),
      ...(targetSlides ? { slides: targetSlides } : {}),
      ...(modality === 'carousel' && carouselFidelityMode ? { carouselFidelityMode } : {}),
      ...(modality === 'carousel' && carouselStyleMismatchAcknowledged
        ? { carouselStyleMismatchAcknowledged: true }
        : {}),
      ...(modality === 'carousel' && carouselRenderMethod ? { carouselRenderMethod } : {}),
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

  // ─── ENG-404 U3 (R3, R28) — the piece's ONE language, resolved server-side ───
  //
  // THIS is the path production chat takes for `generate_full_pipeline` (the tool is
  // `external_effect`, so `agent-tool-adapters.ts` routes it here rather than to the legacy
  // executor). The legacy executor resolves the same way; a field present on one construction site
  // and absent on the other is exactly how craft direction went missing before.
  //
  // Chat origin → English unless the operator named a language this client allows (KD2). A refused
  // language throws here, before the run row exists, with the allowed list in the message.
  let language: string | undefined
  if (canQuery) {
    const { data: workspace } = await client
      .from('client_workspaces')
      .select('content_language, content_languages')
      .eq('id', context.workspaceId)
      .maybeSingle()
    const resolved = resolveGenerationLanguage({
      origin: 'chat',
      workspace: (workspace ?? {}) as { content_language?: string | null; content_languages?: string[] | null },
      requested: typeof args.language === 'string' ? args.language : null,
    })
    if (!resolved.ok) throw new Error(resolved.error)
    language = resolved.language
  }

  return {
    publisherId: context.actorUserId,
    lensId,
    formatSpecId,
    formatIntent,
    articleNewsId: article.articleNewsId,
    clientWorkspaceId: context.workspaceId,
    conversationId: context.task.conversationId ?? undefined,
    adHocReferences,
    language,
    client,
    context,
    articleIdRescue: article.articleIdRescue,
  }
}

/**
 * Read a rescue back off the prepare checkpoint, defensively — the ledger row is data, and a run
 * recorded before ENG-334 has no such field at all.
 */
function readArticleIdRescue(checkpoint: Record<string, unknown> | null): ArticleIdRescue | null {
  const raw = checkpoint?.articleIdRescue
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  const articleId = typeof value.articleId === 'string' ? value.articleId : ''
  const reason = value.reason === 'wrong_id' || value.reason === 'omitted_id' ? value.reason : null
  if (!articleId || !reason) return null
  return {
    reason,
    suppliedArticleId: typeof value.suppliedArticleId === 'string' ? value.suppliedArticleId : null,
    articleId,
  }
}

/** The rescue that fired at `prepare`, for an operation running eight steps later. */
async function priorArticleIdRescue(
  context: AgentEffectHandlerContext,
): Promise<ArticleIdRescue | null> {
  try {
    return readArticleIdRescue(await context.effects.getPriorCheckpoint('prepare'))
  } catch {
    // No prepare checkpoint (the prepare operation's own failure path, or a harness without one).
    return null
  }
}

/** R5 — the correction rides the tool result the model reads, on the success path. */
function withArticleIdRescueDisclosure(result: unknown, rescue: ArticleIdRescue | null): unknown {
  if (!rescue) return result
  const record = result && typeof result === 'object' && !Array.isArray(result)
    ? result as Record<string, unknown>
    : null
  if (!record || record.success !== true) return result
  const data = record.data && typeof record.data === 'object' && !Array.isArray(record.data)
    ? record.data as Record<string, unknown>
    : {}
  return { ...record, data: { ...data, ...articleIdRescueFields(rescue) } }
}

export function createContentEffectHandlers(
  capabilities: ContentEffectCapabilities,
): Partial<Record<'generate_full_pipeline' | 'edit_carousel_image' | 'research_topic' | 'review_content', AgentEffectHandler>> {
  return {
    async generate_full_pipeline(context) {
      const client = serviceClientFromContext(context)
      switch (context.operationKey) {
      case 'prepare': {
        // Held locally because the rescue fires INSIDE this operation: a failure here has no prepare
        // checkpoint to read it back from.
        let rescue: ArticleIdRescue | null = null
        return await runCheckpointed(context, {
          localRescue: () => rescue,
          run: async () => {
            try {
              const input = await prepareInputFromArgs(context, client)
              rescue = input.articleIdRescue
              const prepared = await capabilities.prepare(input)
              return rescue ? { ...prepared, articleIdRescue: rescue } : prepared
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
      }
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
        // ENG-334 (KTD6): only this operation's return reaches the model, and the rescue happened at
        // operation 1 of 9 — so the correction rides the checkpoint chain to here.
        const rescue = await priorArticleIdRescue(context)
        const final = await capabilities.finalize({
          runId: requirePrior(generated, 'runId'),
          contentOutputId: requirePrior(generated, 'contentOutputId'),
          client,
          context,
        })
        const result = withArticleIdRescueDisclosure(final.result, rescue)
        await context.effects.markSucceeded(final.checkpoint)
        await context.effects.finalize(result)
        return { state: 'succeeded', result }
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
        const widenArg = stringArg(context.command.args, 'widen_search')
        const widenSearch = widenArg in WIDEN_TOKEN_DAYS ? widenArg as WidenToken : undefined
        return await runCheckpointed(context, {
          run: async () => await capabilities.research({
            topic,
            sourceUrls,
            explicitPosture,
            widenSearch,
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
          // Optional on the way through: a `research` checkpoint written before ENG-335 carries no
          // window, and a replay of one must still persist its article rather than throw.
          recency: parseRecencyWindowReport(research.recency),
          // ENG-276 — optional on the way through for the same reason `recency` is: a `research`
          // checkpoint written before this field existed must still persist its article.
          sourceQuality: parseSourceQualityReport(research.sourceQuality),
          searchFillTarget: typeof research.searchFillTarget === 'number'
            ? research.searchFillTarget
            : undefined,
          client,
          context,
        })
        await context.effects.markSucceeded(persisted.checkpoint)
        await context.effects.finalize(persisted.result)
        return { state: 'succeeded', result: persisted.result }
      }
      throw new Error(`Unsupported research operation: ${context.operationKey}`)
    },

    async edit_carousel_image(context) {
      const client = serviceClientFromContext(context)
      const args = context.command.args
      try {
        await context.effects.beginSubmission()
        const edited = await capabilities.editCarouselImage({
          contentOutputId: stringArg(args, 'content_output_id'),
          sourceVariantId: stringArg(args, 'variant_id'),
          slideNumber: Number(args.slide_number),
          instruction: stringArg(args, 'instruction'),
          selection: args.selection as SeedreamEditSelection,
          protectedAreas: Array.isArray(args.protected_areas)
            ? args.protected_areas as SeedreamBoundingBoxSelection[]
            : undefined,
          client,
          context,
        })
        await context.effects.markSucceeded(edited.checkpoint)
        await context.effects.finalize(edited.result)
        return { state: 'succeeded', result: edited.result }
      } catch (error) {
        await context.effects.markFailed(error)
        throw error
      }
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
      const result = await operations.generateContent(input)
      // R15 — tell the operator, in the conversation that produced the piece, that a strict rule
      // broke and whether the repair fixed it. BEST-EFFORT AND AFTER THE FACT: the piece is already
      // saved by the time this runs, and `postGuidelineNotice` swallows its own failures, so a lost
      // notice can never undo a persisted article.
      await postGuidelineNotice(input.context, serviceClientFromContext(input.context), result.guideline)
      return result
    },
    async runCompliance(input) {
      return await operations.runCompliance(input)
    },
    async renderCarousel(input) {
      try {
        const result = await operations.renderCarousel({
          ...input,
          isCarousel: input.isCarousel ?? normalizeModality(input.context.command.args) === 'carousel',
        })
        if ('artifactId' in result && result.qa) {
          await appendTaskEvent({
            taskId: input.context.task.id,
            workspaceId: input.context.workspaceId,
            eventKey: `${input.context.task.id}:carousel-render:${input.context.effect.id}:completed`,
            eventType: 'carousel_render_completed',
            toolCallId: input.context.command.toolCallId,
            effectId: input.context.effect.id,
            metadata: {
              taskId: input.context.task.id,
              toolName: input.context.command.toolName,
              toolCallId: input.context.command.toolCallId,
              stage: 'render-carousel',
              status: result.qa.status,
              outcome: 'succeeded',
              success: result.qa.status !== 'failed',
              runId: result.runId,
              contentOutputId: result.contentOutputId,
              renderedCount: result.qa.renderedCount,
              expectedCount: result.qa.expectedCount,
              qaStatus: result.qa.status,
              reasonCodes: result.qa.reasonCodes,
              safeSummary: result.qa.safeSummary,
            },
          }).catch((error) => {
            console.error('[content effect] carousel render event persistence failed:', error)
          })
        }
        return result
      } catch (error) {
        await appendTaskEvent({
          taskId: input.context.task.id,
          workspaceId: input.context.workspaceId,
          eventKey: `${input.context.task.id}:carousel-render:${input.context.effect.id}:failed`,
          eventType: 'carousel_render_failed',
          toolCallId: input.context.command.toolCallId,
          effectId: input.context.effect.id,
          metadata: {
            taskId: input.context.task.id,
            toolName: input.context.command.toolName,
            toolCallId: input.context.command.toolCallId,
            stage: 'render-carousel',
            status: 'failed',
            outcome: 'failed',
            success: false,
            errorCode: 'CAROUSEL_RENDER_FAILED',
            runId: input.runId,
            contentOutputId: input.contentOutputId,
            qaStatus: 'failed',
            reasonCodes: ['render_failed'],
            safeSummary: 'Carousel rendering failed. Open the content output for diagnostics and retry controls.',
          },
        }).catch((eventError) => {
          console.error('[content effect] carousel render failure event persistence failed:', eventError)
        })
        throw error
      }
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
        // ENG-267 — `client_workspaces(agent_config)` is deliberately NOT selected: its only reader
        // was the auto-approve threshold, which no longer exists. `carousel_copy` is ENG-197's.
        .select('content, carousel_copy, review_status, runs(status, news(title), format_specs(spec_name))')
        .eq('id', input.contentOutputId)
        .eq('is_current', true)
        .single()
      const outputRecord = output as Record<string, unknown> | null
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
      // ENG-267 — ALWAYS `pending_review`, and the workspace's `agent_config` is no longer read
      // here at all. It used to select an auto-approve threshold that could return `'approved'`,
      // which is the value `blockedByApprovalGate` clears on across all six publish surfaces.
      //
      // ENG-365 — `confidence_score` is no longer written either. It came from a field-presence
      // check that scored 45 on all 238 production outputs, and the operator was told that number
      // meant quality. This update writes the review status and nothing else.
      //
      // ENG-197 restored an auto-approve chain here on a branch cut before ENG-267. It is dropped
      // deliberately: the carousel QA summary below is a DISPLAY signal and a downstream field,
      // never an input to the review status.
      const carouselCopy = outputRecord?.carousel_copy
      const carouselStyleContract = readCarouselStyleContractFromCopy(carouselCopy)
      const hasCarousel = Boolean(
        carouselCopy && typeof carouselCopy === 'object' && !Array.isArray(carouselCopy),
      )
      const carouselQa = readCarouselQaFromCarouselCopy(carouselCopy)
      const qaSummary: CarouselQaSummary | undefined = carouselQa
        ? summarizeCarouselQa(carouselQa)
        : hasCarousel
          ? {
              status: 'unknown',
              renderedCount: 0,
              expectedCount: Array.isArray((carouselCopy as Record<string, unknown>).slides)
                ? ((carouselCopy as Record<string, unknown>).slides as unknown[]).length
                : 0,
              reasonCodes: ['qa_snapshot_unavailable'],
              safeSummary: 'Carousel QA evidence is unavailable; manual review is required.',
            }
          : undefined
      await input.client
        .from('content_outputs')
        .update({ review_status: 'pending_review' })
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
            article: typeof title === 'string' ? title : 'Article',
            gatedForApproval: false,
            // Live chat is external_effect → this finalize, NOT executeGenerateFullPipeline.
            // Without these markers the model reports a queued graphic as created (ENG-217).
            ...(isGraphicImageStillOutstanding(runStatus) ? graphicQueuedHonestyFields() : {}),
            ...(carouselStyleContract ? { carouselStyleContract } : {}),
            ...(qaSummary ? { carouselQa: qaSummary } : {}),
          },
        },
      }
    },
    async research(input) {
      const resolvedPosture = await resolveResearchPosture(
        input.client,
        input.context.workspaceId,
        input.explicitPosture,
      )
      const turnState = await loadAgentTurnState(
        input.client,
        input.context.task.id,
        input.context.workspaceId,
      )
      // ENG-335 KTD10 — the workspace-approved posture resolution above is UNCHANGED; what changes is
      // that the operator's own time words override its answer for this turn. "The latest X" has to
      // work in an evergreen workspace, and posture must not be a way around a window the operator
      // asked for. The same override runs in the inline executor, from the same turn state.
      const detection = turnRecencyDetection(turnState.recency)
      const researchPosture = effectiveResearchPosture(detection, resolvedPosture)
      const requestedWindowDays = resolveWindowDays(detection, researchPosture)
      // R4 — the SAME clamp the inline producer uses: `max(server, widenToken)`.
      const effectiveWindowDays = clampWindowDays(requestedWindowDays, input.widenSearch)
      const now = new Date()
      const result = await researchTopicToArticle({
        topic: input.topic,
        userId: input.context.actorUserId,
        serviceClient: input.client,
        sourceUrls: input.sourceUrls,
        posture: researchPosture,
        deadlineAt: now.getTime() + researchDeadlineMs(),
        recency: {
          requestedDays: requestedWindowDays,
          effectiveDays: effectiveWindowDays,
          timezone: turnState.recency.timezone,
          forcedNews: detection.timeWordsPresent,
          now,
        },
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
      // ENG-334 — the production half of the identity record (the local executor in `agent-tools.ts`
      // does the same beside its own outcome write). Only the ok path reaches here; every failure
      // branch above returns without a `news` row, so there is nothing to record and no rescue to
      // offer. Last successful research this turn wins (KD8).
      turnState.research.articleId = result.article.news_id
      // ENG-335 — how far back this call actually looked, recorded monotonically for the turn.
      recordEffectiveWindow(turnState.recency, result.article.recency.effective_days)
      for (const url of result.article.pinned_urls) {
        markTurnUrl(turnState.urls, url, 'read')
      }
      await saveAgentTurnState(
        input.client,
        input.context.task.id,
        input.context.workspaceId,
        turnState,
      )
      // Best-effort and idempotent — the durable runtime replays this operation, and the key is
      // derived from the task plus the model's tool-call id so a replay lands on the existing row.
      await recordRecencyWidening(result.article.recency, {
        taskId: input.context.task.id,
        workspaceId: input.context.workspaceId,
        toolCallId: input.context.command.toolCallId,
      })
      // ENG-276 R6 — the same best-effort, idempotent shape as the widening record above it, and for
      // the same reason: the question "how often does the gate fire, and on what?" needs a row.
      await recordSourceQualityDrops(result.article.source_quality, {
        taskId: input.context.task.id,
        workspaceId: input.context.workspaceId,
        toolCallId: input.context.command.toolCallId,
      })
      return {
        articleId: result.article.news_id,
        sourceIds: result.article.sources.map((source) => source.url),
        researchPosture,
        recency: result.article.recency,
        sourceQuality: result.article.source_quality,
        searchFillTarget: result.article.search_fill_target,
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
        checkpoint: {
          articleId: article.news_id,
          researchPosture: input.researchPosture,
          ...(input.recency ? { recency: input.recency } : {}),
          ...(input.sourceQuality ? { sourceQuality: input.sourceQuality } : {}),
          ...(input.searchFillTarget === undefined ? {} : { searchFillTarget: input.searchFillTarget }),
        },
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
            // ENG-335 R12 — DURABLE/INLINE PARITY. This is the same block `executeResearchTopic`
            // emits, from the same module, so the model sees an identical window report whichever
            // producer ran. Absent only when replaying a checkpoint written before the field existed.
            ...(input.recency ? recencyWindowFields(input.recency) : {}),
            // ENG-276 R11 — DURABLE/INLINE PARITY, same rule. `searchFillTarget` defaults to
            // `MAX_CITED_SOURCES` only when replaying a checkpoint that predates it: a wrong-but-
            // plausible target on a legacy replay is better than dropping the whole block, and a
            // legacy replay by definition had no pinned URLs recorded to subtract.
            ...(input.sourceQuality
              ? sourceQualityFields(input.sourceQuality, input.searchFillTarget ?? MAX_CITED_SOURCES)
              : {}),
          },
        },
      }
    },
    async review(input) {
      const nextStatus = input.action === 'approve' ? 'approved' : 'rejected'
      if (input.action === 'approve') {
        const { data: output, error } = await input.client
          .from('content_outputs')
          .select('carousel_copy')
          .eq('id', input.contentOutputId)
          .single()
        if (error) throw new Error(`Could not verify carousel QA before approval: ${error.message}`)
        const carouselCopy = output?.carousel_copy
        // Gated on the RENDERER, not on "has slides" — see `carouselRequiresQaEvidence`. The agent
        // must refuse on exactly the same population as the two HTTP gates, never a wider one.
        if (carouselRequiresQaEvidence(carouselCopy)) {
          const qa = readCarouselQaFromCarouselCopy(carouselCopy)
          if (!qa) throw new Error('Render and verify every carousel slide before approval.')
          if (carouselQaHasHardBlocker(qa)) {
            throw new Error(`Carousel approval blocked: ${qa.reasonCodes.join(', ') || 'copy or render failure'}.`)
          }
        }
      }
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
    async editCarouselImage(input) {
      const variant = await editSeedreamCarouselVariant({
        client: input.client,
        workspaceId: input.context.workspaceId,
        contentOutputId: input.contentOutputId,
        sourceVariantId: input.sourceVariantId,
        slideIndex: input.slideNumber - 1,
        instruction: input.instruction,
        selection: input.selection,
        protectedAreas: input.protectedAreas,
      })
      const data = {
        contentOutputId: input.contentOutputId,
        sourceVariantId: input.sourceVariantId,
        variantId: variant.id,
        slideNumber: input.slideNumber,
        status: 'needs_review' as const,
        selected: false as const,
        model: 'seedream-pro' as const,
      }
      return {
        checkpoint: {
          contentOutputId: input.contentOutputId,
          sourceVariantId: input.sourceVariantId,
          variantId: variant.id,
          slideNumber: input.slideNumber,
        },
        result: { success: true, data },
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
