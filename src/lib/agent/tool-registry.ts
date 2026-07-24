import { z } from 'zod'
import {
  calculateAvatarCreditCost,
  MAX_AVATAR_DURATION_SECONDS,
  MAX_SCRIPT_CHARS,
} from '@/lib/ai/ai-avatar-models'
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'
import { MAX_SCENES, MAX_SCENE_SECONDS } from '@/lib/agent/video/constants'
import {
  READ_IMAGE_URL_CREDIT_COST,
  WATCH_VIDEO_CREDIT_COST,
} from '@/lib/agent/tool-costs'

export const EXPECTED_AGENT_TOOLS = [
  'research_topic',
  'search_articles',
  'generate_full_pipeline',
  'get_workspace_status',
  'review_content',
  'list_content_feed',
  'publish_content',
  'get_video_assembly',
  'reorder_video_scenes',
  'render_video',
  'generate_video',
  'generate_avatar',
  'get_avatar_status',
  'list_avatars',
  'delete_avatar',
  'resolve_partial_video',
  'reframe_as_opinion',
  'read_image_url',
  'watch_video',
  'complete_task',
] as const

export type AgentToolName = (typeof EXPECTED_AGENT_TOOLS)[number]
export type ToolExecutionClass =
  | 'read' | 'local_cas' | 'external_effect' | 'async_effect' | 'control'
export type ApprovalPolicy =
  | 'never' | 'publish_exact_action' | 'destructive_external' | 'accept_partial'
export type ToolRetryPolicy =
  | 'bounded_read' | 'proven_pre_submit_only' | 'observe_existing' | 'none'
export type ToolAvailability = 'default' | 'gated' | 'always'

export interface AgentEffectCheckpointContract {
  readonly schema: z.ZodType<unknown>
  readonly renderSafeCheckpoint: (checkpoint: unknown) => Record<string, unknown>
}

export interface AgentToolRegistration<I, O> {
  readonly name: AgentToolName
  readonly version: number
  readonly description: string
  readonly inputSchema: z.ZodType<I>
  readonly outputSchema: z.ZodType<O>
  readonly safeOutputSchema: z.ZodType<unknown>
  readonly executionClass: ToolExecutionClass
  readonly approval: ApprovalPolicy
  readonly availability: ToolAvailability
  readonly maxCredits: number
  readonly timeoutMs: number
  readonly retry: ToolRetryPolicy
  readonly operationKeys: readonly string[]
  readonly operationCheckpoints: Readonly<Record<string, AgentEffectCheckpointContract>>
  /** Empty unless recovery truly cannot rebuild the command from canonical domain rows. */
  readonly privateArgAllowedFields: readonly string[]
  readonly renderSafeResult: (output: O) => unknown
}

const id = (description: string) => z.string().trim().min(1).max(500).describe(description)
// @ai-sdk/workflow's AJV instance rejects unregistered JSON Schema formats.
// Keep equivalent validation while emitting only portable `pattern` rules.
const UUID_PATTERN = /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i
const workflowUuid = (description?: string) => {
  const schema = z.string().regex(UUID_PATTERN)
  return description ? schema.describe(description) : schema
}
const workflowHttpUrl = (description?: string) => {
  const schema = z.string().regex(/^https?:\/\/[^\s]+$/i)
  return description ? schema.describe(description) : schema
}
const checkpointId = z.string().trim().min(1).max(500)
const checkpointIdList = z.array(checkpointId).max(100)

const failureOutputSchema = z.object({
  success: z.literal(false),
  error: z.string().min(1).max(8_000),
  errorId: z.string().uuid().optional(),
})
const sourceOutputSchema = z.looseObject({
  url: z.string(),
  title: z.string().optional(),
  source_name: z.string().optional(),
})
const statusValue = z.union([z.string(), z.number(), z.boolean(), z.null()])
const looseStatusObject = z.record(z.string(), statusValue)

function outputSchema<D extends z.ZodTypeAny>(
  data: D,
  options?: { completed?: boolean },
): z.ZodType<unknown> {
  const success = z.object({
    success: z.literal(true),
    ...(options?.completed ? { completed: z.literal(true) } : {}),
    data,
  })
  return z.union([success, failureOutputSchema])
}

