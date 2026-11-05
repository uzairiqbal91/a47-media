import { createServiceClient } from '@/lib/supabase/service'
import { z } from 'zod'

import { SOURCE_CLASSES } from '@/lib/content/sources'

export type AgentMessageRole = 'user' | 'agent' | 'system'
export type AgentMessageStoreClient = Pick<Awaited<ReturnType<typeof createServiceClient>>, 'from'>

export type UpsertTaskMessageInput = Readonly<{
  taskId: string
  workspaceId: string
  conversationId: string
  eventKey: string
  role: AgentMessageRole
  content: string
  metadata: Record<string, unknown>
  messageType?: 'text' | 'status' | 'content_preview' | 'structured_choice' | 'error' | 'tool_call'
  toolCallId?: string
  senderId?: string
}>

const MAX_CONTENT_LENGTH = 100_000
const MAX_METADATA_BYTES = 16 * 1024

const sourceSchema = z.strictObject({
  url: z.string().url().max(2048),
  title: z.string().max(500),
  source_name: z.string().max(200).optional(),
  published_date: z.string().max(100).optional(),
  // ENG-276 R7/KTD7 — this object is STRICT and THROWS on an unknown key, so the field has to be
  // declared here BEFORE any producer emits it, not in the same breath. Optional because a record
  // written before the field existed must still replay, and because most sources carry no class at
  // all — absent-field semantics, not a migration.
  source_class: z.enum(SOURCE_CLASSES).optional(),
})

const safeResultSchema = z.strictObject({
  sources: z.array(sourceSchema).max(20).optional(),
  summary: z.string().max(4000).optional(),
  outputId: z.string().uuid().optional(),
  status: z.string().max(100).optional(),
  url: z.string().url().max(2048).optional(),
  // ENG-1336 — a failed step's error text, so "Show details" shows why after a reload. The model was
  // given the same text; capped by TOOL_ERROR_MAX_CHARS at the producer.
  error: z.string().max(1000).optional(),
})

/**
 * The tools that produce a saved `content_output` — the CLOSED set the article-shape detector may
 * name in a record.
 *
 * A closed enum, not a free string: `articleShapeDetection` rides on a browser-readable row, and an
 * open field would let whatever the model happened to call a tool persist to it verbatim.
 */
export const GENERATION_TOOL_NAMES = [
  'generate_full_pipeline',
  'generate_video',
  'generate_avatar',
] as const
export type GenerationToolName = (typeof GENERATION_TOOL_NAMES)[number]

/**
 * ENG-314: an agent reply that had ARTICLE SHAPE in a turn where no generation tool had succeeded.
 *
 * Non-blocking and after-the-fact — the reply is delivered unchanged whether or not this key rides
 * along. It exists so the prohibition in the system prompt is MEASURABLE: today a chat-authored
 * article leaves no trace at all, so nobody can say whether the rule holds.
 *
 * There is deliberately no success boolean. It could never be `true` on a written record — the
 * record is only written when no generation succeeded — so the field would be a constant.
 * `generationToolsSeen` carries the useful half instead: `0` on a record means the detector could
 * not see the turn's tool activity, which is a DIFFERENT claim from "this turn ran no generation
 * tool", and the two must not be summed together in a count.
 *
 * `headingCount` and `readerWords` are stored on every record because the thresholds in
 * `article-shape.ts` are a first calibration. If they are wrong, these columns are the evidence.
 */
/**
 * The counts' ceilings, SHARED with the producer so the two cannot drift.
 *
 * These are not decoration. This schema is `strictObject` and `parseMessage` calls `.parse()`, and
 * `persistAssistantText` is deliberately NOT wrapped — so a count over its max does not lose a
 * record, it throws inside `onStepEnd`, the step never settles, and chat hangs on a spinner in every
 * workspace. That is the same outage the telemetry keys caused.
 *
 * `MAX_CONTENT_LENGTH` permits a 100,000-character reply, which is ~25,000 `# x` headings — well
 * over any ceiling worth declaring here. Nothing produces one today only because `maxOutputTokens`
 * is 4,096 in `agent-turn.ts`, and a bound in this file must not depend on a constant in that one.
 * So the producer clamps to exactly these numbers: a count is diagnostic, and a clamped count still
 * reads as "enormous", which is all the recalibration needs.
 */
