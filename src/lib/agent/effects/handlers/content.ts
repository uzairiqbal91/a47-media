import { resolveGenerationLanguage } from '@/lib/i18n/resolve-generation-language'
import { asksForRealPhoto } from '@/lib/content/carousel-slide-photo-request'
import { chargePieceFoldingResearch, chargeStandaloneResearch, pieceModality } from '@/lib/usage/charge-piece'
import { recordRejectionLearning } from '@/lib/learning/record-rejection'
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
} from '@/lib/lens/approved-lens'
import { readWorkspaceResearchPosture } from '@/lib/clients/lens-writer-constraints'
import type { ResearchPosture } from '@/lib/lens/writer-constraints'
import { researchTopicToArticle } from '@/lib/ai/research-topic'
import { createOperatorVideoReader } from '@/lib/agent/operator-video-source'
import { createPastedLinkPageReader } from '@/lib/ingest/proxied-page-read'
import { threadCacheFor } from '@/lib/ai/x-post'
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
  operatorWindowLadderCeiling,
  resolveWindowDays,
  unattendedForeignLinkRefusal,
  unattendedStrictWindowDays,
  type WidenToken,
} from '@/lib/ai/recency-window'
import { evergreenBeatWindowDays } from '@/lib/automation/evergreen-beat'
import {
  parseRecencyWindowReport,
  recencyWindowFields,
  recordRecencyWidening,
  type RecencyWindowReport,
} from '@/lib/agent/recency-window-fields'
import { guardTurnWidenSearch, recordIgnoredWiden, recordResearchThinness } from '@/lib/agent/widen-guard'
import {
  markTurnUrl,
  trackedUrlState,
  recordEffectiveWindow,
  researchDeadlineMs,
  latestVerifiedResearchArticleId,
  recordLatestResearch,
  researchTopicRefusal,
  turnRecencyDetection,
  type TurnResearchState,
} from '@/lib/agent/agent-tools'
import { claimResearchCall } from '@/lib/agent/durable/research-call-ledger'
import {
  loadAgentTurnState,
  saveAgentTurnState,
} from '@/lib/agent/durable/turn-state-store'
import { appendTaskEvent } from '@/lib/agent/durable/task-event-store'
import { PIECE_VERSION_MADE_EVENT } from '@/lib/agent/chat-piece-links'
import {
  articleIdRescueFailureNote,
  articleIdRescueFields,
  resolveArticleIdWithRescue,
  type ArticleIdRescue,
} from '@/lib/agent/article-id-rescue'
import {
  clientIdeaItemIdOf,
  decideClientIdea,
  decideOwnCopy,
  ownCopyApprovalRefusal,
  ownCopyFallbackRefusal,
  ownCopyRefusalHint,
  ownCopyUnresolvedRefusal,
  persistOwnCopyArticle,
  type OwnCopyPlan,
} from '@/lib/agent/own-copy-grounding'
import { agentVideoApprovalRefusal } from '@/lib/agent/video-approval'
import type { OperatorBriefLoaded } from '@/lib/content/operator-brief'
import { brandClaimResultFields, ownCopyResultFields } from '@/lib/content/own-copy'
import { checkExampleStyleSet, styleSetNoticeFields } from '@/lib/brand/style-choice'
import { ARTICLE_ID_RESCUE_REASONS } from '@/lib/agent/durable/message-store'
import {
  contentOutputIdFromValue,
  formatSavedPipelineFailureNotice,
  formatUnsavedPipelineFailureNotice,
} from '@/lib/agent/pipeline-failure-notice'
// ENG-267 / ENG-365 — `determineReviewStatus` and `scoreContent` are deliberately NOT imported
// here. Both are deleted; neither may come back. This is the exact line a status-deciding helper
// gets imported back in on, and ENG-197 already reintroduced an auto-approve chain at this handler
// once. See the finalize handler.
import {
  articleLengthFields,
  lengthChoiceFromReceipt,
  lengthOverrideFields,
  lengthOverrideFromReceipt,
} from '@/lib/agent/length-override-notice'
import { coverPictureFields } from '@/lib/agent/cover-picture-notice'
import { pieceCaptionSourcesFields } from '@/lib/agent/piece-caption-sources'
import { articlePicturesRefusal } from '@/lib/content/article-pictures-state'
import {
  carouselQaHasHardBlocker,
  carouselRequiresQaEvidence,
  readCarouselQaFromCarouselCopy,
  readCarouselQaSummary,
  summarizeCarouselQa,
  type CarouselQaSummary,
} from '@/lib/content/carousel-qa-snapshot'
import {
  categoryForModality,
  clampIntentInt,
  CUSTOM_TEXT_SPEC,
  descriptionAsksForSingleCard,
  extractSlideCountFromDescription,
  INTENT_BOUNDS,
  readOperatorCopy,
  isCarouselFidelityMode,
  isCarouselRenderedModality,
  isGraphicAspectRatio,
  DEFAULT_GRAPHIC_ASPECT_RATIO,
  DEFAULT_CAROUSEL_RENDER_METHOD,
  carouselRenderMethodForPhotoPolicy,
  resolveCarouselPhotoAsk,
  resolveArticlePictureAsk,
  resolveLogoEverySlide,
  isContentModality,
  isTextKind,
  presetSpecNameForMediaModality,
  type FormatIntent,
} from '@/lib/content/format-intent'
import { isArticleLength } from '@/lib/content/article-length'
import { finishedArticleWords } from '@/lib/content/article-length-count'
import { carouselEditFrameRefusal, queueCarouselSeedreamImageEdit, resolveEditableCarouselVariant } from '@/lib/ai/seedream-image-edit-jobs'
import {
  describeSeedreamLayerJobStatus,
  queueCarouselSlideLayerJob,
  SEEDREAM_LAYER_MAX_RESERVED_CREDITS,
  type SeedreamLayerJobSize,
} from '@/lib/ai/seedream-layer-jobs'
import type {
  SeedreamBoundingBoxSelection,
  SeedreamEditSelection,
} from '@/lib/content/carousel-seedream-edit'
import { resolveOperatorLogo, resolveOperatorSlidePhotos, withoutOperatorLogo } from '@/lib/agent/operator-slide-photos'
import { blockingUrls, researchFailureRefusesUrls, urlGateRefusal, videoCutAskRefusal } from '@/lib/agent/url-drafting-gate'
import { resolveWorkspaceReferences } from '@/lib/workspace/workspace-references'
import { readCarouselStyleContractFromCopy } from '@/lib/content/carousel-style-contract'
import type {
  AgentEffectHandler,
  AgentEffectHandlerContext,
  AgentEffectHandlerOutcome,
} from '../executor'
import { AgentEffectExecutorError, clientForAgentEffectHandler } from '../executor'
import { runBackgroundGuard } from '@/lib/agent/background-guard'
import { pastedLinksMissingRefusal, readPastedSourcesOnly } from '@/lib/agent/pasted-sources-only'
import { noPhotoSlidesResultFields, type NoPhotoSlideChoice } from '@/lib/content/carousel-no-photo-slides'
import {
  applyNoPhotoSlidesChoice,
  checkNoPhotoSlidesChoice,
  claimNoPhotoSlidesChoice,
  givenVariantId,
  markNoPhotoClaimSubmitted,
  markNoPhotoClaimSubmitting,
  markNoPhotoClaimUnresolved,
  type NoPhotoSlidesOutcome,
  type NoPhotoSlidesTarget,
} from '@/lib/content/resolve-no-photo-slides'
import {
  applyCarouselSlideChange,
  carouselSlideChangeRequest,
  carouselSlideChangeResultData,
  prepareCarouselSlideChange,
  releaseCarouselSlideChange,
  type CarouselSlideChangeOutcome,
  type CarouselSlideChangeRequest,
  type CarouselSlideChangeTarget,
} from '@/lib/content/change-carousel-slides'
import {
  backgroundNotResearchedFields,
  loadReplacedArticle,
  parseBackgroundNotResearched,
  parseReplacedArticle,
  replacedResearchFields,
  type BackgroundNotResearched,
  type ReplacedArticle,
} from '@/lib/agent/research-result-notes'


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
      /** ENG-616 — the operation's deadline (epoch ms): its claim lease end, when leased. */
      deadlineAt?: number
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
      /** ENG-1642 — the operation's deadline (epoch ms): an ILMU voiceover is sized on what is left. */
      deadlineAt?: number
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
      /** ENG-336 — library article the pinned URLs came from. Provenance only; verified downstream. */
      fromLibraryArticleId?: string
      explicitPosture?: ResearchPosture
      /** ENG-335 R4 — the model's widen token, if it sent one. Widens the window; never narrows it. */
      widenSearch?: WidenToken
      /** ENG-890 follow-up — background parts researched into the same article; see `research-topic.ts`. */
      backgroundTopics?: string[]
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
    /** ENG-775 — how many operator-pasted sources the run cited, so the note counts them. */
    pinnedCount: number
    /** ENG-890 follow-up (PR #1247 round 3) — background parts not in the article, and what it replaced. */
    backgroundNotResearched?: BackgroundNotResearched[]
    replacedArticle?: ReplacedArticle
    /**
     * ENG-176 U8 / ENG-568 — why this cited set cannot be called verified, when it cannot.
     *
     * Carried through the checkpoint rather than re-derived, for the same reason as the window
     * report: `persistArticle` is a separate durable operation, and on a replay the verification
     * that produced this judgement ran long ago. The model must relay it before it describes the
     * piece, and the two prompt rules that say so were unreachable on this runtime without it.
     */
    unverifiedReason?: string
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
      /** ENG-775 — threaded from the `research` checkpoint, exactly like `searchFillTarget`. */
      pinnedCount?: number
      /** ENG-176 U8 / ENG-568 — threaded from the `research` checkpoint; see its declaration. */
      unverifiedReason?: string
      /** ENG-890 follow-up — threaded from the `research` checkpoint, exactly like `unverifiedReason`. */
      backgroundNotResearched?: BackgroundNotResearched[]
      replacedArticle?: ReplacedArticle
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
      pinnedCount?: number
      unverifiedReason?: string
      backgroundNotResearched?: BackgroundNotResearched[]
      replacedArticle?: ReplacedArticle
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
  /**
   * ENG-892 — a rejection's reason teaches the workspace. Run AFTER the review's checkpoint is
   * recorded, never inside it, and idempotent on the rejection (`recordRejectionLearning`'s key), so a
   * lease expiry or a retry can neither hold the review nor count the rejection twice. Never throws.
   */
  learnFromRejection?: (
    input: { contentOutputId: string; reason: string; client: SupabaseClient; context: AgentEffectHandlerContext },
  ) => Promise<void>
  /**
   * ENG-917 — the operator's choice for a "no illustrations" carousel's text-only slides: checked
   * before anything is spent, then carried out. Optional: absent, the real implementation runs.
   */
  checkNoPhotoSlides?: (
    input: { client: SupabaseClient; context: AgentEffectHandlerContext; contentOutputId: string; variantId?: string; slides: number[]; choice: NoPhotoSlideChoice },
  ) => Promise<NoPhotoSlidesTarget>
  /**
   * Before anything is spent: records a text-only answer at once, or takes the render's one in-flight
   * claim for an artwork answer (owned by this effect, so a replay takes it again). Refuses otherwise.
   */
  claimNoPhotoSlides?: (
    input: { client: SupabaseClient; context: AgentEffectHandlerContext; target: NoPhotoSlidesTarget },
  ) => Promise<void>
  /**
   * Moves the effect's claim on: `submitting` before the submission (refuses when the claim is no
   * longer this effect's), `submitted` once the repaint began, `unresolved` when its outcome is unknown.
   */
  moveNoPhotoClaim?: (
    input: { client: SupabaseClient; context: AgentEffectHandlerContext; target: NoPhotoSlidesTarget; to: 'submitting' | 'submitted' | 'unresolved' },
  ) => Promise<void>
  applyNoPhotoSlides?: (
    input: { client: SupabaseClient; context: AgentEffectHandlerContext; target: NoPhotoSlidesTarget; deadlineAt?: number },
  ) => Promise<NoPhotoSlidesOutcome>
  /**
   * ENG-976 + ENG-453 — add slides to, or redo slides of, a painted carousel: checked (and, for an add,
   * its copy checked) before anything is painted, then painted and applied. Optional: absent, the
   * real implementation runs.
   */
  prepareSlideChange?: (input: { client: SupabaseClient; request: CarouselSlideChangeRequest }) => Promise<CarouselSlideChangeTarget>
  applySlideChange?: (
    input: { client: SupabaseClient; context: AgentEffectHandlerContext; target: CarouselSlideChangeTarget; deadlineAt?: number },
  ) => Promise<CarouselSlideChangeOutcome>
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
      editId: string
      contentOutputId: string
      sourceVariantId: string
      slideNumber: number
    }
    result: unknown
  }>
  decomposeCarouselImage: (
    input: {
      contentOutputId: string
      sourceVariantId: string
      slideNumber: number
      prompt?: string
      size: SeedreamLayerJobSize
      client: SupabaseClient
      context: AgentEffectHandlerContext
    },
  ) => Promise<{
    checkpoint: {
      decompositionId: string
      contentOutputId: string
      sourceVariantId: string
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
 * Settle a stranded `runs` row and persist a failure notice the next turn can read.
 *
 * Durable chat decomposes the pipeline into checkpointed operations; without this, refused runs
 * stay at `generating` until the reaper runs. `historyToModelMessages` keeps only
 * `role in (user, agent) AND message_type = 'text'`, so the reason must land in `agent_messages`.
 *
 * Best-effort: runs on an already-failing path and must not replace the error about to rethrow.
 * Detects a saved piece from the `generate-content` checkpoint and emits the saved vs nothing-saved
 * notice shapes.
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
    // No prepare checkpoint — still emit the chat notice below.
  }

  let contentOutputId: string | null = null
  try {
    contentOutputId = contentOutputIdFromValue(
      await context.effects.getPriorCheckpoint('generate-content'),
    )
  } catch {
    // generate-content checkpoint absent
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
  const noticeContent = contentOutputId
    ? formatSavedPipelineFailureNotice(contentOutputId, reason)
    : formatUnsavedPipelineFailureNotice(reason)
  try {
    await client.from('agent_messages').insert({
      conversation_id: conversationId,
      workspace_id: context.workspaceId,
      task_id: context.task.id,
      role: 'agent',
      message_type: 'text',
      content: noticeContent,
      metadata: {
        generation_failure: {
          run_id: runId,
          tool: 'generate_full_pipeline',
          ...(contentOutputId ? { content_output_id: contentOutputId } : {}),
        },
      },
    })
  } catch (noticeError) {
    console.error('[content effect] failure notice not persisted:', noticeError)
  }
}

/** §15 R15 — operator notice when guideline check returns `violated`. Best-effort after persist. */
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
    // ENG-513 — the lens → posture rule lives in `readWorkspaceResearchPosture`, shared with the
    // onboarding topic picker so the two cannot drift. Only the failure mode is this handler's:
    // a posture that could not be read is a retryable 503, never a silent "news".
    const read = await readWorkspaceResearchPosture(client, workspaceId)
    if (!read.ok) {
      throw new AgentEffectExecutorError(
        'DATABASE_UNAVAILABLE',
        503,
        undefined,
        read.step === 'master_lens'
          ? 'Workspace research posture could not be read; retry.'
          : 'Approved research posture could not be read; retry.',
      )
    }
    return read.posture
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
    // All failable pipeline ops funnel here; `finalize` is outside (success path, not a failure settle).
    if (context.command.toolName === 'generate_full_pipeline') {
      await settleFailedPipelineRun(context, serviceClientFromContext(context), error)
    }
    throw error
  }
}