const TOOL_OUTPUT_SCHEMAS: Record<AgentToolName, z.ZodType<unknown>> = {
  research_topic: outputSchema(z.object({
    article_id: z.string(),
    title: z.string(),
    summary: z.string(),
    source_count: z.number().int().nonnegative(),
    sources: z.array(sourceOutputSchema),
  })),
  search_articles: outputSchema(z.object({
    articles: z.array(z.looseObject({
      id: z.string(),
      title: z.string(),
      summary: z.string().nullish(),
      date: z.string().nullish(),
    })),
    count: z.number().int().nonnegative(),
  })),
  generate_full_pipeline: outputSchema(z.object({
    runId: z.string(),
    format: z.string(),
    reviewStatus: z.string(),
    confidenceScore: z.number(),
    article: z.string(),
    gatedForApproval: z.boolean(),
  })),
  get_workspace_status: outputSchema(z.object({
    stats: looseStatusObject,
    recentContent: z.array(z.looseObject({
      id: z.string(),
      title: z.string(),
      format: z.string(),
      status: z.string(),
    })),
  })),
  review_content: outputSchema(z.object({
    contentOutputId: z.string(),
    action: z.enum(['approve', 'reject']),
    newStatus: z.string(),
    reason: z.string().nullable(),
  })),
  list_content_feed: outputSchema(z.object({
    items: z.array(z.looseObject({
      id: z.string(),
      title: z.string(),
      format: z.string(),
      status: z.string(),
    })),
    count: z.number().int().nonnegative(),
  })),
  publish_content: outputSchema(z.object({
    contentOutputId: z.string(),
    platforms: z.array(z.string()),
    status: z.string(),
  })),
  get_video_assembly: outputSchema(z.looseObject({
    id: z.string(),
    assemblyId: z.string(),
    version: z.number().int().positive(),
    title: z.string(),
    format: z.string(),
    videoUrl: z.string().nullable(),
    totalDuration: z.number().nonnegative(),
    sceneCount: z.number().int().nonnegative(),
    reviewStatus: z.string().nullable(),
    videoStatus: z.string().nullable(),
    videoStage: z.string().nullable(),
    assemblyState: z.string(),
    scenes: z.array(z.looseObject({
      index: z.number().int().nonnegative(),
      sceneId: z.string().uuid(),
    })),
    sceneDetails: z.array(z.looseObject({
      index: z.number().int().nonnegative(),
      sceneId: z.string().uuid(),
    })),
  })),
  reorder_video_scenes: outputSchema(z.object({
    assemblyId: z.string(),
    previousVersion: z.number().int().positive(),
    version: z.number().int().positive(),
    orderedSceneIds: z.array(z.string().uuid()),
  })),
  render_video: outputSchema(z.object({
    contentOutputId: z.string(),
    status: z.string(),
  })),
  generate_video: outputSchema(z.looseObject({
    route: z.enum(['multi_scene', 'avatar', 'single_scene']),
  })),
  generate_avatar: outputSchema(z.object({
    id: z.string(),
    status: z.string(),
  })),
  get_avatar_status: outputSchema(z.looseObject({
    id: z.string(),
    status: z.string(),
  })),
  list_avatars: outputSchema(z.object({
    avatars: z.array(z.looseObject({ id: z.string(), status: z.string() })),
    count: z.number().int().nonnegative(),
  })),
  delete_avatar: outputSchema(z.union([
    z.object({ id: z.string(), deleted: z.literal(true) }),
    z.object({ id: z.string(), status: z.string() }),
  ])),
  resolve_partial_video: outputSchema(z.looseObject({
    contentOutputId: z.string(),
    action: z.enum(['retry_failed', 'accept_partial']),
  })),
  reframe_as_opinion: outputSchema(z.object({
    reframed: z.literal(true),
    research_derived: z.literal(false),
    sources: z.array(sourceOutputSchema).max(0),
    instruction: z.string(),
  })),
  read_image_url: outputSchema(z.object({
    description: z.string(),
    url: z.string(),
    path: z.string(),
    bytes: z.number().int().nonnegative(),
    note: z.string(),
  })),
  watch_video: outputSchema(z.object({
    transcript: z.string(),
    breakdown: z.string(),
    source_url: z.string(),
    model: z.string(),
    note: z.string(),
  })),
  complete_task: outputSchema(z.object({ summary: z.string() }), { completed: true }),
}

type SafeShape = Readonly<{
  projection: z.ZodTypeAny
  strict: z.ZodTypeAny
}>

type SafeOutputContract = Readonly<{
  projectionSchema: z.ZodType<unknown>
  safeOutputSchema: z.ZodType<unknown>
}>

function safeValue(schema: z.ZodTypeAny): SafeShape {
  return { projection: schema, strict: schema }
}

function safeString(max: number, min = 0): SafeShape {
  return {
    projection: z.string().min(min).transform((value) => value.slice(0, max)),
    strict: z.string().min(min).max(max),
  }
}

function safeObject(fields: Readonly<Record<string, SafeShape>>): SafeShape {
  const projection: Record<string, z.ZodTypeAny> = {}
  const strict: Record<string, z.ZodTypeAny> = {}
  for (const [key, field] of Object.entries(fields)) {
    projection[key] = field.projection
    strict[key] = field.strict
  }
  return {
    projection: z.object(projection),
    strict: z.object(strict).strict(),
  }
}

function safeArray(item: SafeShape, max = 100): SafeShape {
  return {
    projection: z.array(item.projection).max(max),
    strict: z.array(item.strict).max(max),
  }
}

function safeOptional(item: SafeShape): SafeShape {
  return {
    projection: item.projection.optional(),
    strict: item.strict.optional(),
  }
}

function safeNullable(item: SafeShape): SafeShape {
  return {
    projection: item.projection.nullable(),
    strict: item.strict.nullable(),
  }
}

function safeNullish(item: SafeShape): SafeShape {
  return {
    projection: item.projection.nullish(),
    strict: item.strict.nullish(),
  }
}

function safeUnion(items: readonly SafeShape[]): SafeShape {
  const projection = items.map((item) => item.projection)
  const strict = items.map((item) => item.strict)
  return {
    projection: z.union(projection as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]),
    strict: z.union(strict as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]),
  }
}

function safeOutputContract(
  data: SafeShape,
  options?: { completed?: boolean },
): SafeOutputContract {
  const success = safeObject({
    success: safeValue(z.literal(true)),
    ...(options?.completed ? { completed: safeValue(z.literal(true)) } : {}),
    data,
  })
  const failure = safeObject({
    success: safeValue(z.literal(false)),
    error: safeString(8_000, 1),
    errorId: safeOptional(safeValue(z.string().uuid())),
  })
  return {
    projectionSchema: z.union([success.projection, failure.projection]),
    safeOutputSchema: z.union([success.strict, failure.strict]),
  }
}