export const ARTICLE_SHAPE_MAX_HEADING_COUNT = 10_000
export const ARTICLE_SHAPE_MAX_READER_WORDS = 1_000_000
export const ARTICLE_SHAPE_MAX_GENERATION_TOOLS_SEEN = 100

const articleShapeDetectionSchema = z.strictObject({
  headingCount: z.number().int().min(0).max(ARTICLE_SHAPE_MAX_HEADING_COUNT),
  readerWords: z.number().int().min(0).max(ARTICLE_SHAPE_MAX_READER_WORDS),
  generationToolFailed: z.array(z.enum(GENERATION_TOOL_NAMES)).max(GENERATION_TOOL_NAMES.length),
  generationToolsSeen: z.number().int().min(0).max(ARTICLE_SHAPE_MAX_GENERATION_TOOLS_SEEN),
  detectedAt: z.string().datetime({ offset: true }),
})

/**
 * The record's shape, DERIVED from the schema rather than restated.
 *
 * The producer in `agent-turn.ts` is typed by this, so a field renamed or dropped here is a compile
 * error at the write site instead of a `strictObject` throw inside `onStepEnd` — which is the same
 * seam, and the same silent-spinner outage, as the telemetry keys.
 */
export type ArticleShapeDetection = z.infer<typeof articleShapeDetectionSchema>

/**
 * ENG-334: the reasons the server substituted its own recorded article identity for what the tool
 * call carried.
 *
 *  - `wrong_id`    — an `article_id` arrived that matched no article the actor can use. This is the
 *                    incident class the rescue exists for, and the ONLY value worth counting when
 *                    asking "how often does the model mistype the id".
 *  - `omitted_id`  — no `article_id` arrived at all, which after ENG-334 is the INSTRUCTED path, not
 *                    a failure. Recorded through the same channel so the substitution is never
 *                    silent, and kept distinguishable so it cannot inflate the `wrong_id` count.
 *  - `conversation_carry` — ENG-389. Nothing was recorded THIS turn, and the identity came from the
 *                    last run of this CONVERSATION instead. This is the "now make that one simpler"
 *                    path: turn 2 ran no research, so the per-turn rescue had nothing to offer and
 *                    the operator's correction silently addressed a different article or none.
 *                    Kept as its own value because it reaches one scope wider than the other two —
 *                    counting it as `omitted_id` would hide how often the wider scope is load-bearing.
 *
 * Widening this list is safe in both directions: every previously recorded value still validates,
 * and a reader that does not know the new value sees a string it can still display.
 */
export const ARTICLE_ID_RESCUE_REASONS = ['wrong_id', 'omitted_id', 'conversation_carry'] as const
export type ArticleIdRescueReason = (typeof ARTICLE_ID_RESCUE_REASONS)[number]

/**
 * ENG-334: one substitution of the server-recorded article identity for the model-supplied one.
 *
 * Written at the moment of the swap by the shared rescue helper — never derived from step telemetry,
 * which carries tool NAMES and never outcomes. Both ids ride along on purpose: the pair is what makes
 * a wrong swap visible after the fact, since turn-state saves are last-write-wins with no CAS.
 *
 * Declared in the BASE schema so it reaches `agentTaskEventMetadataSchema` too — declaring it only
 * there is the direction that took production chat down when `toolActivityCount` shipped.
 */
const articleIdRescueSchema = z.strictObject({
  /** What the tool call carried. `null` when the model correctly omitted it. */
  suppliedArticleId: z.string().trim().max(500).nullable(),
  /** The `news_id` `research_topic` recorded this turn — what the run actually used. */
  recordedArticleId: z.string().trim().min(1).max(500),
  rescuedTool: z.enum(GENERATION_TOOL_NAMES),
  reason: z.enum(ARTICLE_ID_RESCUE_REASONS),
})

/** The record's shape, derived from the schema so a rename is a compile error at the write site. */
export type ArticleIdRescueRecord = z.infer<typeof articleIdRescueSchema>