function boundedCarouselSlideCount(raw: unknown): number {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0) return 0
  return Math.min(value, 30)
}

function failedCarouselRenderAfterDraft(params: {
  runId: string
  contentOutputId: string
  error: unknown
  expectedCount: unknown
}): ArtifactOperationOutput {
  const message = params.error instanceof Error ? params.error.message : String(params.error)
  console.error('[content effect] carousel render threw after the draft was saved', {
    runId: params.runId,
    contentOutputId: params.contentOutputId,
    errorName: params.error instanceof Error ? params.error.name : 'UnknownError',
    message,
    stack: params.error instanceof Error ? params.error.stack : undefined,
  })
  return {
    runId: params.runId,
    contentOutputId: params.contentOutputId,
    skipped: true,
    qa: {
      status: 'failed',
      renderedCount: 0,
      expectedCount: boundedCarouselSlideCount(params.expectedCount),
      reasonCodes: ['render_failed'],
      safeSummary: `Carousel content was saved, but its image render failed (${message.slice(0, 180)}). Do NOT call generate_full_pipeline again; the draft is in the feed. Retry rendering from the saved draft.`,
    },
  }
}

/**
 * ENG-1144 — charge the finished piece (price list: text 54, graphic 68, carousel 65 + 16 a slide,
 * audio 55 + voiceover). Never throws: a failed charge is logged and the piece still reaches the
 * operator (its `deduct_credits` dedupe makes a later retry of this step safe).
 */
async function chargePieceAtFinalize(
  client: SupabaseClient,
  context: AgentEffectHandlerContext,
  runId: string,
  contentOutputId: string,
  finalResult: unknown,
): Promise<void> {
  try {
    const modality = pieceModality(normalizeModality(context.command.args))
    const data = (finalResult as { data?: { carouselQa?: { renderedCount?: number; expectedCount?: number } } } | null)?.data
    const qa = data?.carouselQa
    const slides = modality === 'carousel'
      ? (qa?.renderedCount && qa.renderedCount > 0 ? qa.renderedCount : qa?.expectedCount ?? 0)
      : undefined
    // Research this piece was made from is part of its price: given back only if the client paid.
    const charge = await chargePieceFoldingResearch(client, {
      workspaceId: context.workspaceId,
      actorUserId: context.actorUserId,
      taskId: context.task?.id ?? null,
      runId,
      contentOutputId,
      modality,
      ...(slides === undefined ? {} : { slides }),
    })
    if (charge.status === 'error') console.error('[content] piece charge failed:', charge.message)
  } catch (error) {
    console.error('[content] piece charge threw:', error)
  }
}

/**
 * The refusal for a `reference_images` entry that is not this workspace's own upload. It names the
 * entry and FORBIDS the silent retry without it (prod 2026-08-30: the model dropped the field,
 * regenerated, and called the piece "in your style").
 *
 * ENG-1890 — a pasted public LINK ("in the style of https://instagram.com/p/…") gets its real
 * remedy: read the link with read_image_url, which re-hosts it, and pass the `path` that returns.
 * The old one-size message told the model to ask the operator to "attach it again", so a working
 * link became a request for screenshots and no carousel.
 */
export function referenceImageRefusal(bad: string): string {
  const head = `Reference image "${bad}" is not one of this workspace's own uploads, so the piece was NOT generated. `
    + 'Do NOT retry this generation without reference_images, and do NOT tell the operator the piece matches their reference. '
  if (/^https?:\/\//i.test(bad.trim())) {
    return head
      + 'It is a web link: call read_image_url with that link first (it re-hosts the image and, for an Instagram carousel, '
      + 'reads every slide), then retry with the `path` it returns in reference_images. Only if read_image_url fails '
      + 'should you tell the operator plainly and offer to try again or use an attached image.'
  }
  return head
    + 'Use only a path from the attachment list in their message; '
    + 'if none is listed, ask them to attach the image again — chat uploads are kept about 24 hours.'
}

/**
 * ENG-1893 — `style_example_set_id`, checked against THIS workspace's sets before the run exists.
 * Undefined when the model passed none. A refusal throws with its remedy (never a silent drop); a
 * read that failed throws `PrepareRunReadError`, which the executor retries.
 */