const safeId = safeString(500, 1)
const safeStatus = safeString(500)
const safeShortText = safeString(1_000)
const safeText = safeString(8_000)
const safeUrl = safeString(4_000)
const safeCount = safeValue(z.number().int().nonnegative().max(1_000_000_000))
const safeNumber = safeValue(z.number().finite())
const safeBoolean = safeValue(z.boolean())
const safeUuid = safeValue(z.string().uuid())
const safeAvatarStatus = safeValue(z.enum([
  'pending',
  'processing',
  'downloading',
  'completed',
  'failed',
  'cancelled',
]))

const safeSource = safeObject({
  url: safeUrl,
  title: safeOptional(safeShortText),
  source_name: safeOptional(safeShortText),
})
const safeArticleSummary = safeObject({
  id: safeId,
  title: safeShortText,
  summary: safeNullish(safeText),
  date: safeNullish(safeStatus),
})
const safeCreator = safeObject({
  id: safeId,
  name: safeString(80, 1),
})
const safeFeedItem = safeObject({
  id: safeId,
  title: safeShortText,
  summary: safeOptional(safeShortText),
  format: safeStatus,
  status: safeStatus,
  confidenceScore: safeNullish(safeNumber),
  createdAt: safeNullish(safeStatus),
  creator: safeNullable(safeCreator),
})
const safeRecentContent = safeObject({
  id: safeId,
  title: safeShortText,
  format: safeStatus,
  status: safeStatus,
  confidenceScore: safeNullish(safeNumber),
  createdAt: safeNullish(safeStatus),
  creator: safeNullable(safeCreator),
})
const safeCounts = safeObject({
  completed: safeCount,
  failed: safeCount,
  pending: safeCount,
})
const safePartialAccept = safeObject({
  droppedIndexes: safeArray(safeValue(z.number().int().nonnegative()), 100),
  acceptedBy: safeId,
  acceptedAt: safeStatus,
  via: safeValue(z.enum(['route', 'agent'])),
  agentTaskId: safeNullish(safeId),
})
const safeVideoScene = safeObject({
  index: safeValue(z.number().int().nonnegative()),
  sceneId: safeUuid,
  title: safeOptional(safeShortText),
  duration: safeOptional(safeValue(z.number().nonnegative().finite())),
  renderStatus: safeOptional(safeNullable(safeStatus)),
  error: safeOptional(safeNullable(safeText)),
  clipReady: safeOptional(safeBoolean),
  narrationReady: safeOptional(safeBoolean),
  clipUrl: safeOptional(safeNullable(safeUrl)),
  narrationUrl: safeOptional(safeNullable(safeUrl)),
})
const safeVideoSceneDetails = safeObject({
  index: safeValue(z.number().int().nonnegative()),
  sceneId: safeUuid,
  startTime: safeOptional(safeValue(z.number().nonnegative().finite())),
  caption: safeOptional(safeShortText),
  confidence: safeOptional(safeNullable(safeNumber)),
})
const safeGenerateVideo: SafeShape = {
  projection: z.discriminatedUnion('route', [
    z.object({
      route: z.literal('avatar'),
      id: safeId.projection,
      status: safeAvatarStatus.projection,
    }),
    z.object({
      route: z.literal('single_scene'),
      generationId: safeId.projection,
    }),
    z.object({
      route: z.literal('multi_scene'),
      needsReview: z.literal(true),
      contentOutputId: safeId.projection,
      sceneCount: safeCount.projection,
      reason: safeShortText.projection,
      message: safeText.projection,
    }),
  ]).transform((value) => value.route === 'avatar'
    ? {
        route: value.route,
        generationId: value.id,
        status: value.status,
      }
    : value),
  strict: z.discriminatedUnion('route', [
    z.object({
      route: z.literal('avatar'),
      generationId: safeId.strict,
      status: safeAvatarStatus.strict,
    }).strict(),
    z.object({
      route: z.literal('single_scene'),
      generationId: safeId.strict,
    }).strict(),
    z.object({
      route: z.literal('multi_scene'),
      needsReview: z.literal(true),
      contentOutputId: safeId.strict,
      sceneCount: safeCount.strict,
      reason: safeShortText.strict,
      message: safeText.strict,
    }).strict(),
  ]),
}

