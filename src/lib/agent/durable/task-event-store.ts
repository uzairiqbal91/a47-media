import { createServiceClient } from '@/lib/supabase/service'
import { z } from 'zod'
import { WIDEN_TOKENS } from '@/lib/ai/recency-window'

import { agentMessageMetadataSchema } from './message-store'

export type AgentTaskEventStoreClient = Pick<Awaited<ReturnType<typeof createServiceClient>>, 'from'>

export type AppendTaskEventInput = Readonly<{
  taskId: string
  workspaceId: string
  eventKey: string
  eventType: string
  metadata: Record<string, unknown>
  toolCallId?: string
  approvalId?: string
  effectId?: string
  providerExternalId?: string
}>

/** Every key here is browser-readable through agent_task_events RLS. */
export const agentTaskEventMetadataSchema = z.strictObject({
  ...agentMessageMetadataSchema.shape,
  stage: z.string().trim().min(1).max(200).optional(),
  status: z.string().trim().min(1).max(100).optional(),
  stepNumber: z.number().int().min(0).max(15).optional(),
  finishReason: z.string().trim().min(1).max(100).optional(),
  modelProvider: z.string().trim().min(1).max(100).optional(),
  modelId: z.string().trim().min(1).max(200).optional(),
  inputTokens: z.number().int().min(0).max(5_000_000).optional(),
  outputTokens: z.number().int().min(0).max(5_000_000).optional(),
  totalTokens: z.number().int().min(0).max(10_000_000).optional(),
  waitReason: z.enum(['approval', 'external_job', 'user_input']).optional(),
  waitSequence: z.number().int().min(1).max(1000).optional(),
  provider: z.string().trim().min(1).max(100).optional(),
  outcome: z.enum(['approved', 'rejected', 'expired', 'succeeded', 'failed', 'cancelled']).optional(),
  runId: z.string().trim().min(1).max(500).optional(),
  contentOutputId: z.string().trim().min(1).max(500).optional(),
  /** ENG-1002 — the version a chat change made (`piece_version_made`), so the piece links back to that chat. */
  variantId: z.string().uuid().optional(),
  renderedCount: z.number().int().min(0).max(30).optional(),
  expectedCount: z.number().int().min(0).max(30).optional(),
  qaStatus: z.enum(['rendering', 'pass', 'needs_review', 'failed', 'unknown']).optional(),
  reasonCodes: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
  /**
   * Tool telemetry on `agent_step_completed`.
   *
   * A `toolInputRepairs` key lived here briefly and is gone: the repair hook that produced it could
   * not cross the durable step boundary and was removed, so nothing can emit one. A declared key no
   * producer can fill is a claim the schema makes on the code's behalf and cannot keep.
   *
   * THIS SCHEMA IS `strictObject`, AND THAT IS LOAD-BEARING — it is not a formality to satisfy.
   * `parseEvent` calls `.parse()`, so an unknown key THROWS; the throw propagates out of
   * `persistWorkflowStep`, which runs in the agent's `onStepEnd`, so the step never settles and the
   * turn retries it forever. A task sits at `running` with zero completed steps and no error
   * anywhere, in every workspace. That is exactly what shipping these three keys without declaring
   * them here did, and it took production chat down until the schema caught up.
   *
   * Anything added to a step's metadata must be declared HERE first. The keys are also
   * browser-readable through `agent_task_events` RLS, per this block's own heading, so nothing
   * secret may ride along: counts, tool names and field paths only.
   */
  /**
   * ENG-478 D9 — the ask-quality measurement, declared HERE first per the warning above.
   *
   * Counts only, no operator text: this schema is browser-readable through `agent_task_events`
   * RLS, and a free-text answer is the operator's own words about their client's work.
   *
   * What it is actually for: "did the question change the output" is a study, not a counter, and
   * pretending a field measures it would be a hardcoded-zero metric. These are the cheap honest
   * proxies available on day one — an ask answered in free text every time has badly written
   * options, and one skipped every time is pure friction. Either finding says fix the questions,
   * not that the feature is working.
   */
  clarifyingAsk: z.strictObject({
    questionCount: z.number().int().min(1).max(3),
    optionAnswers: z.number().int().min(0).max(3),
    freeTextAnswers: z.number().int().min(0).max(3),
    skippedAnswers: z.number().int().min(0).max(3),
    /**
     * ENG-573 — how many pasted links the answer moved from `asked` back to `unresolved`. A count,
     * never the URLs. Optional so an event written before the field existed still parses.
     */
    askedUrlsReleased: z.number().int().min(0).max(100).optional(),
  }).optional(),
  toolActivityCount: z.number().int().min(0).max(100).optional(),
  toolSourceCounts: z.strictObject({
    content: z.number().int().min(0).max(1000),
    toolCalls: z.number().int().min(0).max(1000),
    toolResults: z.number().int().min(0).max(1000),
  }).optional(),
  /**
   * ENG-343 — `tool_input_rejected`, and DELIBERATELY NOT in `agentMessageMetadataSchema`.
   *
   * The three keys above were declared in the base schema on purpose, because a step's metadata
   * goes to both stores. These do not: a schema rejection is telemetry with no chat surface, and
   * widening a browser-readable chat schema for keys no message will ever carry is the mistake in
   * the other direction. One payload, two strict schemas — declare in the one that receives it.
   *
   * NAMES ONLY. The SDK's model-facing error text embeds the entire rejected input, so it is never
   * stored here and never logged; `tool-input-rejections.ts` extracts key names from the ajv
   * fragment alone. The bounds are encoded rather than assumed because a model-INVENTED key name is
   * itself model-authored text arriving in a row the workspace can read.
   */
  offendingKeys: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
  /**
   * ENG-848 — `research_widen_ignored`: the server ignored a model's `widen_search`. Token and one
   * flag only (whether the operator's words set the window) — no topic, no operator text.
   */
  widenSearchIgnored: z.strictObject({
    requested: z.enum(WIDEN_TOKENS),
    operatorSetWindow: z.boolean(),
    // Present when the token was CLAMPED (reduced, not dropped) — Andre's one-week rule.
    clampedTo: z.enum(WIDEN_TOKENS).optional(),
  }).optional(),
  /**
   * ENG-890 follow-up (PR #1247 review, finding 2) — `research_background_ignored`: the server dropped
   * `background_topics` parts the operator's own words never asked for. A count and a closed reason
   * only — no part text (model-written, about the client's topic) and no operator text.
   */
  backgroundIgnored: z.strictObject({
    count: z.number().int().min(1).max(20),
    reason: z.enum(['not_asked', 'unverifiable']),
  }).optional(),
  /** 1-based, per tool, within the turn — how many blind retries the model actually burned. */
  attempt: z.number().int().min(1).max(100).optional(),
  /** The arguments were not valid JSON, so no field list exists to record. */
  inputUnparsed: z.boolean().optional(),
  /** A key name was over 64 chars, or there were more than 20 of them. */
  keysTruncated: z.boolean().optional(),
  /**
   * The turn's steps carried the rejection fingerprint but the message scan found nothing.
   *
   * Emitted rather than skipped so a reworded SDK error message shows up as a loud discrepancy
   * instead of as a run of clean zeros that reads exactly like success.
   */
  couldNotObserve: z.boolean().optional(),
  /** How many steps showed the fingerprint, when the scan could not explain them. */
  fingerprintSteps: z.number().int().min(0).max(100).optional(),
})