/**
 * ENG-335 R5/R12 — one queryable row per run whose recency window had to WIDEN.
 *
 * Written at the moment of the widening, from the search's own outcome — never inferred later from a
 * `news` row, whose `date` is stamped at research time rather than at source-publish time and so
 * makes a re-generated old story look fresh. Both windows ride along because the PAIR is what makes
 * a widening legible after the fact: "asked for 2, searched 30" is the finding, not either number.
 */
const researchRecencySchema = z.strictObject({
  requestedDays: z.number().int().min(1).max(3_650).nullable(),
  effectiveDays: z.number().int().min(1).max(3_650).nullable(),
  newestSourceDate: z.string().trim().max(100).nullable(),
  posture: z.enum(['evergreen', 'current_news']),
  forcedNews: z.boolean(),
})

export type ResearchRecencyRecord = z.infer<typeof researchRecencySchema>

/** Every key here is browser-readable through agent_messages RLS. */
export const agentMessageMetadataSchema = z.strictObject({
  clientRequestId: z.string().uuid().optional(),
  taskId: z.string().uuid().optional(),
  iteration: z.number().int().min(0).max(15).optional(),
  loop: z.number().int().min(0).max(15).optional(),
  toolName: z.string().trim().min(1).max(100).optional(),
  toolCallId: z.string().trim().min(1).max(200).optional(),
  stepNumber: z.number().int().min(0).max(15).optional(),
  finishReason: z.string().trim().min(1).max(100).optional(),
  modelProvider: z.string().trim().min(1).max(100).optional(),
  modelId: z.string().trim().min(1).max(200).optional(),
  inputTokens: z.number().int().min(0).max(5_000_000).optional(),
  outputTokens: z.number().int().min(0).max(5_000_000).optional(),
  totalTokens: z.number().int().min(0).max(10_000_000).optional(),
  approvalId: z.string().uuid().optional(),
  actionType: z.string().trim().min(1).max(100).optional(),
  safeSummary: z.string().max(1000).optional(),
  expiresAt: z.string().datetime({ offset: true }).optional(),
  success: z.boolean().optional(),
  done: z.boolean().optional(),
  recoverable: z.boolean().optional(),
  errorCode: z.string().max(128).optional(),
  message: z.string().max(4000).optional(),
  sources: z.array(sourceSchema).max(20).optional(),
  result: safeResultSchema.optional(),
  // DECLARED HERE, IN THE BASE, ON PURPOSE. `agentTaskEventMetadataSchema` spreads this shape, so a
  // key added here reaches both stores; a key added only to that one reaches only that one, and
  // that direction is what took production chat down when `toolActivityCount` shipped.
  articleShapeDetection: articleShapeDetectionSchema.optional(),
  // ENG-334 — same reason as the key above it: declared in the BASE so the task-event store, which
  // spreads this shape, can carry the rescue record `appendTaskEvent` writes.
  articleIdRescue: articleIdRescueSchema.optional(),
  // ENG-335 — the widened-window audit record, and the third key to be declared in the BASE for the
  // same reason: `agentTaskEventMetadataSchema` SPREADS this shape, so a key added here reaches both
  // stores and a key added only to that one reaches only that one. That second direction is what
  // took production chat down when `toolActivityCount` shipped.
  researchRecency: researchRecencySchema.optional(),
  // ENG-1936 — the stills `find_video_stills` took, written by its effect handler as their own
  // message; declared in the BASE before any producer writes it (the outage above). Paths only,
  // never signed URLs: the history read signs them, under this workspace's prefix only.
  videoStills: z.array(z.strictObject({
    path: z.string().trim().min(1).max(200).regex(/^chat-stills\/[0-9a-f-]{36}\/[0-9a-f]{8,64}\/still-\d{1,6}\.jpg$/),
    at: z.number().int().min(0).max(24 * 3600),
  })).max(6).optional(),
})

const nonBlankString = (max: number) => z.string().min(1).max(max)
  .refine((value) => value.trim().length > 0, 'value cannot be blank')