const TOOL_SAFE_OUTPUT_CONTRACTS: Record<AgentToolName, SafeOutputContract> = {
  research_topic: safeOutputContract(safeObject({
    article_id: safeId,
    title: safeShortText,
    summary: safeText,
    source_count: safeCount,
    sources: safeArray(safeSource),
  })),
  search_articles: safeOutputContract(safeObject({
    articles: safeArray(safeArticleSummary),
    count: safeCount,
  })),
  generate_full_pipeline: safeOutputContract(safeObject({
    runId: safeId,
    format: safeStatus,
    reviewStatus: safeStatus,
    confidenceScore: safeNumber,
    article: safeText,
    gatedForApproval: safeBoolean,
  })),
  get_workspace_status: safeOutputContract(safeObject({
    stats: safeObject({
      draft_count: safeNullish(safeCount),
      pending_review_count: safeNullish(safeCount),
      approved_count: safeNullish(safeCount),
      published_count: safeNullish(safeCount),
    }),
    recentContent: safeArray(safeRecentContent, 10),
  })),
  review_content: safeOutputContract(safeObject({
    contentOutputId: safeId,
    action: safeValue(z.enum(['approve', 'reject'])),
    newStatus: safeStatus,
    reason: safeNullable(safeString(2_000)),
  })),
  list_content_feed: safeOutputContract(safeObject({
    items: safeArray(safeFeedItem, 10),
    count: safeCount,
  })),
  publish_content: safeOutputContract(safeObject({
    contentOutputId: safeId,
    platforms: safeArray(safeStatus, 6),
    status: safeStatus,
  })),
  get_video_assembly: safeOutputContract(safeObject({
    id: safeId,
    assemblyId: safeId,
    version: safeValue(z.number().int().positive()),
    title: safeShortText,
    format: safeStatus,
    videoUrl: safeNullable(safeUrl),
    totalDuration: safeValue(z.number().nonnegative().finite()),
    sceneCount: safeCount,
    reviewStatus: safeNullable(safeStatus),
    videoStatus: safeNullable(safeStatus),
    videoStage: safeNullable(safeStatus),
    assemblyState: safeStatus,
    counts: safeOptional(safeCounts),
    partialAccept: safeOptional(safeNullable(safePartialAccept)),
    scenes: safeArray(safeVideoScene),
    sceneDetails: safeArray(safeVideoSceneDetails),
  })),
  reorder_video_scenes: safeOutputContract(safeObject({
    assemblyId: safeId,
    previousVersion: safeValue(z.number().int().positive()),
    version: safeValue(z.number().int().positive()),
    orderedSceneIds: safeArray(safeUuid),
  })),
  render_video: safeOutputContract(safeObject({
    contentOutputId: safeId,
    status: safeStatus,
  })),
  generate_video: safeOutputContract(safeGenerateVideo),
  generate_avatar: safeOutputContract(safeObject({
    id: safeId,
    status: safeStatus,
  })),
  get_avatar_status: safeOutputContract(safeObject({
    id: safeId,
    status: safeStatus,
    avatarSource: safeOptional(safeNullable(safeStatus)),
    presetId: safeOptional(safeNullable(safeId)),
    voiceSlug: safeOptional(safeNullable(safeId)),
    videoUrl: safeOptional(safeNullable(safeUrl)),
    thumbnailUrl: safeOptional(safeNullable(safeUrl)),
    durationSec: safeOptional(safeNullable(safeValue(z.number().nonnegative().finite()))),
    errorCode: safeOptional(safeNullable(safeStatus)),
    errorMessage: safeOptional(safeNullable(safeText)),
    createdAt: safeOptional(safeNullable(safeStatus)),
    completedAt: safeOptional(safeNullable(safeStatus)),
  })),
  list_avatars: safeOutputContract(safeObject({
    avatars: safeArray(safeObject({
      id: safeId,
      status: safeStatus,
      avatarSource: safeOptional(safeNullable(safeStatus)),
      presetId: safeOptional(safeNullable(safeId)),
      voiceSlug: safeOptional(safeNullable(safeId)),
      videoUrl: safeOptional(safeNullable(safeUrl)),
      thumbnailUrl: safeOptional(safeNullable(safeUrl)),
      createdAt: safeOptional(safeNullable(safeStatus)),
    }), 20),
    count: safeCount,
  })),
  delete_avatar: safeOutputContract(safeUnion([
    safeObject({ id: safeId, deleted: safeValue(z.literal(true)) }),
    safeObject({ id: safeId, status: safeStatus }),
  ])),
  resolve_partial_video: safeOutputContract(safeObject({
    contentOutputId: safeId,
    action: safeValue(z.enum(['retry_failed', 'accept_partial'])),
    alreadyStitching: safeOptional(safeValue(z.boolean())),
    stitchedScenes: safeOptional(safeCount),
    droppedScenes: safeOptional(safeCount),
    droppedIndexes: safeOptional(safeArray(safeValue(z.number().int().nonnegative()), 100)),
    submitted: safeOptional(safeCount),
    remaining: safeOptional(safeCount),
    message: safeOptional(safeText),
  })),
  reframe_as_opinion: safeOutputContract(safeObject({
    reframed: safeValue(z.literal(true)),
    research_derived: safeValue(z.literal(false)),
    sources: safeArray(safeSource, 0),
    instruction: safeText,
  })),
  read_image_url: safeOutputContract(safeObject({
    description: safeText,
    url: safeUrl,
    path: safeUrl,
    bytes: safeValue(z.number().int().nonnegative().max(10 * 1024 * 1024)),
    note: safeText,
  })),
  watch_video: safeOutputContract(safeObject({
    transcript: safeText,
    breakdown: safeText,
    source_url: safeUrl,
    model: safeStatus,
    note: safeText,
  })),
  complete_task: safeOutputContract(
    safeObject({ summary: safeString(4_000) }),
    { completed: true },
  ),
}

const skippedArtifactCheckpoint = z.union([
  z.object({
    runId: checkpointId,
    contentOutputId: checkpointId,
    artifactId: checkpointId,
  }).strict(),
  z.object({
    runId: checkpointId,
    contentOutputId: checkpointId,
    skipped: z.literal(true),
  }).strict(),
])

