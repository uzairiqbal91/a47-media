import { z } from 'zod'
import { backgroundNotResearchedSchema, replacedArticleSchema } from '@/lib/agent/research-result-notes'

import { recencyWindowReportSchema } from '@/lib/agent/recency-window-fields'
import { sourceQualityReportSchema } from '@/lib/agent/source-quality-fields'

import { ARTICLE_ID_RESCUE_REASONS } from '@/lib/agent/durable/message-store'
import type { AgentToolName } from './tool-registry-types'

const checkpointId = z.string().trim().min(1).max(500)
const checkpointIdList = z.array(checkpointId).max(100)
const researchPosture = z.enum(['evergreen', 'current_news'])
/**
 * ENG-578 — why this is a bounded STRING and not `z.enum(['social_only'])`.
 *
 * `social_only` is the only reason today. An enum would be tighter and would recreate the very bug
 * this field is being added to fix: the next reason anyone adds becomes an undeclared value that a
 * `.strict()` parse rejects, failing a paid operation whose work already succeeded. A checkpoint is
 * a durable identity record, not a place to re-litigate a vocabulary the publish gate already owns.
 */
const unverifiedReason = z.string().trim().min(1).max(200)
const carouselQaSummaryCheckpoint = z.object({
  status: z.enum(['rendering', 'pass', 'needs_review', 'failed', 'unknown']),
  renderedCount: z.number().int().min(0).max(30),
  expectedCount: z.number().int().min(0).max(30),
  reasonCodes: z.array(z.string().trim().min(1).max(100)).max(50),
  safeSummary: z.string().trim().min(1).max(1_000),
})

/**
 * Pipeline checkpoints keep a bounded identity set in the ledger. Handler returns from
 * `createDefaultContentPipelineOperations` also carry working payloads (`storyboardData`,
 * `contentData`, modality flags, …). Those fields must NOT live in the durable checkpoint —
 * but `.strict()` rejects them and leaves the operation unsettled (`INVALID_HANDLER_RESULT`),
 * which is exactly how research→content died after ENG-193 unblocked the fence (ENG-193).
 * Zod's default object parse strips unrecognized keys; that is the intended contract here.
 *
 * Keep this set in lockstep with the real orchestrator returns asserted by
 * `pipeline-checkpoint-contracts.test.ts`. The strip reporter treats these as expected
 * silence — anything else is the provider-leak class ENG-218 wants visible.
 */
export const INTENTIONAL_CHECKPOINT_STRIP_KEYS: ReadonlySet<string> = new Set([
  'storyboardData',
  'contentData',
  'gatedForApproval',
  'format',
  'isCarousel',
  'isAudio',
  'isGraphicQueued',
  // ENG-548/549 — the length-override notice. Carried on the operation output so the chat layer can
  // announce it, and DELIBERATELY not in the checkpoint: `finalize` re-reads it from the stored
  // receipt, which is the single source of truth. Undeclared, it logged "unexpected checkpoint
  // fields stripped … possible provider leak" on exactly the runs the feature exists to surface —
  // defeating the mechanism that keeps that warning meaningful.
  'lengthOverride',
  // ENG-992 — the length choice, `lengthOverride`'s sibling for the same reason: carried on the
  // content operation's output, re-read by `finalize` from the stored receipt.
  'lengthChoice',
  // ENG-549 review round 4 — `lengthOverride`'s sibling, and it was stripped for the same reason on
  // MORE runs: `pipeline.ts` emits it whenever a §15 verdict exists. Declaring one and not the other
  // left the warning firing on every enforced article, which is how a leak warning stops meaning
  // anything. `finalize` reads the verdict from the stored row, so neither belongs in a checkpoint.
  'guideline',
  //
  // ⚠ `note` was here for one round and is deliberately NOT. `lengthOverrideFields` does return a
  // `note` beside the object — but into the tool RESULT payload, which never passes through the
  // checkpoint projection that reports stripped keys. It was added because a fabricated fixture key
  // made the guard fail, i.e. to satisfy an invention. Declaring the most generic key name in the
  // codebase would have silenced the ENG-218 leak warning for `note` across every operation, for a
  // leak that cannot happen. A strip-list entry must name a key some operation really returns.
])

const pipelineCheckpoint = <T extends z.ZodRawShape>(shape: T) => z.object(shape)

/**
 * ENG-334 — the rescue that fired at `prepare`, carried on the durable checkpoint so `finalize`,
 * eight operations later, can disclose it to the model.
 *
 * DECLARED, not stripped: this schema's default parse deletes undeclared keys silently (see the
 * block above), so leaving it out would drop the correction between the two operations and leave the
 * model reporting a piece built from an article it never named. Optional so a run recorded before
 * this change replays unchanged.
 */
const articleIdRescueCheckpoint = z.object({
  reason: z.enum(ARTICLE_ID_RESCUE_REASONS),
  suppliedArticleId: checkpointId.nullable(),
  articleId: checkpointId,
})