const messageInputSchema = z.strictObject({
  taskId: z.string().uuid(),
  workspaceId: z.string().uuid(),
  conversationId: z.string().uuid(),
  eventKey: nonBlankString(200),
  role: z.enum(['user', 'agent', 'system']),
  content: nonBlankString(MAX_CONTENT_LENGTH),
  metadata: agentMessageMetadataSchema,
  messageType: z.enum(['text', 'status', 'content_preview', 'structured_choice', 'error', 'tool_call']).optional(),
  toolCallId: nonBlankString(200).optional(),
  senderId: z.string().uuid().optional(),
})

function parseMessage(input: UpsertTaskMessageInput) {
  const parsed = messageInputSchema.parse(input)
  const serialized = JSON.stringify(parsed.metadata)
  if (Buffer.byteLength(serialized, 'utf8') > MAX_METADATA_BYTES) {
    throw new Error('metadata is too large')
  }
  return parsed
}

function assertResult<T>(result: { data: T | null; error: { code?: string; message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  if (result.data === null) throw new Error('message store returned no row')
  return result.data
}

const FAILED_TOOL_CONTENT = /:\s*Failed\s*$/

/**
 * A chip can be written `Done` on the step that only saw the tool's name, before the result exists.
 * The event key is then taken, and a later `Failed` write used to be thrown away — the green tick
 * stayed after the reply had already said the call failed. Only that direction is rewritten.
 * A replay of the same failure, and every other message type, still returns the row already stored.
 */
function failedToolCallReplacesDone(
  existing: Record<string, unknown>,
  next: { messageType?: string; content: string },
): boolean {
  if (next.messageType !== 'tool_call' || !FAILED_TOOL_CONTENT.test(next.content)) return false
  const content = typeof existing.content === 'string' ? existing.content : ''
  if (FAILED_TOOL_CONTENT.test(content)) return false
  const metadata = existing.metadata
  if (metadata && typeof metadata === 'object' && (metadata as { success?: unknown }).success === false) return false
  return true
}

export function createMessageStore(client?: AgentMessageStoreClient) {
  async function service(): Promise<AgentMessageStoreClient> {
    return client ?? createServiceClient()
  }

  return {
    async upsertTaskMessage(input: UpsertTaskMessageInput): Promise<Record<string, unknown>> {
      const parsed = parseMessage(input)
      const db = await service()
      const inserted = await db.from('agent_messages').insert({
        task_id: parsed.taskId, workspace_id: parsed.workspaceId, conversation_id: parsed.conversationId,
        event_key: parsed.eventKey, role: parsed.role, content: parsed.content, metadata: parsed.metadata,
        message_type: parsed.messageType ?? 'text', tool_call_id: parsed.toolCallId ?? null,
        sender_id: parsed.senderId ?? null,
      }).select().single()
      if (!inserted.error) return assertResult(inserted) as Record<string, unknown>
      if (inserted.error.code !== '23505') throw new Error(inserted.error.message)
      const existing = await db.from('agent_messages').select('*')
        .eq('task_id', parsed.taskId).eq('event_key', parsed.eventKey).single()
      const row = assertResult(existing) as Record<string, unknown>
      if (!failedToolCallReplacesDone(row, parsed)) return row
      const previous = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
        ? row.metadata as Record<string, unknown>
        : {}
      // `result` merges one level down: a Failed rewrite adds its error beside the sources already shown.
      const result = parsed.metadata.result && previous.result && typeof previous.result === 'object'
        ? { result: { ...(previous.result as Record<string, unknown>), ...parsed.metadata.result } }
        : {}
      const metadata = agentMessageMetadataSchema.safeParse({ ...previous, ...parsed.metadata, ...result, success: false })
      if (!metadata.success) return row
      const updated = await db.from('agent_messages').update({
        content: parsed.content,
        metadata: metadata.data,
      }).eq('task_id', parsed.taskId).eq('event_key', parsed.eventKey).select().single()
      return assertResult(updated) as Record<string, unknown>
    },
  }
}

export async function upsertTaskMessage(input: UpsertTaskMessageInput): Promise<Record<string, unknown>> {
  return createMessageStore().upsertTaskMessage(input)
}