const TOOL_OPERATION_CHECKPOINT_SCHEMAS: Record<
  AgentToolName,
  Readonly<Record<string, z.ZodType<unknown>>>
> = {
  research_topic: {
    research: z.object({ sourceIds: checkpointIdList }).strict(),
    persist_article: z.object({ articleId: checkpointId }).strict(),
  },
  search_articles: {},
  generate_full_pipeline: {
    prepare: z.object({ runId: checkpointId }).strict(),
    'generate-angles': z.object({
      runId: checkpointId,
      angleIds: checkpointIdList.min(1),
    }).strict(),
    'select-angle': z.object({
      runId: checkpointId,
      selectedAngleId: checkpointId,
    }).strict(),
    'build-storyboard': z.object({
      runId: checkpointId,
      storyboardId: checkpointId,
    }).strict(),
    'generate-content': z.object({
      runId: checkpointId,
      contentOutputId: checkpointId,
    }).strict(),
    'run-compliance': z.object({
      runId: checkpointId,
      contentOutputId: checkpointId,
      compliancePieceId: checkpointId.nullable(),
    }).strict(),
    'render-carousel': skippedArtifactCheckpoint,
    'synthesize-audio': skippedArtifactCheckpoint,
    finalize: z.object({
      runId: checkpointId,
      contentOutputId: checkpointId,
    }).strict(),
  },
  get_workspace_status: {},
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
      route: z.enum(['multi_scene', 'avatar', 'single_scene']),
    }).strict(),
    submit_generation: z.object({ resourceId: checkpointId }).strict(),
    observe_generation: z.object({ resourceId: checkpointId }).strict(),
  },
  generate_avatar: {
    synthesize_voice: z.object({ resourceId: checkpointId }).strict(),
    submit_avatar: z.object({ resourceId: checkpointId }).strict(),
    observe_avatar: z.object({ resourceId: checkpointId }).strict(),
  },
  get_avatar_status: {},
  list_avatars: {},
  delete_avatar: {
    cancel_provider: z.object({
      resourceId: checkpointId,
      cancelled: z.boolean(),
    }).strict(),
    refund: z.object({
      resourceId: checkpointId,
      refundedCredits: z.number().int().nonnegative(),
    }).strict(),
    delete_asset: z.object({
      resourceId: checkpointId,
      deleted: z.boolean(),
    }).strict(),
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
  watch_video: {
    analyze_video: z.object({ completed: z.literal(true) }).strict(),
  },
  complete_task: {},
}

export const INVALID_TOOL_RESULT = Object.freeze({
  success: false as const,
  error: 'Tool result did not match its registered output contract.',
})

const SENSITIVE_RESULT_KEYS = [
  'token', 'secret', 'credential', 'apikey', 'authorization', 'password', 'cookie',
  'privatekey', 'signingkey', 'servicekey', 'bearer', 'session', 'jwt', 'headers',
] as const
export const MAX_SAFE_RESULT_BYTES = 32 * 1024

function sensitiveResultKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '')
  return SENSITIVE_RESULT_KEYS.some((fragment) => normalized.includes(fragment))
}

function redactResult(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[truncated]'
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value
  if (typeof value === 'string') return value.slice(0, 8_000)
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => redactResult(item, depth + 1))
  if (!value || typeof value !== 'object') return undefined
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value).slice(0, 100)) {
    if (!sensitiveResultKey(key)) result[key] = redactResult(item, depth + 1)
  }
  return result
}

function redactValidatedResult(output: unknown): unknown {
  const redacted = redactResult(output)
  const encoded = JSON.stringify(redacted ?? null)
  if (Buffer.byteLength(encoded, 'utf8') <= MAX_SAFE_RESULT_BYTES) return redacted
  if (redacted && typeof redacted === 'object' && (redacted as { success?: unknown }).success === true) {
    return {
      success: true,
      ...((redacted as { completed?: unknown }).completed === true ? { completed: true } : {}),
      data: {
        truncated: true,
        message: 'Successful tool result exceeded the safe response limit.',
      },
    }
  }
  return INVALID_TOOL_RESULT
}

type RegistrationInput = Omit<AgentToolRegistration<unknown, unknown>,
  'version' | 'outputSchema' | 'safeOutputSchema' | 'operationCheckpoints'
  | 'privateArgAllowedFields' | 'renderSafeResult'> & {
  version?: number
  privateArgAllowedFields?: readonly string[]
}

