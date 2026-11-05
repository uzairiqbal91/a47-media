import type { z } from 'zod'

export const EXPECTED_AGENT_TOOLS = [
  'research_topic',
  // ENG-482 — DISCOVERY, and deliberately not research. Returns topic strings the operator picks
  // from; `research_topic` is still the only thing that can turn one into something citable.
  'scan_trending',
  // ENG-577 — DISCOVERY too, and the sibling `scan_trending` could never be: a scan reads what a
  // platform is discussing, this reads what ONE named account actually posted. Same posture —
  // chatter, ranked, never citable.
  'read_social_account',
  'search_articles',
  'generate_full_pipeline',
  'edit_carousel_image',
  // ENG-917 — the operator's answer about a "no illustrations" carousel's text-only slides.
  'resolve_no_photo_slides',
  // ENG-976 + ENG-453 — add slides to, or redo slides of, an existing carousel as a new version of it.
  'change_carousel_slides',
  'decompose_carousel_image',
  'get_carousel_layer_decompositions',
  'get_workspace_status',
  // ENG-404 U8 (R29) — the agent's half of the writer-inputs panel.
  'get_writer_inputs',
  // ENG-1527 — a keyword look-up into the client's knowledge shelf. Background, never a source.
  'search_knowledge',
  'review_content',
  'list_content_feed',
  'publish_content',
  'get_video_assembly',
  'reorder_video_scenes',
  'render_video',
  'generate_video',
  'resolve_partial_video',
  'reframe_as_opinion',
  'read_image_url',
  // ENG-775 — one social POST read back as context, free. X today; Threads/Facebook plug in here.
  'read_social_post',
  'read_attachment',
  'watch_video',
  // ENG-1936 — stills from a pasted YouTube video, shown as a chat gallery.
  'find_video_stills',
  // ENG-1182 — a repost reel made from chat ("make me a reel about this news"), and its progress.
  'make_reel',
  // ENG-1184 — no usable video: a photo slideshow of the story's carousel.
  'make_slideshow',
  'reel_status',
  'remember_desk_habit',
  // ENG-478 — the only way the agent asks the operator anything. Never offered to an unattended
  // run: `headless: 'forbidden'` strips it, and the executor refuses it again independently.
  'ask_operator',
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
/**
 * Product-level catalog switch. Workspace `enabledTools` cannot override this.
 *
 * - `active` — chat may be offered the tool when workspace policy allows
 * - `hidden` — not offered to the model; still executable for replay/internal delegation
 * - `retired` — not offered; `assertToolEnabled` refuses new calls
 */
export type ToolCatalogStatus = 'active' | 'hidden' | 'retired'
export type ToolHeadlessPolicy = 'allowed' | 'forbidden'

export interface AgentEffectCheckpointContract {
  readonly schema: z.ZodType<unknown>
  readonly renderSafeCheckpoint: (checkpoint: unknown) => Record<string, unknown>
}

export interface AgentToolRegistration<I, O> {
  readonly name: AgentToolName
  readonly version: number
  /** Operator-facing progress phrase. Source of `TOOL_LABELS`. */
  readonly label: string
  readonly description: string
  readonly inputSchema: z.ZodType<I>
  /** Older command decoders retained only for already-issued durable calls. */
  readonly replayInputSchemas: Readonly<Partial<Record<number, z.ZodType<unknown>>>>
  readonly outputSchema: z.ZodType<O>
  readonly safeOutputSchema: z.ZodType<unknown>
  readonly executionClass: ToolExecutionClass
  readonly approval: ApprovalPolicy
  readonly availability: ToolAvailability
  readonly catalogStatus: ToolCatalogStatus
  readonly headless: ToolHeadlessPolicy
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
  | 'privateArgAllowedFields' | 'renderSafeResult' | 'catalogStatus' | 'headless'> & {
  version?: number
  replayInputSchemas?: Readonly<Partial<Record<number, z.ZodType<unknown>>>>
  privateArgAllowedFields?: readonly string[]
  catalogStatus?: ToolCatalogStatus
  headless?: ToolHeadlessPolicy
}
