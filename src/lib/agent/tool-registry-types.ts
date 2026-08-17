import type { z } from 'zod'

export const EXPECTED_AGENT_TOOLS = [
  'research_topic',
  'search_articles',
  'generate_full_pipeline',
  'edit_carousel_image',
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
  'remember_desk_habit',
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
  /** Older command decoders retained only for already-issued durable calls. */
  readonly replayInputSchemas: Readonly<Partial<Record<number, z.ZodType<unknown>>>>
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

export type RegistrationInput = Omit<AgentToolRegistration<unknown, unknown>,
  'version' | 'replayInputSchemas' | 'outputSchema' | 'safeOutputSchema' | 'operationCheckpoints'
  | 'privateArgAllowedFields' | 'renderSafeResult'> & {
  version?: number
  replayInputSchemas?: Readonly<Partial<Record<number, z.ZodType<unknown>>>>
  privateArgAllowedFields?: readonly string[]
}