function register(input: RegistrationInput): AgentToolRegistration<unknown, unknown> {
  const registeredOutputSchema = TOOL_OUTPUT_SCHEMAS[input.name]
  const safeContract = TOOL_SAFE_OUTPUT_CONTRACTS[input.name]
  const checkpointSchemas = TOOL_OPERATION_CHECKPOINT_SCHEMAS[input.name]
  const checkpointKeys = Object.keys(checkpointSchemas)
  if (
    checkpointKeys.length !== input.operationKeys.length
    || checkpointKeys.some((key, index) => key !== input.operationKeys[index])
  ) {
    throw new Error(`Operation checkpoint contract mismatch for ${input.name}`)
  }
  const operationCheckpoints = Object.freeze(Object.fromEntries(
    Object.entries(checkpointSchemas).map(([operationKey, schema]) => [
      operationKey,
      Object.freeze({
        schema,
        renderSafeCheckpoint: (checkpoint: unknown): Record<string, unknown> => {
          const parsed = schema.safeParse(checkpoint)
          if (!parsed.success) return {}
          const rendered = redactValidatedResult(parsed.data)
          return rendered && typeof rendered === 'object' && !Array.isArray(rendered)
            ? rendered as Record<string, unknown>
            : {}
        },
      }),
    ]),
  ))
  return Object.freeze({
    version: 1,
    outputSchema: registeredOutputSchema,
    safeOutputSchema: safeContract.safeOutputSchema,
    operationCheckpoints,
    privateArgAllowedFields: Object.freeze([] as string[]),
    renderSafeResult: (output: unknown) => {
      const parsed = registeredOutputSchema.safeParse(output)
      if (!parsed.success) return INVALID_TOOL_RESULT
      const projected = safeContract.projectionSchema.safeParse(parsed.data)
      if (!projected.success) return INVALID_TOOL_RESULT
      const safe = safeContract.safeOutputSchema.safeParse(projected.data)
      if (!safe.success) return INVALID_TOOL_RESULT
      return Buffer.byteLength(JSON.stringify(safe.data), 'utf8') <= MAX_SAFE_RESULT_BYTES
        ? safe.data
        : INVALID_TOOL_RESULT
    },
    ...input,
  })
}