const skippedArtifactCheckpoint = z.union([
  pipelineCheckpoint({
    runId: checkpointId,
    contentOutputId: checkpointId,
    artifactId: checkpointId,
  }),
  pipelineCheckpoint({
    runId: checkpointId,
    contentOutputId: checkpointId,
    skipped: z.literal(true),
  }),
])

const carouselArtifactCheckpoint = z.union([
  pipelineCheckpoint({
    runId: checkpointId,
    contentOutputId: checkpointId,
    artifactId: checkpointId,
    qa: carouselQaSummaryCheckpoint.optional(),
  }),
  pipelineCheckpoint({
    runId: checkpointId,
    contentOutputId: checkpointId,
    skipped: z.literal(true),
    qa: carouselQaSummaryCheckpoint.optional(),
  }),
])

export const TOOL_OPERATION_CHECKPOINT_SCHEMAS: Record<
  AgentToolName,
  Readonly<Record<string, z.ZodType<unknown>>>
> = {
  research_topic: {
    research: z.object({
      articleId: checkpointId,
      sourceIds: checkpointIdList,
      researchPosture: researchPosture.optional(),
      // ENG-335 — OPTIONAL for replay compatibility, exactly as `researchPosture` above it is: a
      // `research` checkpoint written before this field existed must still replay into
      // `persist_article`, or an in-flight turn dies on a field it never wrote. This schema is
      // `.strict()`, so the field ALSO has to be declared here in the same change that writes it.
      recency: recencyWindowReportSchema.optional(),
      // ENG-276 R11 — declared on BOTH checkpoints, following the `recency` precedent directly above:
      // `research` WRITES it and `persist_article` REBUILDS from it, and a field missing from either
      // strict schema is deleted between the two while the prompt keeps pointing at it.
      sourceQuality: sourceQualityReportSchema.optional(),
      /** The run's searched-slot target, carried so the replayed note can size "thin" correctly. */
      searchFillTarget: z.number().int().min(0).max(50).optional(),
      /** ENG-775 — how many pasted sources the run cited; the note counts them. Optional for replay. */
      pinnedCount: z.number().int().min(0).max(50).optional(),
      // ENG-578 — DECLARED HERE OR THE OPERATION DIES. `research` emits this whenever the cited set
      // is social-only, and this schema is `.strict()`: an undeclared key is not stripped, it is a
      // rejection (`INVALID_HANDLER_RESULT`) that fails an operation whose real work already
      // succeeded and was paid for. ENG-568 added the emit on both halves of the durable path and
      // added it to neither schema, so from that deploy EVERY piece sourced only to a pasted video
      // — the exact case ENG-568 exists to serve — killed its own turn. Measured in production
      // 2026-09-08: the article row was written at 22:33:48.15 and the operation was marked failed
      // 250ms later. This is the same trap the `recency` note above describes, sprung.
      unverifiedReason: unverifiedReason.optional(),
      // ENG-890 follow-up (PR #1247 round 3) — declared on BOTH checkpoints for the ENG-578 reason
      // above: `research` writes them, `persist_article` rebuilds the result from them.
      backgroundNotResearched: backgroundNotResearchedSchema.optional(),
      replacedArticle: replacedArticleSchema.optional(),
    }).strict(),
    persist_article: z.object({
      articleId: checkpointId,
      researchPosture: researchPosture.optional(),
      recency: recencyWindowReportSchema.optional(),
      sourceQuality: sourceQualityReportSchema.optional(),
      searchFillTarget: z.number().int().min(0).max(50).optional(),
      /** ENG-775 — the twin of the `research` field; `persistArticle` writes it onto its own checkpoint. */
      pinnedCount: z.number().int().min(0).max(50).optional(),
      /** ENG-578 — the twin of the field above; `persistArticle` writes it onto its own checkpoint. */
      unverifiedReason: unverifiedReason.optional(),
      /** ENG-890 follow-up — the twins of the `research` fields. */
      backgroundNotResearched: backgroundNotResearchedSchema.optional(),
      replacedArticle: replacedArticleSchema.optional(),
    }).strict(),
  },
  /**
   * ENG-482 — an inspection, exactly like `read_image_url` and `watch_video`: a PAID vendor read
   * that persists nothing. It gets a durable operation anyway, and for their reason rather than for
   * persistence — the charge is taken before the vendor call, so a replay that could not tell
   * whether the search already ran would charge the operator twice for one question.
   */
  scan_trending: {
    scan_social: z.object({ completed: z.literal(true) }).strict(),
  },
  /** ENG-577 — the same inspection shape, for the same charge-before-the-call reason. */
  read_social_account: {
    read_account_posts: z.object({ completed: z.literal(true) }).strict(),
  },
  search_articles: {},
  // ENG-775 — a free read with no operation, like search_articles.
  read_social_post: {},
  generate_full_pipeline: {
    prepare: pipelineCheckpoint({
      runId: checkpointId,
      articleIdRescue: articleIdRescueCheckpoint.optional(),
    }),
    'generate-angles': pipelineCheckpoint({
      runId: checkpointId,
      angleIds: checkpointIdList.min(1),
    }),
    'select-angle': pipelineCheckpoint({
      runId: checkpointId,
      selectedAngleId: checkpointId,
    }),
    'build-storyboard': pipelineCheckpoint({
      runId: checkpointId,
      storyboardId: checkpointId,
    }),
    'generate-content': pipelineCheckpoint({
      runId: checkpointId,
      contentOutputId: checkpointId,
    }),
    'run-compliance': pipelineCheckpoint({
      runId: checkpointId,
      contentOutputId: checkpointId,
      compliancePieceId: checkpointId.nullable(),
    }),
    'render-carousel': carouselArtifactCheckpoint,
    'synthesize-audio': skippedArtifactCheckpoint,
    finalize: pipelineCheckpoint({
      runId: checkpointId,
      contentOutputId: checkpointId,
    }),
  },
  edit_carousel_image: {
    edit_image: z.object({
      editId: checkpointId,
      contentOutputId: checkpointId,
      sourceVariantId: checkpointId,
      slideNumber: z.number().int().min(1).max(20),
    }).strict(),
  },
  resolve_no_photo_slides: {
    resolve: z.object({
      contentOutputId: checkpointId,
      sourceVariantId: checkpointId,
      status: z.enum(['recorded', 'rendered', 'failed']),
      resultVariantId: checkpointId.optional(),
    }).strict(),
  },
  change_carousel_slides: {
    change: z.object({
      contentOutputId: checkpointId,
      sourceVariantId: checkpointId,
      action: z.string().max(20),
      status: z.string().max(20),
      resultVariantId: checkpointId.optional(),
    }).strict(),
  },
  decompose_carousel_image: {
    queue_decomposition: z.object({
      decompositionId: checkpointId,
      contentOutputId: checkpointId,
      sourceVariantId: checkpointId,
      slideNumber: z.number().int().min(1).max(20),
    }).strict(),
  },
  get_carousel_layer_decompositions: {},
  get_workspace_status: {},
  // ENG-404 U8 — a pure read with no operationKeys, like get_workspace_status.
  get_writer_inputs: {},
  search_knowledge: {},
  review_content: {
    review_status: z.object({
      contentOutputId: checkpointId,
      newStatus: checkpointId,
    }).strict(),
  },
  list_content_feed: {},
  publish_content: Object.fromEntries(
    ['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x'].map((platform) => [
      platform,
      z.object({
        platform: z.literal(platform),
        status: z.enum(['published', 'already_published', 'skipped']),
        postId: checkpointId.nullish(),
      }).strict(),
    ]),
  ),
  get_video_assembly: {},
  reorder_video_scenes: {
    reorder: z.object({
      assemblyId: checkpointId,
      version: z.number().int().positive(),
    }).strict(),
  },
  render_video: {
    submit_render: z.object({ resourceId: checkpointId }).strict(),
    observe_render: z.object({ resourceId: checkpointId }).strict(),
  },
  generate_video: {
    route: z.object({
      route: z.enum(['multi_scene', 'single_scene']),
      decisionId: checkpointId,
    }).strict(),
    submit_generation: z.object({ resourceId: checkpointId }).strict(),
    observe_generation: z.object({ resourceId: checkpointId }).strict(),
  },
  resolve_partial_video: {
    retry_failed_scenes: z.object({
      contentOutputId: checkpointId,
      action: z.literal('retry_failed'),
    }).strict(),
    accept_partial_stitch: z.object({
      contentOutputId: checkpointId,
      action: z.literal('accept_partial'),
    }).strict(),
  },
  reframe_as_opinion: {},
  read_image_url: {
    analyze_image: z.object({ completed: z.literal(true) }).strict(),
  },
  read_attachment: {
    analyze_attachment: z.object({ completed: z.literal(true) }).strict(),
  },
  watch_video: {
    analyze_video: z.object({ completed: z.literal(true) }).strict(),
  },
  // ENG-1936 — an inspection's shape: charged first, settled once, the stills written by the handler.
  find_video_stills: {
    extract_stills: z.object({ completed: z.literal(true) }).strict(),
  },
  // ENG-1182 — charged, recorded and handed to the background; the reel is made there.
  make_reel: {
    start_reel: z.object({ completed: z.literal(true) }).strict(),
  },
  reel_status: {},
  make_slideshow: {
    start_slideshow: z.object({ completed: z.literal(true) }).strict(),
  },
  remember_desk_habit: {},
  // No operation keys: the wait is durable in the workflow, not in the effect ledger.
  ask_operator: {},
  complete_task: {},
}