const nonBlankString = (max: number) => z.string().min(1).max(max)
  .refine((value) => value.trim().length > 0, 'value cannot be blank')

const taskEventInputSchema = z.strictObject({
  taskId: z.string().uuid(),
  workspaceId: z.string().uuid(),
  eventKey: nonBlankString(200),
  eventType: nonBlankString(100),
  metadata: agentTaskEventMetadataSchema,
  toolCallId: nonBlankString(200).optional(),
  approvalId: z.string().uuid().optional(),
  effectId: z.string().uuid().optional(),
  providerExternalId: nonBlankString(500).optional(),
})

function parseEvent(input: AppendTaskEventInput) {
  const parsed = taskEventInputSchema.parse(input)
  const serialized = JSON.stringify(parsed.metadata)
  if (Buffer.byteLength(serialized, 'utf8') > 16 * 1024) throw new Error('metadata is too large')
  return parsed
}

function assertResult<T>(result: { data: T | null; error: { code?: string; message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  if (result.data === null) throw new Error('task event store returned no row')
  return result.data
}

export function createTaskEventStore(client?: AgentTaskEventStoreClient) {
  async function service(): Promise<AgentTaskEventStoreClient> {
    return client ?? createServiceClient()
  }

  return {
    async appendTaskEvent(input: AppendTaskEventInput): Promise<Record<string, unknown>> {
      const parsed = parseEvent(input)
      const db = await service()
      const inserted = await db.from('agent_task_events').insert({
        task_id: parsed.taskId, workspace_id: parsed.workspaceId, event_key: parsed.eventKey,
        event_type: parsed.eventType, metadata: parsed.metadata, tool_call_id: parsed.toolCallId ?? null,
        approval_id: parsed.approvalId ?? null, effect_id: parsed.effectId ?? null,
        provider_external_id: parsed.providerExternalId ?? null,
      }).select().single()
      if (!inserted.error) return assertResult(inserted) as Record<string, unknown>
      if (inserted.error.code !== '23505') throw new Error(inserted.error.message)
      const existing = await db.from('agent_task_events').select('*')
        .eq('task_id', parsed.taskId).eq('event_key', parsed.eventKey).single()
      return assertResult(existing) as Record<string, unknown>
    },
  }
}

export async function appendTaskEvent(input: AppendTaskEventInput): Promise<Record<string, unknown>> {
  return createTaskEventStore().appendTaskEvent(input)
}