export const AGENT_TOOL_REGISTRY = Object.freeze([
  register({
    name: 'research_topic',
    description:
      'Research a topic with LIVE WEB SEARCH and create a source article for content generation. This is your PRIMARY way to source content: it pulls current, real information from the open web (not the limited pre-indexed article library), so use it for any topic the operator names — including local, niche, or very recent stories the library would not have. Returns an article_id to pass to generate_full_pipeline.',
    inputSchema: z.object({
      topic: z.string().trim().min(3).max(200).describe(
        'The specific topic, event, or question to research (3-200 characters). Be concrete — e.g. "Malaysia 2026 budget housing measures", not "trending news".',
      ),
    }),
    executionClass: 'external_effect', approval: 'never', availability: 'default',
    maxCredits: 1, timeoutMs: 180_000, retry: 'proven_pre_submit_only',
    operationKeys: ['research', 'persist_article'],
  }),
  register({
    name: 'search_articles',
    description:
      'Search the pre-indexed article library for this client. NOTE: this library is a global editorial feed and is often missing local or very recent stories — for most requests prefer research_topic (live web search). Returns a list of matching articles.',
    inputSchema: z.object({
      keywords: z.string().max(500).describe('Search keywords or topic'),
      recency_days: z.number().min(1).max(90).optional().default(7)
        .describe('How recent (in days) articles should be. Default 7.'),
    }),
    executionClass: 'read', approval: 'never', availability: 'default',
    maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
  }),
  register({
    name: 'generate_full_pipeline',
    description:
      'Generate content from an article through the full pipeline (select angle, storyboard, generate). You choose the MODALITY (which machinery runs) and describe the exact format the operator asked for. For text (modality "text") you are NOT limited to a fixed list — produce ANY written form the operator wants. Put their request verbatim in format_description. Use "carousel" for multi-slide graphics, "image" for a single graphic/infographic, "audio" for a podcast/voice piece. This tool does NOT produce videos — an actual video is made by generate_video; a video SCRIPT is modality "text".',
    inputSchema: z.object({
      article_id: id('The news_id of the article to use'),
      modality: z.enum(['text', 'carousel', 'audio', 'image']).describe(
        'Which kind of content to produce — this selects the generation machinery, not the exact format.',
      ),
      format_description: z.string().describe(
        'The operator\'s desired format, in your words, as specifically as they expressed it.',
      ),
      target_words: z.number().optional().describe(
        'Optional approximate length in words for text.',
      ),
      target_slides: z.number().optional().describe(
        'Optional slide count for a carousel.',
      ),
      target_seconds: z.number().optional().describe(
        'Optional duration in seconds for audio.',
      ),
      reference_images: z.array(z.string().trim().min(1).max(4_000)).max(6).optional().describe(
        'Optional workspace-owned attachment or brand-asset paths to guide generated visuals.',
      ),
    }),
    executionClass: 'external_effect', approval: 'never', availability: 'default',
    maxCredits: 1, timeoutMs: 300_000, retry: 'observe_existing',
    operationKeys: [
      'prepare',
      'generate-angles',
      'select-angle',
      'build-storyboard',
      'generate-content',
      'run-compliance',
      'render-carousel',
      'synthesize-audio',
      'finalize',
    ],
  }),
  register({
    name: 'get_workspace_status',
    description: 'Get current production status for this client workspace — counts of content by status, recent activity.',
    inputSchema: z.object({}),
    executionClass: 'read', approval: 'never', availability: 'default',
    maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
  }),
  register({
    name: 'review_content',
    description: 'Approve or reject a content output. Use after reviewing content in the feed.',
    inputSchema: z.object({
      content_output_id: id('The content output ID to review'),
      action: z.enum(['approve', 'reject']).describe('Whether to approve or reject'),
      reason: z.string().trim().max(2_000).optional().describe('Reason for rejection (required when rejecting)'),
    }),
    executionClass: 'local_cas', approval: 'never', availability: 'default',
    maxCredits: 0, timeoutMs: 30_000, retry: 'none', operationKeys: ['review_status'],
  }),
  register({
    name: 'list_content_feed',
    description: 'List content items in this workspace with optional filters. Shows titles, formats, scores, and review status.',
    inputSchema: z.object({
      status: z.enum(['all', 'draft', 'pending_review', 'approved', 'rejected', 'published']).optional()
        .describe('Filter by review status. Default: all.'),
      format: z.enum(['all', 'carousel', 'video', 'text', 'audio', 'infographic']).optional()
        .describe('Filter by content format. Default: all.'),
      limit: z.number().int().min(1).max(10).optional().describe('Max items to return (1-10). Default: 10.'),
    }),
    executionClass: 'read', approval: 'never', availability: 'default',
    maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
  }),
  register({
    name: 'publish_content',
    description: 'Publish approved content to social media platforms.',
    inputSchema: z.object({
      content_output_id: id('The content output ID to publish'),
      platforms: z.array(z.enum(['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x']))
        .min(1).max(6).describe('Platforms to publish to'),
    }),
    executionClass: 'external_effect', approval: 'publish_exact_action', availability: 'gated',
    maxCredits: 0, timeoutMs: 300_000, retry: 'observe_existing',
    operationKeys: ['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x'],
  }),
  register({
    name: 'get_video_assembly',
    description: 'Get the scene breakdown for a video content output. Returns stable scene IDs and the assembly version required by reorder_video_scenes.',
    inputSchema: z.object({ content_output_id: id('The video content output ID') }),
    executionClass: 'read', approval: 'never', availability: 'default',
    maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
  }),
  register({
    name: 'reorder_video_scenes',
    version: 2,
    description: 'Reorder all scenes in a video using the stable scene IDs and assembly version returned by get_video_assembly.',
    inputSchema: z.object({
      assemblyId: workflowUuid('The assembly/content output ID returned by get_video_assembly'),
      expectedVersion: z.number().int().min(1).describe('The current assembly version returned by get_video_assembly'),
      orderedSceneIds: z.array(workflowUuid()).min(1).max(100)
        .refine((values) => new Set(values).size === values.length, 'orderedSceneIds must contain unique scene IDs')
        .describe('Every scene ID exactly once, in the desired order'),
    }),
    executionClass: 'local_cas', approval: 'never', availability: 'default',
    maxCredits: 0, timeoutMs: 30_000, retry: 'none', operationKeys: ['reorder'],
  }),
  register({
    name: 'render_video',
    description: 'Trigger a re-render of a video with the current scene order. Returns immediately — rendering happens in the background.',
    inputSchema: z.object({ content_output_id: id('The video content output ID to re-render') }),
    executionClass: 'async_effect', approval: 'never', availability: 'default',
    maxCredits: 0, timeoutMs: 300_000, retry: 'observe_existing',
    operationKeys: ['submit_render', 'observe_render'],
  }),
  register({
    name: 'generate_video',
    description:
      'Make a video for this client from chat. Reads the workspace Brand Kit video defaults and routes automatically to an avatar, a single scene, or a reviewable multi-scene storyboard. Defaults to 9:16 vertical unless overridden. The avatar route returns generationId; pass it as avatar_id to get_avatar_status. Returns immediately; poll generation status separately.',
    inputSchema: z.object({
      prompt: z.string().trim().min(1).max(8_000).describe('What the video is about — the subject/content. Required.'),
      article_id: id('Optional backing research article ID for source citations').optional(),
      script: z.string().max(20_000).optional().describe('Optional spoken script/narration.'),
      length_seconds: z.number().positive().max(600).optional().describe('Optional desired length in seconds.'),
      format: z.enum(['auto', 'avatar', 'scene']).optional().describe('Optional route override.'),
      use_avatar: z.boolean().optional().describe('Optional explicit presenter/avatar request.'),
      aspect_ratio: z.enum(['9:16', '16:9', '1:1']).optional().describe('Optional aspect-ratio override.'),
    }),
    executionClass: 'async_effect', approval: 'never', availability: 'default',
    maxCredits: Math.max(
      calculateAvatarCreditCost(MAX_AVATAR_DURATION_SECONDS),
      calculateVideoCreditCost('seedance-2-0', MAX_SCENES * MAX_SCENE_SECONDS, '720p'),
    ), timeoutMs: 300_000, retry: 'observe_existing',
    operationKeys: ['route', 'submit_generation', 'observe_generation'],
  }),
  register({
    name: 'generate_avatar',
    description: 'Generate a 9:16 talking-avatar video from a short script, voiced by a chosen video voice. Uploading a real person\'s photo is not available to the agent.',
    inputSchema: z.object({
      avatar_source: z.enum(['preset', 'generated']).describe('Avatar face source.'),
      preset_id: id('Required for a curated preset avatar').optional(),
      portrait_url: workflowHttpUrl('Required for an AI-generated portrait').max(2_000).optional(),
      script: z.string().min(1).max(MAX_SCRIPT_CHARS)
        .describe(`The spoken script (≤${MAX_SCRIPT_CHARS} characters).`),
      voice_slug: z.string().trim().min(1).max(200).describe('An active video voice slug.'),
      article_id: id('Optional backing research article ID for source citations').optional(),
    }),
    executionClass: 'async_effect', approval: 'never', availability: 'default',
    maxCredits: calculateAvatarCreditCost(MAX_AVATAR_DURATION_SECONDS),
    timeoutMs: 300_000, retry: 'observe_existing',
    operationKeys: ['synthesize_voice', 'submit_avatar', 'observe_avatar'],
  }),
  register({
    name: 'get_avatar_status',
    description: 'Poll the status of an avatar generation by id.',
    inputSchema: z.object({
      avatar_id: id(
        'The avatar generation id returned by generate_avatar, or generationId from the generate_video avatar route',
      ),
    }),
    executionClass: 'read', approval: 'never', availability: 'default',
    maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
  }),
  register({
    name: 'list_avatars',
    description: 'List recent avatar generations for this client, newest first.',
    inputSchema: z.object({
      limit: z.number().int().min(1).max(20).optional().describe('Max items to return (1-20). Default 10.'),
    }),
    executionClass: 'read', approval: 'never', availability: 'default',
    maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
  }),
  register({
    name: 'delete_avatar',
    description: 'Delete (or cancel, if still in progress) an avatar generation by id. Cancelling an in-progress render refunds its credits.',
    inputSchema: z.object({ avatar_id: id('The avatar generation id to delete or cancel') }),
    executionClass: 'external_effect', approval: 'destructive_external', availability: 'default',
    maxCredits: 0, timeoutMs: 120_000, retry: 'observe_existing',
    operationKeys: ['cancel_provider', 'refund', 'delete_asset'],
  }),
  register({
    name: 'resolve_partial_video',
    description:
      'Resolve a partially rendered multi-scene video. retry_failed re-renders only failed scenes. accept_partial irreversibly stitches completed scenes and drops failed scenes. Only call after the human explicitly chooses the action.',
    inputSchema: z.object({
      content_output_id: id('The partial video content output ID'),
      action: z.enum(['retry_failed', 'accept_partial']).describe('The exact partial-video resolution action'),
      confirm: z.literal(true).describe('Must be true only after the human explicitly chose this action.'),
    }),
    executionClass: 'async_effect', approval: 'accept_partial', availability: 'default',
    maxCredits: calculateVideoCreditCost(
      'seedance-2-0',
      MAX_SCENES * MAX_SCENE_SECONDS,
      '720p',
    ),
    timeoutMs: 300_000, retry: 'observe_existing',
    operationKeys: ['retry_failed_scenes', 'accept_partial_stitch'],
  }),
  register({
    name: 'reframe_as_opinion',
    description:
      'After research returned a genuine no-survivors result, ask the attended operator whether to reframe the piece as clearly labelled opinion with no sources. Call only with confirm=true after explicit consent.',
    inputSchema: z.object({
      confirm: z.literal(true).describe('True only after the operator explicitly chose an opinion reframe.'),
    }),
    executionClass: 'control', approval: 'never', availability: 'default',
    maxCredits: 0, timeoutMs: 10_000, retry: 'none', operationKeys: [],
  }),
  register({
    name: 'read_image_url',
    description:
      'Read and describe a public image URL, re-hosting it into this workspace so it can be reused as a visual reference.',
    inputSchema: z.object({
      url: workflowHttpUrl('The public http(s) image URL').max(2_048),
      question: z.string().trim().max(500).optional().describe('Optional focus for the visual analysis.'),
    }),
    executionClass: 'external_effect', approval: 'never', availability: 'default',
    maxCredits: READ_IMAGE_URL_CREDIT_COST, timeoutMs: 180_000,
    retry: 'proven_pre_submit_only', operationKeys: ['analyze_image'],
  }),
  register({
    name: 'watch_video',
    description:
      'Watch a public YouTube video and return an ephemeral transcript plus structural and visual breakdown.',
    inputSchema: z.object({
      url: workflowHttpUrl('The public YouTube URL').max(2_048),
      focus: z.string().trim().max(500).optional().describe('Optional analysis focus.'),
    }),
    executionClass: 'external_effect', approval: 'never', availability: 'default',
    maxCredits: WATCH_VIDEO_CREDIT_COST, timeoutMs: 210_000,
    retry: 'proven_pre_submit_only', operationKeys: ['analyze_video'],
  }),
  register({
    name: 'complete_task',
    description: 'Signal that the current task is complete. Call this when you have finished all requested work and provided a summary.',
    inputSchema: z.object({ summary: z.string().trim().min(1).max(4_000).describe('Brief summary of what was accomplished') }),
    executionClass: 'control', approval: 'never', availability: 'always',
    maxCredits: 0, timeoutMs: 10_000, retry: 'none', operationKeys: [],
  }),
] as const)

const REGISTRY_BY_NAME = new Map<string, (typeof AGENT_TOOL_REGISTRY)[number]>(
  AGENT_TOOL_REGISTRY.map((registration) => [registration.name, registration]),
)

export function getAgentToolRegistration(name: string) {
  return REGISTRY_BY_NAME.get(name)
}

export type OpenRouterToolDefinition = Readonly<{
  type: 'function'
  function: Readonly<{
    name: AgentToolName
    description: string
    parameters: Record<string, unknown>
  }>
}>

function modelParameters(schema: z.ZodType<unknown>): Record<string, unknown> {
  const { $schema: _schema, ...parameters } = z.toJSONSchema(schema, { target: 'draft-7' })
  return parameters
}

/** OpenAI-compatible definitions for the existing OpenRouter chat-completions path. */
export const AGENT_TOOL_DEFINITIONS: readonly OpenRouterToolDefinition[] = Object.freeze(
  AGENT_TOOL_REGISTRY.map((registration) => ({
    type: 'function' as const,
    function: {
      name: registration.name,
      description: registration.description,
      parameters: modelParameters(registration.inputSchema),
    },
  })),
)