export async function exampleStyleSetFromArgs(
  client: SupabaseClient,
  workspaceId: string,
  rawSetId: string,
  modality: string,
  agentTaskId?: string | null,
): Promise<string | undefined> {
  if (!rawSetId) return undefined
  let example: Awaited<ReturnType<typeof checkExampleStyleSet>>
  try {
    example = await checkExampleStyleSet(client, workspaceId, rawSetId, modality, { agentTaskId })
  } catch (error) {
    throw new PrepareRunReadError(`The example look could not be read (${error instanceof Error ? error.message : 'read failed'}); retry the run`)
  }
  if (!example.ok) throw new Error(example.error)
  return example.setId
}

function normalizeModality(args: Record<string, unknown>): string {
  return (stringArg(args, 'modality') || stringArg(args, 'format')).toLowerCase()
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
): Promise<{
  articleNewsId: string
  articleIdRescue: ArticleIdRescue | null
  /** ENG-893 — an own-copy carousel's grounding, persisted only after the free validations. */
  ownCopyPlan: OwnCopyPlan | null
  /** ENG-893 — the operator's brief when the own-copy check already read it; prepare reuses it. */
  operatorBrief: OperatorBriefLoaded | null
}> {
  const args = context.command.args
  const suppliedArticleId = stringArg(args, 'article_id')

  // A turn-state read failure is retryable, never "no research ran". Swallowing it would turn a
  // rescuable typo into `article not found` and tell the model research never happened this turn —
  // the same false explanation the incident ended in.
  let turnResearch: TurnResearchState
  let blocked: ReturnType<typeof blockingUrls> = []
  let videoCut: string | null = null
  try {
    const turnState = await loadAgentTurnState(client, context.task.id, context.workspaceId)
    turnResearch = turnState.research
    blocked = blockingUrls(turnState.urls)
    videoCut = videoCutAskRefusal(args, turnState.urls)
  } catch {
    throw new PrepareRunReadError('Agent turn state could not be read; retry the run')
  }
  const recordedArticleId = turnResearch.articleId ?? null
  // ENG-714 — the pasted-link gate, on the path production chat actually runs. The inline executor
  // refused here; this handler never looked, so a piece could be written from another article while
  // the operator's link was an open question. Same words as the inline refusal, before any run row.
  if (blocked.length > 0) throw new Error(urlGateRefusal(blocked))
  // ENG-1958 — a trailer / reel / fast cuts of a pasted video is make_reel's job, never audio or text.
  if (videoCut) throw new Error(videoCut)

  // ENG-893 — a carousel made from the operator's own copy is grounded on their draft, before (and
  // instead of) the rescue below, whose conversation carry is how Aurum's retry became an IPO
  // explainer. Reads only; the row is written after the free validations. The inline executor in
  // `agent-tools.ts` makes the same calls.
  const modality = normalizeModality(args)
  // ENG-1528 — "turn this idea into a script": the draft is an idea the server reads off the knowledge
  // shelf by id. Before (and instead of) the operator-copy check and the rescue; no news search.
  const ideaId = stringArg(args, 'idea_id').trim()
  if (ideaId) {
    const idea = await decideClientIdea(client, {
      actorUserId: context.actorUserId,
      workspaceId: context.workspaceId,
      conversationId: context.task.conversationId,
      taskId: context.task.id,
      ideaId,
      modality,
    })
    if (idea.kind === 'read_error') throw new PrepareRunReadError(idea.message)
    if (idea.kind === 'refused') throw new Error(idea.message)
    return { articleNewsId: '', articleIdRescue: null, ownCopyPlan: idea.plan, operatorBrief: idea.operator }
  }
  const ownCopy = await decideOwnCopy(client, {
    actorUserId: context.actorUserId,
    workspaceId: context.workspaceId,
    taskId: context.task.id,
    conversationId: context.task.conversationId,
    modality,
    operatorCopy: modality === 'carousel' ? readOperatorCopy(args.operator_copy) : undefined,
    opinionReframed: turnResearch.opinionReframed === true,
    suppliedArticleId: suppliedArticleId || null,
    latestResearchArticleId: latestVerifiedResearchArticleId(turnResearch),
  })
  if (ownCopy.kind === 'own_copy') {
    return { articleNewsId: '', articleIdRescue: null, ownCopyPlan: ownCopy.plan, operatorBrief: ownCopy.operator }
  }
  // Review round 3, finding 3 — the own-copy check could not read: fail SOFT onto an article the rescue
  // resolves (ENG-890's path); retried only when there is none, own copy being the only way.

  const resolution = await resolveArticleIdWithRescue({
    client,
    suppliedArticleId,
    recordedArticleId,
    conversationId: context.task.conversationId,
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
  if (resolution.outcome === 'unresolvable') {
    if (ownCopy.kind === 'read_error') throw new PrepareRunReadError(ownCopy.message)
    // ENG-893 — they asked for their own copy and it could not be used: say exactly why.
    throw new Error(ownCopyUnresolvedRefusal(ownCopy) ?? `${resolution.message}${ownCopyRefusalHint(ownCopy)}`)
  }
  // ENG-893 — this call's copy is not own copy, so it may never land on an EARLIER own-copy piece.
  const fallbackRefusal = await ownCopyFallbackRefusal(client, ownCopy, resolution.articleId, context.actorUserId)
  if (fallbackRefusal?.kind === 'read_error') throw new PrepareRunReadError(fallbackRefusal.message)
  if (fallbackRefusal) throw new Error(fallbackRefusal.message)
  return {
    articleNewsId: resolution.articleId,
    articleIdRescue: resolution.rescue,
    ownCopyPlan: null,
    operatorBrief: ownCopy.kind === 'not_own_copy' ? ownCopy.operator : null,
  }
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
  const article = canQuery
    ? await resolveArticleIdForRun(context, client)
    : { articleNewsId: stringArg(args, 'article_id'), articleIdRescue: null, ownCopyPlan: null, operatorBrief: null }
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
  // ENG-890 (RC2) — the operator's own draft, verbatim (carousel only). The SECOND producer is the
  // legacy executor in `agent-tools.ts`; both build the intent the same way.
  const operatorCopy = modality === 'carousel' ? readOperatorCopy(args.operator_copy) : undefined
  const targetWords = clampIntentInt(args.target_words, INTENT_BOUNDS.maxWords)
  // ENG-992 — short / standard / in-depth, for an article only: never on a `non_article` (a poem or
  // a caption has no article length). The SECOND producer of this intent mirrors it.
  const articleLength = modality === 'text' && args.text_kind !== 'non_article' && isArticleLength(args.article_length)
    ? args.article_length
    : undefined
  // QA-022: a count stated only in prose ("5-slide carousel") still wins over the preset default.
  // ENG-609 — the brand end card, from the flag OR the words (see the chat executor).
  const singleCardWords = modality === 'carousel' && descriptionAsksForSingleCard(description)
  // ENG-708 — a single picture is exactly one slide through the carousel painter, whatever the
  // model put in target_slides; nothing else about it is carousel-shaped (no end card, no count).
  const explicitSlides = modality === 'image'
    ? 1
    : clampIntentInt(args.target_slides, INTENT_BOUNDS.maxSlides)
  // An explicit one-slide count outranks the phrase: a model that says "single card" about a
  // one-image ask but sends target_slides 1 has told us the count it meant, and turning that
  // into a refusal only nudges it into the two-slide card the operator did not ask for.
  const endCard = modality === 'carousel'
    && (args.end_card === true || (singleCardWords && explicitSlides !== 1))
  const targetSlides = explicitSlides
    ?? (modality === 'carousel' ? extractSlideCountFromDescription(description) : undefined)
    ?? (endCard && singleCardWords ? 2 : undefined)
  const targetSeconds = clampIntentInt(args.target_seconds, INTENT_BOUNDS.maxSeconds)
  const textKind = modality === 'text' && isTextKind(args.text_kind)
    ? args.text_kind
    : undefined
  const carouselFidelityMode = isCarouselFidelityMode(args.carousel_fidelity_mode)
    ? args.carousel_fidelity_mode
    : undefined
  const carouselStyleMismatchAcknowledged = args.acknowledge_style_count_mismatch === true
  // ENG-891 — every carousel is painted; a real-photos ask places the photo's own pixels in a
  // painted PHOTO WINDOW (it used to render on the retired layered path).
  // ENG-856 — "no illustrations" rides a photo-placing policy (real_photos when none was named);
  // with illustrations_only it is refused as a contradiction.
  const { photoPolicy, noIllustrations } = modality === 'carousel'
    ? resolveCarouselPhotoAsk({
        photoPolicy: args.photo_policy,
        noIllustrations: args.no_illustrations,
        description,
        instructions,
      })
    : {}
  // ENG-757 B — photos the operator handed us to PLACE on the slides. Guard-checked against this
  // workspace now (a sibling workspace's path must never reach the run), refused loudly like a
  // rejected reference image, and stored as `{bucket}/{path}` for the renderer to re-check + sign.
  // ENG-979 — a logo the operator said is the logo for this piece: shown in place of the brand kit's
  // mark, never a slide photo and never a style reference (stripped from both lists).
  const operatorLogo = resolveOperatorLogo(args.logo_image, context.workspaceId, modality)
  // ENG-979 follow-up — "the logo on every slide": a corner logo where the style has no logo spot.
  const logoEverySlide = modality === 'carousel'
    ? resolveLogoEverySlide({ flag: args.logo_every_slide, description, instructions })
    : undefined
  const skipPictures = modality === 'text'
    ? resolveArticlePictureAsk({
        noPictures: args.no_pictures,
        description,
        instructions,
      }).skipPictures
    : undefined
  const operatorPhotos = withoutOperatorLogo(
    modality === 'carousel'
      ? resolveOperatorSlidePhotos(args.slide_photos, context.workspaceId, photoPolicy)
      : undefined,
    operatorLogo,
  )
  const carouselRenderMethod = isCarouselRenderedModality(modality)
    ? carouselRenderMethodForPhotoPolicy(photoPolicy, Boolean(operatorPhotos))
    : undefined
  // ENG-708 — a Graphic's shape (`graphic-canvas.ts` turns it into the painted canvas).
  const aspectRatio = modality === 'image'
    ? (isGraphicAspectRatio(args.aspect_ratio) ? args.aspect_ratio : DEFAULT_GRAPHIC_ASPECT_RATIO)
    : undefined

  if (
    modality === 'carousel'
    && carouselFidelityMode === 'brand_adapted'
    && !carouselStyleMismatchAcknowledged
  ) {
    throw new Error(
      'Brand-adapted carousel counts require explicit operator acknowledgement. Explain that slides beyond the selected reference are extrapolated and will not match it position-for-position, then retry with acknowledge_style_count_mismatch: true only if the operator agrees.',
    )
  }

  if (endCard && targetSlides !== undefined && targetSlides < 2) {
    throw new Error(
      'end_card needs at least 2 slides: a single card is target_slides 2 (the card, then the brand end card). For a one-slide post, omit end_card.',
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
    if (!formatSpecId && modality === 'image') {
      // ENG-708 — never fall through to "the first active graphic spec": alphabetically that is
      // `Carousel 10`, and a Graphic quietly anchored there would carry the wrong badge, no posting
      // options and a ten-slide contract. A missing preset is a deployment fault, said out loud.
      throw new Error(
        'The Graphic format preset is not available in this environment, so a single picture cannot be produced right now. Tell the operator plainly; do not retry as a carousel or any other modality.',
      )
    }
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
      ...(articleLength ? { articleLength } : {}),
      ...(skipPictures ? { skipPictures: true as const } : {}),
      ...(targetSlides ? { slides: targetSlides } : {}),
      ...(modality === 'carousel' && carouselFidelityMode ? { carouselFidelityMode } : {}),
      ...(modality === 'carousel' && carouselStyleMismatchAcknowledged
        ? { carouselStyleMismatchAcknowledged: true }
        : {}),
      ...(endCard ? { endCard: true as const } : {}),
      ...(carouselRenderMethod ? { carouselRenderMethod } : {}),
      ...(photoPolicy ? { photoPolicy } : {}),
      ...(noIllustrations ? { noIllustrations } : {}),
      ...(operatorPhotos ? { operatorPhotos } : {}),
      ...(operatorLogo ? { operatorLogo } : {}),
      ...(logoEverySlide ? { logoEverySlide } : {}),
      ...(operatorCopy ? { operatorCopy } : {}),
      ...(aspectRatio ? { aspectRatio } : {}),
      ...(targetSeconds ? { seconds: targetSeconds } : {}),
    }
  }

  let adHocReferences: string[] | undefined
  if (Array.isArray(args.reference_images) && args.reference_images.length > 0) {
    const checked = resolveWorkspaceReferences(
      args.reference_images.filter((value): value is string => typeof value === 'string').slice(0, 6),
      context.workspaceId,
    )
    if (!checked.ok) {
      // Name the offending path and FORBID the silent retry.
      //
      // The bare "Reference image is not owned by this workspace." said neither. On prod
      // 2026-08-30 the model read that, dropped `reference_images`, regenerated, and told the
      // operator the piece was in the style they asked for — it was not. That is the same failure
      // as a run that looks successful while citing a source it never read: the operator cannot
      // see that their reference was discarded.
      //
      // So the message states the remedy (attach it again) and rules out the one thing the model
      // must not do. The local executor already named the path; only the durable path — the one
      // production actually takes — did not.
      throw new Error(referenceImageRefusal(checked.bad))
    }
    // ENG-979 — the operator's logo is shown on the slides, never used to steer their look.
    adHocReferences = withoutOperatorLogo(checked.refs.map((reference) => `${reference.bucket}/${reference.path}`), operatorLogo)
  }

  // ENG-1893 — "in the style of <Instagram carousel>": the one-off style set `read_image_url` saved
  // from that example. Checked against THIS workspace's sets before the run exists; the piece then
  // paints in it as in any set (photo desk on, brand colours) and is not reference-led.
  const exampleStyleSetId = canQuery
    ? await exampleStyleSetFromArgs(client, context.workspaceId, stringArg(args, 'style_example_set_id'), modality, context.task?.id ?? null)
    : undefined
  // The example IS the style set: the run is not also reference-led (the photo desk stays on).
  if (exampleStyleSetId) adHocReferences = undefined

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
    const { data: workspace, error: workspaceError } = await client
      .from('client_workspaces')
      .select('content_language, content_languages')
      .eq('id', context.workspaceId)
      .maybeSingle()

    // A failed read is NOT an empty language menu. Discarding the error and passing `{}` to the
    // resolver collapses `allowedLanguages` to `['en']`, so an operator legitimately asking for a
    // Malay piece on a Malay-menu client was told "Malay is not in this client's language menu" and
    // sent to change a setting that was already correct. Report the read failure as a read failure.
    if (workspaceError || !workspace) {
      throw new Error(
        "Could not read this client's language settings, so the language for this piece cannot be "
        + 'decided. Nothing was generated. Tell the operator the read failed and offer to retry — '
        + 'do NOT tell them to change their language settings.',
      )
    }

    const resolved = resolveGenerationLanguage({
      origin: 'chat',
      workspace: workspace as { content_language?: string | null; content_languages?: string[] | null },
      requested: typeof args.language === 'string' ? args.language : null,
    })
    if (!resolved.ok) throw new Error(resolved.error)
    language = resolved.language
  }

  // ENG-893 — the own-copy grounding row, only now that every free validation has passed, so a
  // refused call mints nothing; idempotent, so a retried prepare reuses the row it already made.
  let articleNewsId = article.articleNewsId
  if (article.ownCopyPlan) {
    const persisted = await persistOwnCopyArticle(client, article.ownCopyPlan)
    if (!persisted.ok) throw new PrepareRunReadError(persisted.message)
    articleNewsId = persisted.articleNewsId
  }

  return {
    publisherId: context.actorUserId,
    lensId,
    formatSpecId,
    formatIntent,
    articleNewsId,
    // ENG-893 — read once by the own-copy check; prepare does not read it again.
    ...(article.operatorBrief ? { operatorBrief: article.operatorBrief } : {}),
    // ENG-1528 — the idea this request was decided from; a client-idea row prepares only for it.
    ...(clientIdeaItemIdOf(article.ownCopyPlan) ? { clientIdeaItemId: clientIdeaItemIdOf(article.ownCopyPlan) } : {}),
    clientWorkspaceId: context.workspaceId,
    conversationId: context.task.conversationId ?? undefined,
    // ENG-534 — the task-grained pointer from this turn to the piece it is about to make, stamped
    // onto `runs.metadata.agent_task_id`. The conversation id beside it CANNOT do this job: a
    // conversation holds many turns and one turn can generate more than once, so it answers "which
    // chat" and never "which turn". The daily routine's settlement watch has to know which turn's
    // output to enforce a format on and stamp an approval onto.
    //
    // ⚠ The SECOND producer is `runFullPipeline` in `src/lib/agent/agent-tools.ts`. Both must pass
    // it or the piece is untraceable from whichever path was missed.
    agentTaskId: context.task.id,
    // ENG-1547 — the set the operator named. The server matches it; the argument is not the choice.
    ...(stringArg(args, 'style_set') ? { requestedStyleSet: stringArg(args, 'style_set') } : {}),
    ...(exampleStyleSetId ? { exampleStyleSetId } : {}),
    adHocReferences,
    language,
    client,
    context,
    articleIdRescue: article.articleIdRescue,
  }
}

/** ENG-334/389 — read rescue from prepare checkpoint; validates reason (incl. conversation_carry). */
function readArticleIdRescue(checkpoint: Record<string, unknown> | null): ArticleIdRescue | null {
  const raw = checkpoint?.articleIdRescue
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  const articleId = typeof value.articleId === 'string' ? value.articleId : ''
  const reason = typeof value.reason === 'string'
    && (ARTICLE_ID_RESCUE_REASONS as readonly string[]).includes(value.reason)
    ? value.reason as ArticleIdRescue['reason']
    : null
  if (!articleId || !reason) return null
  return {
    reason,
    suppliedArticleId: typeof value.suppliedArticleId === 'string' ? value.suppliedArticleId : null,
    articleId,
  }
}

async function priorArticleIdRescue(
  context: AgentEffectHandlerContext,
): Promise<ArticleIdRescue | null> {
  try {
    return readArticleIdRescue(await context.effects.getPriorCheckpoint('prepare'))
  } catch {
    return null
  }
}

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

/**
 * ENG-1002 — a chat change made a new version of a piece: record which turn, so the piece screen can
 * link back to the chat that made the version on screen and that chat's reply can open the piece.
 * Keyed by the version, so a replayed effect writes nothing new. Best effort: the version exists
 * whatever happens here, and a lost record only means one link is missing.
 */
async function recordPieceVersion(
  context: AgentEffectHandlerContext,
  contentOutputId: string,
  variantId: string,
): Promise<void> {
  const toolCallId = context.command.toolCallId || undefined
  await appendTaskEvent({
    taskId: context.task.id,
    workspaceId: context.workspaceId,
    eventKey: `${context.task.id}:piece-version:${variantId}`,
    eventType: PIECE_VERSION_MADE_EVENT,
    ...(toolCallId ? { toolCallId } : {}),
    effectId: context.effect.id,
    metadata: {
      taskId: context.task.id,
      toolName: context.command.toolName,
      ...(toolCallId ? { toolCallId } : {}),
      contentOutputId,
      variantId,
    },
  }).catch((error) => {
    console.error('[content effect] piece version event persistence failed:', error)
  })
}

export function createContentEffectHandlers(
  capabilities: ContentEffectCapabilities,
): Partial<Record<'generate_full_pipeline' | 'edit_carousel_image' | 'resolve_no_photo_slides' | 'change_carousel_slides' | 'decompose_carousel_image' | 'research_topic' | 'review_content', AgentEffectHandler>> {
  return {
    async generate_full_pipeline(context) {
      const client = serviceClientFromContext(context)
      switch (context.operationKey) {
      case 'prepare': {
        // ENG-334 — rescue fires inside prepare; no checkpoint to read it from on failure.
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
          run: async () => {
            const runId = requirePrior(generated, 'runId')
            const contentOutputId = requirePrior(generated, 'contentOutputId')
            // ENG-616 — the render's honest deadline is this operation's lease (see the executor);
            // the slide plan is sized on what is left of it.
            const deadlineAt = context.operation.deadlineAt
            try {
              return await capabilities.renderCarousel({
                runId,
                publisherId: context.actorUserId,
                client,
                contentOutputId,
                context,
                ...(deadlineAt === undefined ? {} : { deadlineAt }),
              })
            } catch (error) {
              // The draft already exists at this stage. Settle this carousel-only operation as a
              // failed render checkpoint so the agent can recover from the saved output instead of
              // retrying the full pipeline and creating a duplicate draft.
              return failedCarouselRenderAfterDraft({
                runId,
                contentOutputId,
                error,
                // ENG-708 — a Graphic never sends target_slides; it is one picture.
                expectedCount: normalizeModality(context.command.args) === 'image'
                  ? 1
                  : context.command.args.target_slides,
              })
            }
          },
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
            deadlineAt: context.operation.deadlineAt,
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
        // ENG-1144 — the finished piece is charged to whoever pays for the workspace, once per run.
        await chargePieceAtFinalize(client, context, requirePrior(generated, 'runId'), requirePrior(generated, 'contentOutputId'), final.result)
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
        const rawLibraryId = stringArg(context.command.args, 'from_library_article_id')
        const fromLibraryArticleId = rawLibraryId.trim().length > 0 ? rawLibraryId.trim() : undefined
        const postureArg = stringArg(context.command.args, 'research_posture')
        const explicitPosture = postureArg === 'evergreen' || postureArg === 'current_news'
          ? postureArg
          : undefined
        const widenArg = stringArg(context.command.args, 'widen_search')
        const widenSearch = widenArg in WIDEN_TOKEN_DAYS ? widenArg as WidenToken : undefined
        // ENG-890 follow-up — the inline twin passes the same array; the engine cleans it.
        const backgroundTopics = Array.isArray(context.command.args.background_topics)
          ? context.command.args.background_topics.map(String)
          : undefined
        return await runCheckpointed(context, {
          run: async () => await capabilities.research({
            topic,
            sourceUrls,
            fromLibraryArticleId,
            explicitPosture,
            widenSearch,
            ...(backgroundTopics ? { backgroundTopics } : {}),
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
          // ENG-775 — same optional pass-through as `searchFillTarget`.
          pinnedCount: typeof research.pinnedCount === 'number' ? research.pinnedCount : undefined,
          // ENG-578 — THREADED, not re-derived. `persistArticle` already knew how to emit
          // `unverified_reason` (ENG-568) and was never handed one on this path: the field was
          // written onto the `research` checkpoint and then simply not read back out here, so the
          // durable runtime — the one that serves live chat — still told nobody that a piece cannot
          // be published. Optional on the way through for the same reason `recency` is: a checkpoint
          // written before the field existed must still persist its article rather than throw.
          backgroundNotResearched: parseBackgroundNotResearched(research.backgroundNotResearched),
          replacedArticle: parseReplacedArticle(research.replacedArticle),
          unverifiedReason: typeof research.unverifiedReason === 'string'
            && research.unverifiedReason.trim().length > 0
            ? research.unverifiedReason
            : undefined,
          client,
          context,
        })
        // ENG-1144 — research asked for on its own is 23 cents, charged to whoever pays for the
        // workspace once the article is saved (given back if a piece is later made from it).
        await chargeStandaloneResearch(client, {
          workspaceId: context.workspaceId,
          actorUserId: context.actorUserId,
          taskId: context.task?.id ?? null,
          articleId: requirePrior(research, 'articleId'),
        }).then((charge) => {
          if (charge.status === 'error') console.error('[content] research charge failed:', charge.message)
        }).catch((error) => console.error('[content] research charge threw:', error))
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
        // A wrong output/variant pair, and a deck that is not the current 4:5 frame, are
        // validation refusals: check them BEFORE the submission starts so the ledger records
        // `failed`, not `indeterminate`, and the model gets the sentence instead of a retry.
        const variant = await resolveEditableCarouselVariant(client, {
          workspaceId: context.workspaceId,
          contentOutputId: stringArg(args, 'content_output_id'),
          sourceVariantId: stringArg(args, 'variant_id'),
        })
        const frameRefusal = await carouselEditFrameRefusal(variant)
        if (frameRefusal) {
          throw new AgentEffectExecutorError('EXECUTION_FAILED', 422, undefined, frameRefusal)
        }
        // ENG-2447 (Dhoni: 7 painted edits in 2 h 10 min) — the image editor only paints: an ask for a REAL photo is
        // searched for, never painted. Refused before any spend, with the call to make instead.
        if (asksForRealPhoto(stringArg(args, 'instruction'))) {
          throw new AgentEffectExecutorError('EXECUTION_FAILED', 422, undefined,
            `That asks for a real photo, and edit_carousel_image only paints. Call change_carousel_slides (action "redo", slides [${Number(args.slide_number)}]) with search_again true, real_photo_only true and photo_subject naming what the photo must show: it searches for a real photo and says so if none passes. Nothing was changed.`)
        }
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

    // ENG-917 — the operator's answer for the text-only slides, on those slides only. The executor has
    // already re-authorized the human actor and the workspace's tool policy. The choice is checked
    // BEFORE any spend (a wrong slide or render is a definite refusal); only the artwork repaint is a
    // paid submission, so a failure after it starts is settled `indeterminate`, never retried blind.
    async resolve_no_photo_slides(context) {
      const client = serviceClientFromContext(context)
      const args = context.command.args
      const contentOutputId = stringArg(args, 'content_output_id')
      // ENG-917 (staging) — optional: absent (or the nil UUID), the piece's selected render.
      const variantId = givenVariantId(args.variant_id)
      const slides = Array.isArray(args.slides) ? args.slides.map(Number) : []
      const choice: NoPhotoSlideChoice = stringArg(args, 'choice') === 'artwork' ? 'artwork' : 'text_only'
      // ENG-917 (review round 2) — the claim's owner is this effect: stable across its replays, so a
      // replay after a crash between the claim and the submission takes its own claim again.
      const move = capabilities.moveNoPhotoClaim
        ?? ((input) => (input.to === 'submitting'
          ? markNoPhotoClaimSubmitting(input.client, input.target, input.context.effect.id)
          : input.to === 'submitted'
            ? markNoPhotoClaimSubmitted(input.client, input.target, input.context.effect.id)
            : markNoPhotoClaimUnresolved(input.client, input.target, input.context.effect.id)))
      let submitted: NoPhotoSlidesTarget | null = null
      try {
        const check = capabilities.checkNoPhotoSlides
          ?? ((input) => checkNoPhotoSlidesChoice(input.client, { workspaceId: input.context.workspaceId, contentOutputId: input.contentOutputId, variantId: input.variantId, slides: input.slides, choice: input.choice, owner: input.context.effect.id }))
        const target = await check({ client, context, contentOutputId, variantId, slides, choice })
        // ENG-917 (review rounds 1, 2) — before anything is spent. A refused claim is a definite failure.
        const claim = capabilities.claimNoPhotoSlides
          ?? (async (input) => {
            await claimNoPhotoSlidesChoice(input.client, input.target, { workspaceId: input.context.workspaceId, actorUserId: input.context.actorUserId, owner: input.context.effect.id })
          })
        await claim({ client, context, target })
        if (target.choice === 'artwork') {
          // Review round 3 — still this effect's claim, checked in one owner-checked write BEFORE the
          // submission: a stale owner whose claim was taken over is refused here, nothing spent.
          await move({ client, context, target, to: 'submitting' })
          await context.effects.beginSubmission()
          submitted = target
          // From here the claim never expires: only its settlement (or a person) releases it.
          await move({ client, context, target, to: 'submitted' })
        }
        const apply = capabilities.applyNoPhotoSlides
          ?? ((input) => applyNoPhotoSlidesChoice(input.client, input.target, {
            workspaceId: input.context.workspaceId,
            actorUserId: input.context.actorUserId,
            owner: input.context.effect.id,
            ...(input.deadlineAt === undefined ? {} : { deadlineAt: input.deadlineAt }),
          }))
        const deadlineAt = context.operation.deadlineAt
        const outcome = await apply({ client, context, target, ...(deadlineAt === undefined ? {} : { deadlineAt }) })
        const resultVariantId = outcome.status === 'recorded' ? undefined : outcome.variantId
        const data = {
          contentOutputId: target.contentOutputId,
          sourceVariantId: target.variantId,
          slides: target.slides,
          choice: target.choice,
          status: outcome.status,
          ...(resultVariantId ? { variantId: resultVariantId } : {}),
          ...(outcome.status === 'recorded' ? {} : { renderedCount: outcome.renderedCount, expectedCount: outcome.expectedCount }),
          note: outcome.note,
        }
        const result = { success: true, data }
        await context.effects.markSucceeded({
          contentOutputId: target.contentOutputId,
          sourceVariantId: target.variantId,
          status: outcome.status,
          ...(resultVariantId ? { resultVariantId } : {}),
        })
        await context.effects.finalize(result)
        if (resultVariantId) await recordPieceVersion(context, target.contentOutputId, resultVariantId)
        return { state: 'succeeded', result }
      } catch (error) {
        // After the submission began the repaint's outcome is unknown (the ledger settles it
        // `indeterminate`): the slides stay locked and the render's review note says so. Best effort —
        // the claim itself (`submitted`) already holds them and the chat already explains it.
        if (submitted) await move({ client, context, target: submitted, to: 'unresolved' }).catch(() => undefined)
        await context.effects.markFailed(error)
        throw error
      }
    },

    // ENG-976 + ENG-453 — add slides to, or redo slides of, a painted carousel. The executor has already
    // re-authorized the human actor and the workspace's tool policy. Every check (and an add's copy
    // checks, the lesson judge among them) runs BEFORE the submission, so a refusal is definite and
    // nothing is painted; once the paint has begun, a failure is settled `indeterminate` by the ledger,
    // never retried blind. A render that ends but cannot be applied leaves the piece as it was.
    async change_carousel_slides(context) {
      const client = serviceClientFromContext(context)
      // Review round 2 — the render this change holds, until the paint takes it over (and lets it go).
      let held: CarouselSlideChangeTarget | null = null
      try {
        const request: CarouselSlideChangeRequest = {
          // The render's hold is this effect's: stable across its replays.
          ...carouselSlideChangeRequest(context.command.args, context.workspaceId, context.effect.id),
          ...(context.operation.deadlineAt === undefined ? {} : { deadlineAt: context.operation.deadlineAt }),
        }
        const prepare = capabilities.prepareSlideChange ?? ((input) => prepareCarouselSlideChange(input.client, input.request))
        const target = await prepare({ client, request })
        held = target
        await context.effects.beginSubmission()
        const apply = capabilities.applySlideChange
          ?? ((input) => applyCarouselSlideChange(input.client, input.target, {
            actorUserId: input.context.actorUserId,
            ...(input.deadlineAt === undefined ? {} : { deadlineAt: input.deadlineAt }),
          }))
        const deadlineAt = context.operation.deadlineAt
        held = null
        const outcome = await apply({ client, context, target, ...(deadlineAt === undefined ? {} : { deadlineAt }) })
        const result = { success: true, data: carouselSlideChangeResultData(target, outcome) }
        await context.effects.markSucceeded({
          contentOutputId: target.contentOutputId,
          sourceVariantId: target.sourceVariantId,
          action: target.action,
          status: outcome.status,
          ...(outcome.variantId ? { resultVariantId: outcome.variantId } : {}),
        })
        await context.effects.finalize(result)
        if (outcome.variantId) await recordPieceVersion(context, target.contentOutputId, outcome.variantId)
        return { state: 'succeeded', result }
      } catch (error) {
        if (held) await releaseCarouselSlideChange(client, held)
        await context.effects.markFailed(error)
        throw error
      }
    },

    async decompose_carousel_image(context) {
      const client = serviceClientFromContext(context)
      const args = context.command.args
      try {
        await context.effects.beginSubmission()
        const queued = await capabilities.decomposeCarouselImage({
          contentOutputId: stringArg(args, 'content_output_id'),
          sourceVariantId: stringArg(args, 'variant_id'),
          slideNumber: Number(args.slide_number),
          prompt: stringArg(args, 'prompt') || undefined,
          size: (stringArg(args, 'size') || 'auto') as SeedreamLayerJobSize,
          client,
          context,
        })
        await context.effects.markSucceeded(queued.checkpoint)
        await context.effects.finalize(queued.result)
        return { state: 'succeeded', result: queued.result }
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
      const reason = stringArg(context.command.args, 'reason')
      if (action === 'reject' && reason) {
        await capabilities.learnFromRejection?.({
          contentOutputId: stringArg(context.command.args, 'content_output_id'),
          reason,
          client,
          context,
        }).catch(() => undefined)
      }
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
      // U3/R25 — load lens at use site; checkpointing ~19k chars of lensMarkdown is worse than one read.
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
          isCarousel: input.isCarousel
            ?? isCarouselRenderedModality(normalizeModality(input.context.command.args)),
          // ENG-917 — the same "unattended" as the `ask_operator` refusal (`triggerType !== 'chat'`):
          // a run that cannot ask gets artwork on its "no illustrations" slides with no photo.
          unattended: (input.context.task.triggerType ?? 'chat') !== 'chat',
        })
        if (result.qa) {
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
      // ENG-548 — `constraint_receipt` is selected in a SECOND, TOLERATED read, not added to the
      // select below.
      //
      // Adding it there was the first attempt and it is a trap: only `data` is destructured, so a
      // PostgREST "column does not exist" (merge-then-apply, the order R14/KTD4 says this code must
      // survive) yields `output = null` SILENTLY — the title and format degrade to
      // 'Article'/'Content' and every honesty marker derived from the row vanishes.
      //
      // An observability column must not be able to do that. Its own read fails on its own.
      const { data: output } = await input.client
        .from('content_outputs')
        // ENG-267 — `client_workspaces(agent_config)` is deliberately NOT selected: its only reader
        // was the auto-approve threshold, which no longer exists. `carousel_copy` is ENG-197's.
        // ENG-859 — `hero_image` rides the main select: it is a long-standing column, not a
        // hand-applied one, so it cannot trip the missing-column trap described above.
        // ENG-893 — `content_class` is long-standing (July), so it rides the main select too.
        // ENG-1003 — so is `sources` (July, ENG provenance): the stored list the claim check reads.
        .select('content, carousel_copy, review_status, hero_image, content_class, sources, runs(status, metadata, news(title), format_specs(spec_name))')
        .eq('id', input.contentOutputId)
        .eq('is_current', true)
        .single()
      const outputRecord = output as Record<string, unknown> | null

      // `.single()`, matching every other read in this handler: the row was just written, so it
      // exists, and any error is tolerated below rather than thrown.
      const receiptRead = await input.client
        .from('content_outputs')
        .select('constraint_receipt')
        .eq('id', input.contentOutputId)
        .single()
      if (receiptRead.error) {
        // Never fatal, and never silent: the notice is missing, the article is not.
        console.warn('[content.finalize] constraint receipt unreadable — no length-override notice', {
          contentOutputId: input.contentOutputId,
          error: receiptRead.error.message,
        })
      }
      const storedReceipt = (receiptRead.data as { constraint_receipt?: unknown } | null)?.constraint_receipt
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
      let qaSummary: CarouselQaSummary | undefined
      try {
        const renderCheckpoint = await input.context.effects.getPriorCheckpoint('render-carousel')
        const checkpointQa = renderCheckpoint.qa
        if (checkpointQa) {
          // ENG-526 — the THIRD spelling of this projection, and the one PR #791 missed. Parsing
          // `carouselQaSummarySchema` directly here skipped the version guard the other two got,
          // so a checkpoint stamped with a version we do not understand would have been read under
          // v1 semantics instead of refused.
          qaSummary = readCarouselQaSummary(checkpointQa) ?? undefined
        }
      } catch {
        // Unit-test stubs omit `effects`; fall through to carousel_copy / synthetic paths.
      }
      if (!qaSummary) {
        const carouselQa = readCarouselQaFromCarouselCopy(carouselCopy)
        qaSummary = carouselQa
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
      }
      await input.client
        .from('content_outputs')
        .update({ review_status: 'pending_review' })
        .eq('id', input.contentOutputId)
      // ENG-708 — the selected render variant's id, so a follow-up "make the arrows bigger" can
      // reach edit_carousel_image without a read tool the model does not have. Best effort: a
      // piece with no selected variant (text, audio, a failed render) simply omits it.
      let selectedVariantId: string | undefined
      // ENG-917 — the selected render's per-slide record, for the text-only slides the chat must ask about.
      let selectedRenderMetadata: unknown
      if (hasCarousel) {
        try {
          const { data: selected } = await input.client
            .from('content_render_variants')
            .select('id,render_metadata')
            .eq('content_output_id', input.contentOutputId)
            .eq('is_selected', true)
            .maybeSingle()
          if (typeof selected?.id === 'string') selectedVariantId = selected.id
          selectedRenderMetadata = (selected as { render_metadata?: unknown } | null)?.render_metadata
        } catch {
          // Unit-test doubles model only the tables their test names; the id is optional.
        }
      }
      const news = Array.isArray(runRecord.news) ? runRecord.news[0] : runRecord.news
      const title = news && typeof news === 'object'
        ? (news as Record<string, unknown>).title
        : undefined
      return {
        checkpoint: {
          runId: input.runId,
          contentOutputId: input.contentOutputId,
        },
        result: {
          success: true,
          data: {
            runId: input.runId,
            contentOutputId: input.contentOutputId,
            ...(selectedVariantId ? { variantId: selectedVariantId } : {}),
            format: typeof formatName === 'string' ? formatName : 'Content',
            // ENG-267 — a constant now, not a decision (see the sibling site in agent-tools.ts).
            reviewStatus: 'pending_review' as const,
            article: typeof title === 'string' ? title : 'Article',
            gatedForApproval: false,
            // ENG-548 — live chat is external_effect → this finalize, so a notice wired only into
            // `executeGenerateFullPipeline` never reaches a chat user. That is exactly what
            // happened: the receipt recorded the override, the operator was told nothing, and the
            // smoke test caught it. This result has TWO producers which must emit the same shape.
            ...lengthOverrideFields(lengthOverrideFromReceipt(storedReceipt)),
            // ENG-992 — the length the operator chose, from the same stored receipt. Its own key.
            ...articleLengthFields(lengthChoiceFromReceipt(storedReceipt), finishedArticleWords(outputRecord?.content)),
            // ENG-859 — the article is returned before its pictures exist; say so as a field. The
            // SECOND producer of this shape (the first is `executeGenerateFullPipeline`).
            ...coverPictureFields(outputRecord?.hero_image),
            ...(carouselStyleContract ? { carouselStyleContract } : {}),
            ...(qaSummary ? { carouselQa: qaSummary } : {}),
            // ENG-917 — a chat-made "no illustrations" carousel's text-only slides: the chat names them
            // and asks the operator (never an unattended run: nobody to ask, and it paints artwork).
            ...noPhotoSlidesResultFields({
              // Unit-test stubs omit the task; a real finalize always has it.
              attended: (input.context.task?.triggerType ?? 'chat') === 'chat',
              variantId: selectedVariantId,
              renderMetadata: selectedRenderMetadata,
            }),
            // ENG-893 — made from the operator's own copy; the SECOND producer is the inline executor.
            ...ownCopyResultFields(outputRecord?.content_class, carouselCopy),
            // ENG-980 — the brand's own claims, labelled for the team; the SECOND producer is the inline executor.
            ...brandClaimResultFields(carouselCopy),
            // ENG-1003 — the saved caption and the stored sources; the SECOND producer is the inline executor.
            ...pieceCaptionSourcesFields({ carouselCopy, sources: outputRecord?.sources }),
            // ENG-1547 — a named set this brand does not have; the SECOND producer is the inline executor.
            // Unit-test stubs omit the command; a real finalize always has it.
            ...styleSetNoticeFields(stringArg(input.context.command?.args ?? {}, 'style_set'), runRecord.metadata, hasCarousel),
          },
        },
      }
    },
    async research(input) {
      const turnState = await loadAgentTurnState(
        input.client,
        input.context.task.id,
        input.context.workspaceId,
      )
      // ENG-893 — a research call that has STARTED backs nothing until it verifies: cleared, and saved,
      // before any exit below (a refusal, a throw), so an earlier verified research this turn never
      // backs the next draft. Only this field changes, and only when an earlier research had set it:
      // URLs and the outcome are untouched until the read, and a turn with nothing to clear is not written.
      if (turnState.research.latest?.articleId) {
        recordLatestResearch(turnState.research, null)
        await saveAgentTurnState(input.client, input.context.task.id, input.context.workspaceId, turnState)
      }
      // ENG-573 — the asked-URL refusal and the per-operator rate limit, BEFORE any outbound fetch
      // and before the posture's two lens reads, which a refused call would only throw away. Live
      // chat runs THIS handler, and for six months only the inline twin carried these guards.
      // Refused here means nothing was fetched, nothing was charged and no URL changed state, which
      // is why the refusal is thrown before the turn state is touched. The thrown text is what the
      // model reads, exactly as the inline executor's `{ success: false, error }` is.
      // "Unattended" here MUST agree with the `ask_operator` refusal in `agent-turn.ts`
      // (`triggerType !== 'chat'`): a turn that cannot ask must never be held to a refusal that
      // waits on an answer. Same polarity, same default ('chat', as `task-store.ts` writes it).
      // Neither guard applies to an unattended turn — see `researchTopicRefusal` for why. The
      // budget is counted in the database, not in this process: the first production turn after
      // #979 fanned six calls across instances and the per-process counter saw none of them. The
      // claim runs AFTER the asked check (a refused pin never spends a slot) and is keyed on the
      // tool call id (a durable replay of this call is not counted twice).
      const refusal = await researchTopicRefusal({
        sourceUrls: input.sourceUrls,
        userId: input.context.actorUserId,
        urls: turnState.urls,
        unattended: (input.context.task.triggerType ?? 'chat') !== 'chat',
        limiter: () => claimResearchCall(input.client, {
          taskId: input.context.task.id,
          toolCallId: input.context.command.toolCallId,
          effectId: input.context.effect.id,
        }),
      })
      if (refusal) throw new Error(refusal)
      // ENG-991 — a pinned link skips every date rule, so a scheduled run pins only its instruction's
      // own links (the turn tracks exactly those); one the model remembered or took from the library
      // would carry old news straight past the window.
      const unattended = (input.context.task.triggerType ?? 'chat') !== 'chat'
      const foreignLinks = unattended
        ? input.sourceUrls.filter((url) => trackedUrlState(turnState.urls, url) === undefined)
        : []
      if (foreignLinks.length > 0) {
        throw new Error(unattendedForeignLinkRefusal(foreignLinks, input.sourceUrls.length - foreignLinks.length))
      }
      // ENG-890 follow-up (PR #1247 review, round 2 finding 2, round 3 findings 4 and 12) — a background
      // part is honoured only when the operator's own words asked for it; a part GPT-6 Sol filled in
      // unasked is dropped, recorded, and reported in the result. Filler goes first, so a call with no
      // real part reads nothing. A failed read of their words is retried, never read as "they did not
      // ask" (ENG-893's rule).
      const guard = await runBackgroundGuard(input.client, input.backgroundTopics, {
        topic: input.topic,
        taskId: input.context.task.id,
        workspaceId: input.context.workspaceId,
        conversationId: input.context.task.conversationId,
        toolCallId: input.context.command.toolCallId,
      })
      if (guard.readFailed) {
        throw new AgentEffectExecutorError(
          'DATABASE_UNAVAILABLE',
          503,
          undefined,
          "The operator's messages could not be read to check the background parts; retry.",
        )
      }
      const backgroundTopics = guard.kept
      // ENG-1218 — "from this video only, no web search": the operator's own words, not the model,
      // decide that a call pinning their links runs no search. A failed read is retried, like above.
      const operatorLinks = (turnState.urls?.urls ?? []).map((entry) => entry.url)
      const sourcesOnly = await readPastedSourcesOnly(input.client, {
        sourceUrls: input.sourceUrls,
        operatorLinks,
        taskId: input.context.task.id,
        workspaceId: input.context.workspaceId,
        conversationId: input.context.task.conversationId,
      })
      if (sourcesOnly.readFailed) {
        throw new AgentEffectExecutorError(
          'DATABASE_UNAVAILABLE',
          503,
          undefined,
          "The operator's messages could not be read to check whether they ruled out a web search; retry.",
        )
      }
      if (sourcesOnly.pastedOnly && input.sourceUrls.length === 0) throw new Error(pastedLinksMissingRefusal(operatorLinks))
      // PR #1247 review, round 3 finding 14 — the article this turn's research made BEFORE this call.
      const earlierArticleId = turnState.research.articleId ?? null
      // ENG-991 — the model's "evergreen" would drop a scheduled run's window altogether, so on a
      // scheduled run only the workspace's approved posture (or an instruction asking for older
      // coverage) can make it evergreen.
      const explicitPosture = unattended
        && input.explicitPosture === 'evergreen'
        // ENG-1359 — nor on an Evergreen beat run: its window is the switch's year, never none.
        && (turnState.recency.olderCoverageAsked !== true || turnState.recency.evergreenBeat === true)
        ? undefined
        : input.explicitPosture
      const resolvedPosture = await resolveResearchPosture(
        input.client,
        input.context.workspaceId,
        explicitPosture,
      )
      // ENG-335 KTD10 — the workspace-approved posture resolution above is UNCHANGED; what changes is
      // that the operator's own time words override its answer for this turn. "The latest X" has to
      // work in an evergreen workspace, and posture must not be a way around a window the operator
      // asked for. The same override runs in the inline executor, from the same turn state.
      const detection = turnRecencyDetection(turnState.recency)
      const researchPosture = effectiveResearchPosture(detection, resolvedPosture)
      // ENG-1359 — an automation switched to "Evergreen beat" searches the past year, still strictly and
      // still for dated sources; its message tells the agent and the writers it is background, not news.
      const requestedWindowDays = evergreenBeatWindowDays({
        unattended,
        evergreenBeat: turnState.recency.evergreenBeat,
        timeWordsPresent: turnState.recency.timeWordsPresent,
        pinsLinks: input.sourceUrls.length > 0,
        resolvedDays: resolveWindowDays(detection, researchPosture),
      })
      // ENG-991 — a scheduled run (any trigger but chat, the same "unattended" as the guards above)
      // never looks past the window it resolved: the ladder's ceiling IS the window and no model widen
      // lifts it. Chat keeps the ENG-848 ladder, which discloses its climb to a person who reads it.
      // The inline producer has no trigger type and is never the live path, so it keeps chat's rule.
      // ENG-1359 — an evergreen run's year is always strict: an "older coverage" word in its brief must
      // not turn it into a ladder that climbs to no window at all.
      const evergreenRun = unattended && turnState.recency.evergreenBeat === true
      const strictWindowDays = unattendedStrictWindowDays({
        unattended,
        requestedDays: requestedWindowDays,
        olderCoverageAsked: turnState.recency.olderCoverageAsked === true && !evergreenRun,
        pinsLinks: input.sourceUrls.length > 0,
      })
      // ENG-848 — the model only PROPOSES `widen_search`; the server decides from the turn's own
      // record (did the operator ask for older coverage, did an earlier search come back thin). The
      // same guard runs in the inline producer. Every ignored widen is recorded, so it can be counted.
      const widenGuard = guardTurnWidenSearch(
        input.widenSearch,
        // ENG-1359 — an evergreen run's "older coverage" words never lift its strict year either.
        evergreenRun ? { ...turnState.recency, olderCoverageAsked: false } : turnState.recency,
        strictWindowDays !== null,
      )
      await recordIgnoredWiden(widenGuard, {
        taskId: input.context.task.id,
        workspaceId: input.context.workspaceId,
        toolCallId: input.context.command.toolCallId,
        timeWordsPresent: turnState.recency.timeWordsPresent,
      })
      // R4 — the SAME clamp the inline producer uses: `max(server, widenToken)`.
      const effectiveWindowDays = clampWindowDays(requestedWindowDays, widenGuard.widen)
      const now = new Date()
      const researchDeadlineAt = now.getTime() + researchDeadlineMs()
      const result = await researchTopicToArticle({
        topic: input.topic,
        userId: input.context.actorUserId,
        // ENG-442 — the durable twin of the inline producer's `workspaceId`. The two research paths
        // must scope reuse identically or the same ask caches differently depending on which runtime
        // served it.
        workspaceId: input.context.workspaceId,
        serviceClient: input.client,
        // ENG-1141 — the research's cost is charged to this agent task.
        attribution: { taskId: input.context.task.id },
        sourceUrls: input.sourceUrls,
        fromLibraryArticleId: input.fromLibraryArticleId,
        // ENG-890 follow-up — the durable twin of the inline producer's background parts.
        ...(backgroundTopics.length ? { backgroundTopics } : {}),
        // ENG-1218 — only the pasted links are read and cited: no corroboration search, no reuse.
        ...(sourcesOnly.pastedOnly ? { pastedSourcesOnly: true } : {}),
        posture: researchPosture,
        deadlineAt: researchDeadlineAt,
        recency: {
          requestedDays: requestedWindowDays,
          effectiveDays: effectiveWindowDays,
          timezone: turnState.recency.timezone,
          forcedNews: detection.timeWordsPresent,
          // ENG-848 — a model widen allowed past the operator's own window must be SAID.
          discloseLift: widenGuard.discloseLift,
          // ENG-848 — the engine's own ladder stops at a month when the operator's words set the
          // window (and did not ask for older coverage). Automation turns run this same handler.
          ladderCeilingDays: strictWindowDays ?? operatorWindowLadderCeiling({
            timeWordsPresent: detection.timeWordsPresent,
            requestedDays: requestedWindowDays,
            olderCoverageAsked: turnState.recency.olderCoverageAsked === true,
          }),
          ...(strictWindowDays !== null ? { strictWindow: true } : {}),
          now,
        },
        // ENG-568 — the DURABLE twin of the inline producer's reader. Both must supply one, or a
        // pasted video is citable in one runtime and refused in the other depending on which served
        // the turn. Keyed on the effect's own idempotency key, so a replay recomputes the same
        // per-video dedupe id and cannot double-charge.
        videoReader: createOperatorVideoReader({
          serviceClient: input.client,
          workspaceId: input.context.workspaceId,
          actorUserId: input.context.actorUserId,
          taskId: input.context.task.id,
          idempotencyKey: input.context.effect.providerIdempotencyKey,
          // The turn's shared video budget, the same field `watch_video` increments. `turnState` is
          // saved after this handler returns, so the increment persists for the rest of the turn.
          turnUrls: turnState.urls,
          // ENG-1929 — the same deadline: a watch still shrinking then is cancelled, not left running.
          deadlineAt: researchDeadlineAt,
        }),
        // ENG-792 — the same cache `read_social_post` fills; saved with `turnState` after this handler.
        threadCache: threadCacheFor(turnState.urls),
        // ENG-843 — the durable twin of the inline producer's ledger sink for a pinned X thread.
        costSink: {
          service: input.client,
          workspaceId: input.context.workspaceId,
          actorUserId: input.context.actorUserId,
        },
        // ENG-998 — the durable twin of the inline producer's second reader for a bot-walled page.
        blockedPageReader: createPastedLinkPageReader({
          service: input.client,
          workspaceId: input.context.workspaceId,
          actorUserId: input.context.actorUserId,
        }),
      })
      // ENG-848 — a thin result is what lets a LATER call this turn widen. Saved with the turn state
      // on both branches below.
      recordResearchThinness(turnState.recency, result.ok
        ? { ok: true, recency: result.article.recency, sourceQuality: result.article.source_quality }
        : { ok: false, reason: result.reason })
      if (!result.ok) {
        // ENG-714 — only a failure ABOUT the link marks it refused (the inline rule). An outage or a
        // no-survivors verdict is not a fact about the operator's link and used to be recorded as
        // "could not be read: <outage>".
        if (researchFailureRefusesUrls(result.reason)) {
          for (const url of input.sourceUrls) {
            markTurnUrl(turnState.urls, url, 'refused', result.error)
          }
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
      // ENG-176 U8 / ENG-568 — the DURABLE twin of the inline producer's rule, which this half was
      // missing entirely. A social-only or video-only cited set is `factual_unverified`, and the
      // agent MEDIA path (`generate_video`) reads this per-turn outcome rather than recomputing
      // from the persisted sources the way the text pipeline does. An unconditional 'factual' here
      // published "paste a video, now make me a reel about it" as VERIFIED FACT — exactly the gate
      // D10 exists to hold, bypassed on the surface where the operator is least likely to re-read
      // the sources, and this handler is the one that runs in live chat.
      //
      // 'factual' is sticky in reverse for the same reason it is sticky forward: an earlier,
      // properly corroborated research this turn must not be downgraded by a later social-only one,
      // because a media write may reuse the earlier `article_id`.
      const socialOnly = result.article.unverified_reason === 'social_only'
      if (result.article.sources.length > 0 && !socialOnly) turnState.research.outcome = 'factual'
      else if (turnState.research.outcome !== 'factual') turnState.research.outcome = 'unverified'
      // ENG-334 — the production half of the identity record (the local executor in `agent-tools.ts`
      // does the same beside its own outcome write). Only the ok path reaches here; every failure
      // branch above returns without a `news` row, so there is nothing to record and no rescue to
      // offer. Last successful research this turn wins (KD8).
      turnState.research.articleId = result.article.news_id
      // ENG-893 — what THIS research found, for the own-copy support (never sticky).
      recordLatestResearch(turnState.research, {
        articleId: result.article.news_id,
        verified: result.article.sources.length > 0 && !socialOnly,
      })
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
      const backgroundNotResearched = [...guard.notResearched, ...(result.article.background_not_researched ?? [])].slice(0, 10)
      const replacedArticle = await loadReplacedArticle(input.client, earlierArticleId, result.article.news_id)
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
        // ENG-775 — written here, read back in `persist_article`; declared on BOTH checkpoint schemas.
        pinnedCount: result.article.pinned_urls.length,
        ...(result.article.unverified_reason ? { unverifiedReason: result.article.unverified_reason } : {}),
        // ENG-890 follow-up (PR #1247 round 3) — declared on BOTH checkpoints; `persist_article` reports them.
        ...(backgroundNotResearched.length > 0 ? { backgroundNotResearched } : {}),
        ...(replacedArticle ? { replacedArticle } : {}),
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
          ...(input.pinnedCount === undefined ? {} : { pinnedCount: input.pinnedCount }),
          ...(input.unverifiedReason ? { unverifiedReason: input.unverifiedReason } : {}),
          ...(input.backgroundNotResearched?.length ? { backgroundNotResearched: input.backgroundNotResearched } : {}),
          ...(input.replacedArticle ? { replacedArticle: input.replacedArticle } : {}),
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
              ? sourceQualityFields(
                  input.sourceQuality,
                  input.searchFillTarget ?? MAX_CITED_SOURCES,
                  // ENG-775 — DURABLE/INLINE PARITY: the inline producer counts `pinned_urls`; here
                  // the count rides the checkpoint (a legacy replay has none → the old wording).
                  input.pinnedCount ?? 0,
                )
              : {}),
            // ENG-176 U8 / ENG-568 — DURABLE/INLINE PARITY. The inline producer has emitted this
            // since U8; this half never did, so on the runtime that actually serves live chat the
            // operator was never told a piece cannot be published, and the prompt rules that depend
            // on the field could not fire. Named exactly as the inline path names it, because both
            // contract layers already admit it and the UI already reads it.
            ...(input.unverifiedReason ? { unverified_reason: input.unverifiedReason } : {}),
            // ENG-890 follow-up (PR #1247 round 3) — DURABLE/INLINE PARITY: the same module the inline
            // producer emits, so the model is told what the article does not cover and what it replaced.
            ...backgroundNotResearchedFields(input.backgroundNotResearched),
            ...replacedResearchFields(input.replacedArticle),
          },
        },
      }
    },
    async review(input) {
      const nextStatus = input.action === 'approve' ? 'approved' : 'rejected'
      if (input.action === 'approve') {
        const { data: output, error } = await input.client
          .from('content_outputs')
          .select('carousel_copy, hero_image, content_class, content')
          .eq('id', input.contentOutputId)
          .single()
        if (error) throw new Error(`Could not verify carousel QA before approval: ${error.message}`)
        // ENG-1181 — a finished video is approved by a person, never by the agent.
        const videoRefused = agentVideoApprovalRefusal((output as { content?: unknown } | null)?.content)
        if (videoRefused) throw new Error(videoRefused)
        // ENG-893 — the same rule as the local executor: own copy with a claim no source backs is
        // approved by a person, never by an unattended turn.
        const ownCopyRefused = ownCopyApprovalRefusal((output as { content_class?: unknown } | null)?.content_class)
        if (ownCopyRefused) throw new Error(ownCopyRefused)
        // ENG-859 — the same wait as the human review route: not while the pictures are coming.
        const picturesWait = articlePicturesRefusal(output?.hero_image, 'approve')
        if (picturesWait) throw new Error(picturesWait)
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
    async learnFromRejection(input) {
      // Scoped to the effect's workspace (the piece is re-read under it); keyed on the rejection.
      await recordRejectionLearning({
        client: input.client,
        workspaceId: input.context.workspaceId,
        contentOutputId: input.contentOutputId,
        createdBy: input.context.actorUserId,
        rejectionReason: input.reason,
        refreshSheet: false,
      })
    },
    async editCarouselImage(input) {
      const edit = await queueCarouselSeedreamImageEdit({
        client: input.client,
        publisherId: input.context.actorUserId,
        workspaceId: input.context.workspaceId,
        contentOutputId: input.contentOutputId,
        sourceVariantId: input.sourceVariantId,
        slideNumber: input.slideNumber,
        instruction: input.instruction,
        selection: input.selection,
        protectedAreas: input.protectedAreas ?? [],
        requestKey: input.context.effect.id,
        taskId: input.context.task.id,
      })
      const data = {
        editId: edit.id,
        contentOutputId: input.contentOutputId,
        sourceVariantId: input.sourceVariantId,
        slideNumber: input.slideNumber,
        status: 'queued' as const,
        reservedCredits: 1 as const,
        model: 'seedream-pro' as const,
        note: 'The targeted edit is queued in the background. It is not ready yet.',
      }
      return {
        checkpoint: {
          editId: edit.id,
          contentOutputId: input.contentOutputId,
          sourceVariantId: input.sourceVariantId,
          slideNumber: input.slideNumber,
        },
        result: { success: true, data },
      }
    },
    async decomposeCarouselImage(input) {
      const job = await queueCarouselSlideLayerJob({
        client: input.client,
        publisherId: input.context.actorUserId,
        workspaceId: input.context.workspaceId,
        contentOutputId: input.contentOutputId,
        sourceVariantId: input.sourceVariantId,
        slideNumber: input.slideNumber,
        prompt: input.prompt,
        size: input.size,
        requestKey: input.context.effect.id,
        taskId: input.context.task.id,
      })
      const data = {
        decompositionId: job.id,
        contentOutputId: input.contentOutputId,
        sourceVariantId: input.sourceVariantId,
        slideNumber: input.slideNumber,
        status: job.status,
        size: job.size,
        reservedCredits: SEEDREAM_LAYER_MAX_RESERVED_CREDITS,
        note: describeSeedreamLayerJobStatus(job.status),
      }
      return {
        checkpoint: {
          decompositionId: job.id,
          contentOutputId: input.contentOutputId,
          sourceVariantId: input.sourceVariantId,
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
