import { WorkflowAgent, type ModelCallStreamPart } from '@ai-sdk/workflow'
import { isStepCount, type ModelMessage, type StepResult } from 'ai'
import { FatalError, getWorkflowMetadata, getWritable, RetryableError, sleep } from 'workflow'
import { start } from 'workflow/api'
import { z } from 'zod'
import { agentModelFor, executionPolicyFor, meterTagFor, previewStepBudget, assertWorkspaceExecutionTask, type AgentExecutionProfile } from '@/lib/agent/execution-profile'
import { isTalkOnlyMessage, shouldReplaceConversationTitle, usableGeneratedTitle } from '@/lib/agent/conversation-title'
import { toolsShownForMessage } from '@/lib/agent/tool-bundle'

import {
  AGENT_RUNTIME,
  COMPUTE_SLOT_TIMEOUT_ERROR_CODE,
  type BindWorkflowRunResult,
  type AgentTurnWorkflowInput,
} from '@/lib/agent/durable/contracts'
import {
  bindWorkflowRun,
  acquireComputeSlot,
  beginWait,
  releaseComputeSlot,
  markTaskTerminal,
  markWaitingForSlot,
  type BeginWaitInput,
  type MarkTaskTerminalInput,
} from '@/lib/agent/durable/task-store'
import { settleTaskCancellation } from '@/lib/agent/durable/cancellation'
import {
  ARTICLE_SHAPE_MAX_GENERATION_TOOLS_SEEN,
  ARTICLE_SHAPE_MAX_HEADING_COUNT,
  ARTICLE_SHAPE_MAX_READER_WORDS,
  GENERATION_TOOL_NAMES,
  upsertTaskMessage,
  type ArticleShapeDetection,
  type GenerationToolName,
  type UpsertTaskMessageInput,
} from '@/lib/agent/durable/message-store'
import { classifyArticleShape } from '@/lib/content/article-shape'
import {
  createApprovalStore,
  type CreateApprovalInput,
} from '@/lib/agent/durable/approval-store'
import {
  appendTaskEvent,
  type AppendTaskEventInput,
} from '@/lib/agent/durable/task-event-store'
import type { AgentApprovalWakeResult, AgentTaskInputWakeResult } from './agent-turn-hooks'
import { createApprovalWaitHook, createTaskInputWaitHook } from './agent-turn-hooks'
import {
  CLARIFYING_QUESTION_EXPIRY_HOURS,
  clarifyingAnswerSetSchema,
  formatAnswersForModel,
  formatInterviewForTranscript,
  formatProseInterviewForTranscript,
  hasSkippedAnswer,
  askResultAnswersForPipeline,
  applyOperatorAnswersToPipelineArgs,
  type ClarifyingQuestion,
} from '@/lib/agent/clarifying-questions'
import type { CreateQuestionSetInput } from '@/lib/agent/durable/approval-store'
import {
  assistantTextFromModelMessages,
  finalAssistantReply,
  historyToModelMessages,
  workflowAssistantEventKey,
  workflowInterviewEventKey,
  workflowStepEventKey,
  workflowToolCallMessageEventKey,
  workflowToolResultEventKey,
  type AgentHistoryRow,
} from '@/lib/agent/durable/workflow-messages'
import { stripHeadlessOperatorBlock } from '@/lib/automation/client-visible-instruction'
import { asksForQuestionsFirst } from '@/lib/agent/questions-first'
import { briefNeedsClarifyingQuestion } from '@/lib/agent/vague-brief'
import { callOpenRouter } from '@/lib/ai'
import { createOpenRouterWorkflowModel } from '@/lib/ai/openrouter-workflow-model'
import { createServiceClient } from '@/lib/supabase/service'
import {
  attachmentManifestFor,
  attachmentsForTurn,
  type ChatAttachmentRef,
} from '@/lib/agent/chat-attachments'
import {
  resolveWorkspaceActor,
  type WorkspaceActorResult,
} from '@/lib/workspace/resolve-workspace-actor'
import {
  looksLikeExplicitRemember,
  rememberDeskHabitHandledInMessages,
  shouldRunPassiveNap,
} from '@/lib/chat-preferences/detect'
import {
  clearPassiveNapStamp,
  passiveNapRanRecently,
  stampPassiveNap,
} from '@/lib/chat-preferences/dream-state'
import { countConversationUserMessages } from '@/lib/chat-preferences/store'
import type { PreferenceNapInput } from '@/lib/chat-preferences/types'
import {
  createWorkflowToolAdapters,
  createPreviewWorkflowToolAdapters,
  withRejectionLearning,
  type AgentRejectionToLearn,
  type AskWorkflowOperator,
  type ExecuteLocalWorkflowTool,
  type PrepareWorkflowApproval,
  type RequestWorkflowApproval,
  type SendWorkflowEffectCommand,
  type WaitForSubmittedWorkflowEffect,
  submittedEffectWaitSeconds,
} from './agent-tool-adapters'
import { type AgentToolName } from '@/lib/agent/tool-registry'
import { loadEnabledTools } from '@/lib/agent/tool-policy'
import { preferenceNapWorkflow } from './preference-nap'
import {
  automationDraftSummary,
  automationNothingNewSummary,
  automationStopReason,
  createAutomationFinishLine,
  NOTHING_NEW_REASON,
} from '@/lib/agent/automation-finish-line'
import {
  collectToolInputRejections,
  TOOL_INPUT_REJECTED,
  toolInputRejectedEventKey,
  type ToolInputRejection,
} from '@/lib/agent/durable/tool-input-rejections'
import {
  createRepeatedFailureGuard,
  failedToolCallsFromMessages,
  noReplyFallbackText,
  toolErrorFromOutput,
  toolSuccessFromOutput,
  type RepeatedFailureGuard,
} from '@/lib/agent/tool-outcome'
import { TOOL_LABELS } from '@/lib/agent/tool-labels'

const MAX_CONVERSATION_MESSAGES = 20
const ACTIVE_LEASE_SECONDS = 120
const MAX_ACTIVE_EXECUTION_MS = 30 * 60 * 1_000
const APPROVAL_EXPIRY_HOURS = 24
/**
 * ENG-1001 — how long a turn waits in line when its workspace's compute slots are all busy, and how
 * often it looks for a free one. Ten minutes is Andre's call: long enough to outlast an ordinary
 * carousel, short enough that a stuck line is reported while the operator is still there.
 */
export const COMPUTE_SLOT_QUEUE_MS = 10 * 60 * 1_000
export const COMPUTE_SLOT_RETRY_SECONDS = 10
/**
 * The duration above is measured on the workflow clock, which moves with each recorded event. The
 * attempt cap is a backstop only, so a clock that somehow stood still could not loop forever; it
 * allows twice the attempts the duration needs and should never be what ends a wait.
 */
const MAX_COMPUTE_SLOT_ATTEMPTS = 2 * Math.ceil(COMPUTE_SLOT_QUEUE_MS / (COMPUTE_SLOT_RETRY_SECONDS * 1_000))

/** What the operator reads when the line never moved. Plain, and says what to do next. */
export const COMPUTE_SLOT_TIMEOUT_NOTICE =
  'I couldn\'t start this request. This workspace already had 3 requests running, and none of them '
  + 'finished in the 10 minutes I waited for a free slot. Nothing was made and nothing was charged. '
  + 'Send it again once one of the others is done.'

/** The same, for a turn that had already started and was waiting to carry on. */
export const COMPUTE_SLOT_TIMEOUT_MID_TURN_NOTICE =
  'I had to stop partway through this request. When I came back from waiting, this workspace\'s '
  + '3 slots stayed busy for 10 minutes, so I couldn\'t carry on. Anything already made is saved. '
  + 'Ask me to continue once one of the other requests is done.'

const agentTurnWorkflowInputSchema = z.strictObject({
  taskId: z.string().uuid(),
})

export type AgentTurnResult =
  | { status: 'duplicate_start'; taskId: string; runId: string }
  | { status: 'completed'; taskId: string }
  /** ENG-1001 — waited the whole queue window for a compute slot; the operator has been told. */
  | { status: 'capacity_timeout'; taskId: string }
  /**
   * ENG-1018 — the operator pressed Stop while the turn was parked; the chat already says so.
   * `stopped`, not `cancelled`: the task's own status is whatever the cancellation settlement made
   * it (`cancelled`, or still `cancelling` / `needs_reconciliation` with a paid step in flight).
   */
  | { status: 'stopped'; taskId: string }

export interface ChargeTurnUsageInput {
  taskId: string
  workspaceId: string
  actorUserId: string
  triggerType: string
  executionProfile: string
}

export interface ProductionTaskRow {
  executionProfile?: AgentExecutionProfile
  previewSessionId?: string | null
  previewClientSlug?: string | null
  id: string
  workspaceId: string
  actorUserId: string
  conversationId: string | null
  /**
   * 'chat' | 'automation' | 'cron'. Loaded for ONE reason: it is the second, independent
   * unattended guard for `ask_operator` (ENG-478 D7). The first guard — `headless: 'forbidden'`
   * plus the task's `forbiddenTools` — keeps the tool out of the model's definitions, but
   * tool-policy.ts's own docblock says a model can emit a call for a name it was never offered.
   * Deriving the second check from the same strip list would make it the same check twice.
   */
  triggerType: string
  input: {
    message?: unknown
    attachments?: unknown
    forbiddenTools?: unknown
  } | null
  status: string
}

export type LoadedAgentSystemPrompt = {
  prompt: string
  /** Workspace policy set from the same durable prompt step. Includes hidden names. */
  enabledTools: AgentToolName[]
}

/** ENG-1838 — talk skips House Lens and the tool list. A real brief never uses this. */
export const GREETING_FAST_PATH_INSTRUCTION =
  'You are the Mission Control chat. Answer in one or two short sentences. Do not call tools. Do not start work.'

export type LoadedProductionAgentTurn = {
  task: ProductionTaskRow
  systemPrompt: string
  enabledTools: AgentToolName[]
  messages: ModelMessage[]
  inputMessageCount: number
  userInstruction: string
  /** Set when the message is talk only. The stream then gets no tools. */
  greetingFastPath?: boolean
}

export type WorkflowAgentStep = Pick<
  StepResult<any, any>,
  'stepNumber' | 'text' | 'finishReason' | 'model' | 'usage' | 'toolResults'
>
  // OPTIONAL on purpose. Which of these the durable runtime populates is the open question this
  // telemetry exists to answer — requiring them would force every constructor to assert a shape
  // nobody has confirmed. `toolActivityForStep` reads all three and tolerates any being absent.
  & Partial<Pick<StepResult<any, any>, 'toolCalls' | 'content'>>

export type WorkflowAgentStepEnd = (step: WorkflowAgentStep) => Promise<void>

interface AgentStreamResult {
  messages: ModelMessage[]
  inputMessageCount: number
  /** ENG-2185 — the last step's text when that step replied and completed (`stepRepliedAndCompleted`), else null. */
  completedReply?: string | null
}

/**
 * ENG-848 (A6a) — an optional stop condition fed by tool results. `observe` sees every tool's
 * result as the adapters return it; `reached` is checked by the agent loop after each step.
 */
export interface AgentStreamFinishLine {
  observe: (toolName: string, result: unknown) => void
  reached: () => boolean
}

export type ApprovalRequestRow = Record<string, unknown> & {
  id: string
  task_id?: string
  tool_call_id?: string
  action_hash?: string
  status?: string
  expires_at?: string
}

export interface ProductionAgentRuntime {
  bindWorkflowRun: typeof bindWorkflowRun
  loadTask: (taskId: string) => Promise<ProductionTaskRow | null>
  resolveActor: (
    workspaceId: string,
    actorUserId: string,
  ) => Promise<WorkspaceActorResult | { ok: true }>
  buildSystemPrompt: (
    workspaceId: string,
    actorUserId: string,
  ) => Promise<LoadedAgentSystemPrompt>
  loadHistory: (conversationId: string | null, limit?: number) => Promise<AgentHistoryRow[]>
  buildPreviewPrompt: (task: ProductionTaskRow) => Promise<string>
  /** The most recent attachments from EARLIER in this conversation, for the carry-forward. */
  loadPriorAttachments: (
    conversationId: string | null,
    beforeTaskId: string,
  ) => Promise<{ attachments: ChatAttachmentRef[]; uploadedAt: string } | null>
  generateConversationTitle: (
    conversationId: string,
    userInstruction: string,
    attribution?: { workspaceId: string; taskId: string; publisherId: string },
  ) => Promise<string | null>
  enqueuePreferenceNap: (input: PreferenceNapInput) => Promise<{ started: boolean }>
  upsertMessage: (input: UpsertTaskMessageInput) => Promise<unknown>
  appendEvent: (input: AppendTaskEventInput) => Promise<unknown>
  markTaskTerminal: (input: MarkTaskTerminalInput) => Promise<boolean>
  beginWait: (input: BeginWaitInput) => Promise<number>
  createApprovalRequest: (input: CreateApprovalInput) => Promise<ApprovalRequestRow>
  loadApprovalRequest: (approvalId: string) => Promise<ApprovalRequestRow | null>
  waitForApprovalDecision: (input: {
    taskId: string
    waitSequence: number
  }) => Promise<AgentApprovalWakeResult>
  createQuestionSet: (input: CreateQuestionSetInput) => Promise<Record<string, unknown>>
  closeQuestionSet: (input: {
    taskId: string
    waitSequence: number
    status: 'answered' | 'expired'
  }) => Promise<unknown>
  loadTaskInput: (inputId: string) => Promise<{ content: unknown; wait_sequence: number } | null>
  waitForOperatorAnswers: (input: {
    taskId: string
    waitSequence: number
  }) => Promise<AgentTaskInputWakeResult | { outcome: 'expired' }>
  /**
   * ENG-1211 — register the durable hook BEFORE the question row is visible. `createQuestionSet` is
   * what makes Asking you clickable. `createHook()` alone does not register the token; the arm
   * must suspend (`hook.getConflict()`) before that row, or a click resumes a token the workflow
   * has not committed and the operator sees "Hook not found".
   */
  armOperatorAnswerHook?: (input: {
    taskId: string
    waitSequence: number
  }) => Promise<{ pending: Promise<AgentTaskInputWakeResult | { outcome: 'expired' }> }>
  /**
   * ENG-573 / ENG-478 — after the operator answers in-turn, every pasted link waiting in `asked`
   * goes back to `unresolved` in the persisted turn state, so the research they just approved is
   * not refused for the rest of the turn. Returns how many links were released.
   */
  releaseAskedUrls: (taskId: string, workspaceId: string) => Promise<number>
  acquireComputeSlot: (taskId: string, claimOwner: string, leaseSeconds?: number) => Promise<boolean>
  releaseComputeSlot: (taskId: string, claimOwner: string) => Promise<boolean>
  /** ENG-1001 — park the task as `waiting` / `waiting_for_slot` while it waits in line. */
  markWaitingForSlot: (taskId: string) => Promise<boolean>
  /**
   * ENG-1018 — finish a Stop the workflow noticed itself. Goes through the same settlement as the
   * cancel route, so a task with a paid step still in flight stays `cancelling` (or goes to
   * `needs_reconciliation`) instead of being called cancelled or failed.
   */
  settleCancellation: (taskId: string) => Promise<unknown>
  /**
   * ENG-1144 — charge the finished turn's exact model cost × 2.25 to whoever pays for the workspace.
   * Once per task (idempotent). Optional so a test runtime need not provide it.
   */
  chargeTurnUsage?: (input: ChargeTurnUsageInput) => Promise<unknown>
  executeLocalTool: ExecuteLocalWorkflowTool
  sendEffectCommand: SendWorkflowEffectCommand
  prepareApproval: PrepareWorkflowApproval
  runAgentStream: (
    input: LoadedProductionAgentTurn & {
      writable?: WritableStream<ModelCallStreamPart>
      onStepEnd?: WorkflowAgentStepEnd
      waitForSubmittedEffect?: WaitForSubmittedWorkflowEffect
      requestApproval?: RequestWorkflowApproval
      askOperator?: AskWorkflowOperator
      finishLine?: AgentStreamFinishLine
      /** ENG-1001 — checked after every step; true ends the loop before another model call. */
      stopTurn?: () => boolean
      /** ENG-1336 — counts identical tool failures; tripped ends the loop. */
      repeatedFailures?: RepeatedFailureGuard
    },
  ) => Promise<AgentStreamResult>
  now: () => Date
}

function safeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 1_000) : 'Agent task failed'
}

function usageMetadata(step: WorkflowAgentStep) {
  const usage = step.usage
  return {
    inputTokens: typeof usage?.inputTokens === 'number' ? usage.inputTokens : undefined,
    outputTokens: typeof usage?.outputTokens === 'number' ? usage.outputTokens : undefined,
    totalTokens: typeof usage?.totalTokens === 'number' ? usage.totalTokens : undefined,
  }
}

/**
 * ENG-499 - the citations a tool result carried, bounded for storage.
 *
 * Mirrors `sourcesFromToolResult` in `chat-tool-group.ts`, which is a client module and must not be
 * imported into the workflow. Both spellings are read for the same reason it reads both: tools
 * return `{ success, data }`, but an unwrapped result is what the tests produce.
 *
 * Capped at the 8 the chip strip renders and reduced to the four fields it actually shows, so a
 * research payload of any size costs a fixed, small amount of row. This is a DISPLAY record, not
 * the provenance of record - stored sources for publishing live in `content_outputs`.
 */
function citedSourcesFromOutput(output: unknown): Record<string, string>[] | undefined {
  const wrapped = output as { type?: unknown; value?: unknown } | undefined
  const peeled = wrapped?.type === 'json' && 'value' in (wrapped ?? {}) ? wrapped.value : output
  const envelope = peeled as { sources?: unknown; data?: { sources?: unknown } } | undefined
  const found = envelope?.data?.sources ?? envelope?.sources
  if (!Array.isArray(found)) return undefined
  const kept: Record<string, string>[] = []
  for (const entry of found.slice(0, 8)) {
    const source = entry as Record<string, unknown>
    const url = typeof source?.url === 'string' ? source.url : ''
    // `sourceSchema` demands a PARSEABLE url and it is strict, so a malformed one does not degrade
    // the chip - it throws inside `upsertMessage`, `persistToolCallChips` swallows it, and the whole
    // row is lost. Skipping the entry costs one citation; letting it through costs the step.
    if (!url || url.length > 2048) continue
    try { new URL(url) } catch { continue }
    const text = (field: string, max: number): string | undefined => {
      const value = source[field]
      return typeof value === 'string' && value ? value.slice(0, max) : undefined
    }
    kept.push({
      url,
      // REQUIRED by `sourceSchema`, which permits empty but not absent.
      title: text('title', 500) ?? '',
      ...(text('source_name', 200) ? { source_name: text('source_name', 200)! } : {}),
      ...(text('published_date', 100) ? { published_date: text('published_date', 100)! } : {}),
    })
  }
  return kept.length ? kept : undefined
}

function toolResultIdentity(result: unknown): {
  toolCallId?: string
  toolName?: string
  success?: boolean
  sources?: Record<string, string>[]
  error?: string
} {
  if (!result || typeof result !== 'object') return {}
  const record = result as Record<string, unknown>
  const success = record.type === 'tool-error' ? false : toolSuccessFromOutput(record.output)
  return {
    sources: citedSourcesFromOutput(record.output),
    toolCallId: typeof record.toolCallId === 'string' ? record.toolCallId : undefined,
    toolName: typeof record.toolName === 'string' ? record.toolName : undefined,
    success,
    error: success !== false ? undefined : toolErrorFromOutput(record.type === 'tool-error' ? record.error : record.output),
  }
}

/**
 * Every tool this step touched, from all three places the SDK might put it.
 *
 * `toolResults` alone was the original source, and it produced ZERO rows across the whole life of
 * the table — a `tool_step_result` event has never once been written, so a tool failure has no
 * durable trace anywhere and the four `AI_InvalidToolInputError` blocks an operator reported had to
 * be reconstructed from step numbers and token deltas. Which array the durable runtime populates is
 * not something this code should have to be right about, so it reads `content`'s `tool-call` /
 * `tool-result` parts AND `toolCalls` AND `toolResults`, merging by `toolCallId`. A call seen only
 * as a `tool-call` still yields a row (with no `success`), because "the model asked for this and
 * nothing came back" is exactly the state that was previously invisible.
 */
type ToolActivityIdentity = {
  toolCallId: string
  toolName?: string
  success?: boolean
  sources?: Record<string, string>[]
  error?: string
}

function toolActivityForStep(step: WorkflowAgentStep): ToolActivityIdentity[] {
  const merged = new Map<string, ToolActivityIdentity>()
  const absorb = (entry: unknown) => {
    const identity = toolResultIdentity(entry)
    if (!identity.toolCallId) return
    const existing = merged.get(identity.toolCallId)
    merged.set(identity.toolCallId, {
      toolCallId: identity.toolCallId,
      toolName: identity.toolName ?? existing?.toolName,
      success: identity.success ?? existing?.success,
      // A `tool-call` part carries no output, so the sources arrive with the LATER `tool-result`
      // for the same id. Keeping whichever side has them is what survives that merge order.
      sources: identity.sources ?? existing?.sources,
      error: identity.error ?? existing?.error,
    })
  }
  for (const part of (step.content ?? []) as unknown[]) {
    const type = (part as { type?: unknown })?.type
    if (type === 'tool-call' || type === 'tool-result' || type === 'tool-error') absorb(part)
  }
  for (const call of (step.toolCalls ?? []) as unknown[]) absorb(call)
  for (const result of (step.toolResults ?? []) as unknown[]) absorb(result)
  return [...merged.values()]
}

/**
 * ENG-924 — a step that wrote the reply and called only `complete_task` IS the turn's reply.
 *
 * The model often writes its whole answer and calls `complete_task` in the same step. That tool's
 * result tells it nothing new, so the next model call only says the answer again: every doubled
 * chat reply on production on 1–2 Oct (12 of 12) had this shape. The loop stops on such a step.
 * A step that called another tool beside it has not seen that tool's result yet, and a
 * `complete_task` with no text still owes its reply, so both keep going.
 *
 * "Only" must count the calls the SDK threw out for bad input, and a step result never shows them
 * (`buildStepResult` drops `invalid` calls). So the step's own view is not enough: each
 * `complete_task` call must also be in `soleCompletionCallIds`, which `observeSoleCompletions`
 * fills from the full assistant message the tool is handed. Otherwise a refused call beside
 * `complete_task` would end the turn before the model could read the refusal.
 */
export function stepRepliedAndCompleted(
  step: WorkflowAgentStep | undefined,
  soleCompletionCallIds: ReadonlySet<string>,
): boolean {
  if (!step?.text?.trim()) return false
  const activity = toolActivityForStep(step)
  return activity.length > 0 && activity.every((entry) =>
    entry.toolName === 'complete_task' && soleCompletionCallIds.has(entry.toolCallId))
}

function completionWasTheOnlyCall(options: unknown): string | null {
  const { toolCallId, messages } = (options ?? {}) as { toolCallId?: unknown; messages?: unknown }
  if (typeof toolCallId !== 'string' || !Array.isArray(messages)) return null
  const reply = [...messages].reverse().find((message) => (message as { role?: unknown })?.role === 'assistant') as
    { content?: unknown } | undefined
  const calls = (Array.isArray(reply?.content) ? reply.content : [])
    .filter((part) => (part as { type?: unknown })?.type === 'tool-call') as Array<{ toolCallId?: unknown; toolName?: unknown }>
  return calls.some((call) => call.toolCallId === toolCallId)
    && calls.every((call) => call.toolName === 'complete_task')
    ? toolCallId
    : null
}

/**
 * ENG-924 — note each `complete_task` call that was the only tool call of its step, valid or not.
 * Runs in the workflow context like `observeToolResults`, on the messages the SDK hands the tool,
 * so replay records the same ids.
 */
export function observeSoleCompletions<T extends Record<string, { execute: (...args: any[]) => Promise<unknown> }>>(
  tools: T,
  soleCompletionCallIds: Set<string>,
): T {
  const completion = tools.complete_task
  if (!completion) return tools
  return {
    ...tools,
    complete_task: {
      ...completion,
      execute: async (...args: any[]) => {
        const sole = completionWasTheOnlyCall(args[1])
        if (sole) soleCompletionCallIds.add(sole)
        return await completion.execute(...args)
      },
    },
  }
}

/**
 * ENG-1004 — the tools a turn may run before it has asked the questions the operator asked for:
 * looking at material, and the control tools. An ALLOW list on purpose: every other tool makes or
 * changes a piece (generate_full_pipeline, generate_video, edits, renders, review, publish), and a
 * tool added later is held by default rather than slipping past a list of names it was never added to.
 */
export const TOOLS_ALLOWED_BEFORE_THE_ASK: ReadonlySet<string> = new Set([
  'ask_operator',
  'complete_task',
  'remember_desk_habit',
  'research_topic',
  'scan_trending',
  'read_social_account',
  'search_articles',
  'read_image_url',
  'read_social_post',
  'read_attachment',
  'watch_video',
  'get_workspace_status',
  'reel_status',
  'get_writer_inputs',
  'search_knowledge',
  'list_content_feed',
  'get_video_assembly',
  'get_carousel_layer_decompositions',
])

export const QUESTIONS_FIRST_HOLD =
  'The operator asked you to ask them questions BEFORE making anything, and you have not asked yet. '
  + 'Nothing was made. Call ask_operator now with your questions (put them there, not in your reply), '
  + 'then make the piece from their answers.'

export const QUESTIONS_FIRST_COMPLETION_HOLD =
  'Not complete: the operator asked you to ask them questions first, and questions written in your '
  + 'reply end the turn without waiting for them. Call ask_operator now with those questions; do not '
  + 'write them out again. After they answer, make what they asked for.'

export const FORMAT_MISSING_HOLD =
  'The operator left a choice that would change the piece (the format, which topic, photos, '
  + 'audience, opinion vs reported, or length/shape) and you have not asked yet. Nothing was made. '
  + 'Call ask_operator now with that choice (put it there, not in your reply). After they answer, '
  + 'put their chosen words into generate_full_pipeline as modality, format_description, '
  + 'photo_policy, and instructions so the piece follows the pick.'

export const FORMAT_MISSING_COMPLETION_HOLD =
  'Not complete: the operator left a choice that would change the piece, and questions written in '
  + 'your reply end the turn without waiting for them. Call ask_operator now with that choice; do '
  + 'not write it out again. After they answer, make the piece from their answer.'

/**
 * ENG-1004 — when the operator's message asks to be asked first, hold every piece-making tool until
 * `ask_operator` has come back. The system prompt says so too, but on production its "when the
 * request is clear enough to act on, act" won (piece 3799dd8d), so this is the guard that holds.
 *
 * A refusal is a RETURNED tool result, never a throw: a throw inside a tool becomes prose the model
 * may ignore, and this runs in the workflow context (like `observeSoleCompletions`), so the refusal
 * the model reads is exactly this string and a replay rebuilds the same `asked` state.
 *
 * `complete_task` is held ONCE. A step that writes questions in prose and calls `complete_task` ends
 * the turn (ENG-924's `stepRepliedAndCompleted`) without waiting for the answers; a refused call is
 * never recorded as a sole completion, so the model reads the refusal and asks through the tool. Once
 * only, so a model that will not ask can still finish its turn instead of looping to the step limit.
 *
 * Not covered: a step that writes questions as prose and calls no tool at all ends the turn the
 * usual way. The operator is still asked before anything is made; they answer in a new turn.
 */
export function holdPieceToolsUntilAsked<T extends Record<string, { execute: (...args: any[]) => Promise<unknown> }>>(
  tools: T,
  armed: boolean,
  copy: { hold?: string; completionHold?: string } = {},
): T {
  if (!armed || !tools.ask_operator) return tools
  const hold = copy.hold ?? QUESTIONS_FIRST_HOLD
  const completionHold = copy.completionHold ?? QUESTIONS_FIRST_COMPLETION_HOLD
  let asked = false
  let completionHeld = false
  return Object.fromEntries(Object.entries(tools).map(([name, tool]) => {
    if (name === 'ask_operator') {
      return [name, {
        ...tool,
        execute: async (...args: any[]) => {
          const result = await tool.execute(...args)
          // Any answer, even a skip, is the operator having been asked. A throw is not.
          asked = true
          return result
        },
      }]
    }
    if (name === 'complete_task') {
      return [name, {
        ...tool,
        execute: async (...args: any[]) => {
          if (asked || completionHeld) return await tool.execute(...args)
          completionHeld = true
          return { success: false, error: completionHold }
        },
      }]
    }
    if (TOOLS_ALLOWED_BEFORE_THE_ASK.has(name)) return [name, tool]
    return [name, {
      ...tool,
      execute: async (...args: any[]) => {
        if (asked) return await tool.execute(...args)
        console.info('[agent-turn] questions-first hold refused a tool', { toolName: name })
        return { success: false, error: hold }
      },
    }]
  })) as T
}

/**
 * ENG-1205 — after a pick, put those words on `generate_full_pipeline.instructions` so the writer
 * follows the answer, not only the chip. Runs even when the questions-first hold is not armed
 * (named format + an open audience still asks, then writes).
 */
export function carryOperatorAnswersIntoPipeline<T extends Record<string, { execute: (...args: any[]) => Promise<unknown> }>>(
  tools: T,
): T {
  if (!tools.ask_operator || !tools.generate_full_pipeline) return tools
  let answers = ''
  return {
    ...tools,
    ask_operator: {
      ...tools.ask_operator,
      execute: async (...args: any[]) => {
        const result = await tools.ask_operator.execute(...args)
        const next = askResultAnswersForPipeline(result)
        if (next) answers = next
        return result
      },
    },
    generate_full_pipeline: {
      ...tools.generate_full_pipeline,
      execute: async (args: unknown, ...rest: any[]) => {
        return tools.generate_full_pipeline.execute(
          applyOperatorAnswersToPipelineArgs(args, answers),
          ...rest,
        )
      },
    },
  }
}

function isGenerationTool(name: string | undefined): name is GenerationToolName {
  return (GENERATION_TOOL_NAMES as readonly string[]).includes(name ?? '')
}

type GenerationActivitySnapshot = {
  generationSucceeded: boolean
  failedGenerationTools: GenerationToolName[]
  generationToolsSeen: number
}

/**
 * What the turn's own tool activity says about generation — ENG-314's exemption (R7).
 *
 * A reply persisted after a generation tool SUCCEEDED is exempt from the article-shape record: the
 * operator has a real saved piece, so headed prose in the same turn is a summary of it, not a
 * substitute for it. There is nothing in the schema to ask instead — `agent_tasks` and `runs` have
 * no linkage, and the reaper sweeps them independently — so the answer has to come from the turn.
 *
 * THIS LIVES IN THE ORCHESTRATOR SCOPE, and it must. It is rebuilt from zero on every replay and
 * refilled by the replayed `onStepEnd` calls, which is exactly why it survives an
 * `external_effect` suspension: `onStepEnd` is a raw function passed to `agent.stream()`, so by
 * `docs/solutions/integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md`
 * it cannot be crossing a `'use step'` boundary — the stream loop runs in the orchestrating
 * generator, which replays. Nothing here crosses a boundary; nothing here is `'use step'`.
 *
 * MEASURED ON PRODUCTION, 2026-08-18 — READ THIS BEFORE TRUSTING `generationSucceeded`:
 * across all 99 `agent_step_completed` rows carrying `toolSourceCounts`, every tool-bearing step
 * reported `{content: 1, toolCalls: 1, toolResults: 0}`, and all 58 `tool_step_result` rows carry
 * `toolName` with NO `success` key at all. So today the runtime hands `onStepEnd` the tool's NAME
 * but never its OUTCOME: `generationSucceeded` is always false in production and
 * `failedGenerationTools` is always empty, no matter what actually happened.
 *
 * That is why `generationToolsSeen` is on the record and why the count query must read it. A record
 * with `generationToolsSeen > 0` and an empty `generationToolFailed` is the blind case — the turn
 * called a generation tool and the detector could not see how it ended — not evidence that the tool
 * failed. Widening the outcome signal means teaching `toolResultIdentity` a source that production
 * actually populates; the records are what will show whether that is worth doing.
 */
function createGenerationActivityAccumulator() {
  // Keyed by `toolCallId`, so the same call seen as a `tool-call` in one step and a `tool-result`
  // in the next counts once, and a replayed step does not inflate the count.
  const generationCalls = new Map<string, GenerationToolName>()
  const failed = new Set<GenerationToolName>()
  let succeeded = false

  return {
    absorb(activity: ReturnType<typeof toolActivityForStep>): void {
      for (const entry of activity) {
        if (!isGenerationTool(entry.toolName)) continue
        generationCalls.set(entry.toolCallId, entry.toolName)
        if (entry.success === true) succeeded = true
        if (entry.success === false) failed.add(entry.toolName)
      }
    },
    snapshot(): GenerationActivitySnapshot {
      return {
        generationSucceeded: succeeded,
        failedGenerationTools: [...failed],
        generationToolsSeen: generationCalls.size,
      }
    },
  }
}

/**
 * The article-shape record for a reply, or nothing — ENG-314 (R8, KTD4).
 *
 * A DETECTOR MAY NEVER END A TURN. This is the same blast radius as the telemetry block below: it
 * runs inside the agent's `onStepEnd`, so anything thrown here escapes into the workflow, the step
 * never settles, and the task sits at `running` forever showing the operator a spinner. Every
 * failure mode here resolves to "write no record and deliver the reply" — a missing record is a
 * gap in a measurement, a thrown one is an outage.
 *
 * THE CATCH NEVER LOGS THE REPLY. Not the text, not an excerpt, not the classified string: the
 * accepted disclosure surface for this feature is one metadata key on a row the workspace owner can
 * already read (KD5). Logs have a wider audience and a longer retention than that, and the text in
 * question is a client's draft prose.
 */
function articleShapeMetadata(input: {
  text: string
  activity: GenerationActivitySnapshot
  taskId: string
  stepNumber: number
  now: () => Date
}): { articleShapeDetection?: ArticleShapeDetection } {
  try {
    if (input.activity.generationSucceeded) return {}
    const shape = classifyArticleShape(input.text)
    if (!shape.isArticleShaped) return {}
    // CLAMPED TO THE SCHEMA'S OWN CEILINGS, not to what a reply is expected to contain. An
    // out-of-range count would not lose the record — it would throw in the strict schema, and
    // `persistAssistantText` is fail-loud, so the step would never settle and chat would hang.
    // A measurement must not be able to do that; the clamp is what makes it structurally unable to.
    return {
      articleShapeDetection: {
        headingCount: Math.min(shape.headingCount, ARTICLE_SHAPE_MAX_HEADING_COUNT),
        readerWords: Math.min(shape.readerWords, ARTICLE_SHAPE_MAX_READER_WORDS),
        generationToolFailed: input.activity.failedGenerationTools,
        generationToolsSeen: Math.min(
          input.activity.generationToolsSeen,
          ARTICLE_SHAPE_MAX_GENERATION_TOOLS_SEEN,
        ),
        detectedAt: input.now().toISOString(),
      },
    }
  } catch (error) {
    console.error('[agent-turn] article shape not classified', {
      taskId: input.taskId,
      stepNumber: input.stepNumber,
      error: error instanceof Error ? error.message : String(error),
    })
    return {}
  }
}

async function bindWorkflowRunFromStep(
  taskId: string,
  workflowRunId: string,
): Promise<BindWorkflowRunResult> {
  'use step'
  return await bindWorkflowRun(taskId, workflowRunId)
}

async function loadTaskFromDatabase(taskId: string): Promise<ProductionTaskRow | null> {
  'use step'
  const service = await createServiceClient()
  const { data, error } = await service
    .from('agent_tasks')
    .select('id, workspace_id, conversation_id, triggered_by, trigger_type, status, input, execution_profile, preview_session_id, preview_client_slug')
    .eq('id', taskId)
    .maybeSingle()
  if (error) throw new Error(`Failed to load agent task: ${error.message}`)
  if (!data) return null
  executionPolicyFor(data.execution_profile as AgentExecutionProfile)
  return {
    executionProfile: data.execution_profile as AgentExecutionProfile,
    previewSessionId: data.preview_session_id,
    previewClientSlug: data.preview_client_slug,
    id: data.id,
    workspaceId: data.workspace_id,
    actorUserId: data.triggered_by,
    conversationId: data.conversation_id,
    triggerType: typeof data.trigger_type === 'string' ? data.trigger_type : 'chat',
    input: data.input as { message?: unknown } | null,
    status: data.status,
  }
}

async function resolveActorFromDatabase(
  workspaceId: string,
  actorUserId: string,
): Promise<WorkspaceActorResult | { ok: true }> {
  'use step'
  const service = await createServiceClient()
  const result = await resolveWorkspaceActor(workspaceId, actorUserId, service, {
    requireOnboarded: true,
  })
  return result.ok ? { ok: true } : result
}

async function buildSystemPromptFromDatabase(
  workspaceId: string,
  actorUserId: string,
): Promise<LoadedAgentSystemPrompt> {
  'use step'
  // Prompt and workspace policy share one checkpoint. A second durable step was a full
  // workflow round-trip for a policy set the prompt builder already had to read.
  const { buildAgentSystemPrompt } = await import('@/lib/agent/workspace-context')
  const service = await createServiceClient()
  const [prompt, enabled] = await Promise.all([
    buildAgentSystemPrompt(workspaceId, actorUserId, service),
    loadEnabledTools(workspaceId, service),
  ])
  return { prompt, enabledTools: [...enabled] }
}

async function buildPreviewPromptFromStep(task: ProductionTaskRow): Promise<string> {
  'use step'
  const { validatePreviewTask } = await import('@/lib/mission-control/preview/agent-tools')
  const { buildPreviewAgentPrompt } = await import('@/lib/mission-control/preview/agent-prompt')
  const { client } = await validatePreviewTask(task)
  if (!executionPolicyFor('mission_control_preview').modelId) throw new Error('PREVIEW_MODEL_NOT_CONFIGURED')
  return buildPreviewAgentPrompt(client)
}

async function loadHistoryFromDatabase(conversationId: string | null, limit = 20): Promise<AgentHistoryRow[]> {
  'use step'
  if (!conversationId) return []
  const service = await createServiceClient()
  const { data, error } = await service
    .from('agent_messages')
    .select('role, content, message_type')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw new Error(`Failed to load conversation history: ${error.message}`)
  return ([...(data ?? [])].reverse()) as AgentHistoryRow[]
}

/**
 * The most recent attachments from an earlier turn of this conversation.
 *
 * The data was always there — `agent_tasks.input.attachments`, keyed by `conversation_id` — it was
 * simply never read again, which is why a follow-up turn had no path and the model invented one.
 * Reading it needs no new column and no migration.
 *
 * `created_at < ` the current task pins this to turns that genuinely precede this one, so a
 * concurrent turn cannot lend its attachments sideways. Newest-first with limit 1 is what makes
 * re-attaching win: the latest set in the conversation is the one in play.
 */
async function loadPriorAttachmentsFromDatabase(
  conversationId: string | null,
  beforeTaskId: string,
): Promise<{ attachments: ChatAttachmentRef[]; uploadedAt: string } | null> {
  'use step'
  if (!conversationId) return null
  const service = await createServiceClient()
  const { data: current } = await service
    .from('agent_tasks')
    .select('created_at')
    .eq('id', beforeTaskId)
    .maybeSingle()
  const createdAt = (current as { created_at?: string } | null)?.created_at
  if (!createdAt) return null
  const { data, error } = await service
    .from('agent_tasks')
    .select('input, created_at')
    .eq('conversation_id', conversationId)
    .lt('created_at', createdAt)
    .order('created_at', { ascending: false })
    .limit(MAX_CONVERSATION_MESSAGES)
  // A failed read must not take the turn down: the operator loses the carry, not the message.
  if (error) {
    console.error('[agent-turn] prior-attachment lookup failed:', error.message)
    return null
  }
  for (const row of (data ?? []) as Array<{ input?: unknown; created_at: string }>) {
    const raw = (row.input as { attachments?: unknown } | null)?.attachments
    if (!Array.isArray(raw)) continue
    const attachments = raw.flatMap((value): ChatAttachmentRef[] => {
      if (!value || typeof value !== 'object') return []
      const entry = value as Record<string, unknown>
      if (typeof entry.path !== 'string' || !entry.path.trim()) return []
      return [{ path: entry.path, ...(typeof entry.name === 'string' ? { name: entry.name } : {}) }]
    })
    if (attachments.length > 0) return { attachments, uploadedAt: row.created_at }
  }
  return null
}

async function generateConversationTitleFromDatabase(
  conversationId: string,
  userInstruction: string,
  attribution?: { workspaceId: string; taskId: string; publisherId: string },
): Promise<string | null> {
  'use step'
  const service = await createServiceClient()
  const { data: conversation, error } = await service
    .from('agent_conversations')
    .select('title')
    .eq('id', conversationId)
    .single()
  if (error) return null
  if (!shouldReplaceConversationTitle(conversation?.title, userInstruction)) return null

  const result = await callOpenRouter(
    'You generate short conversation titles. Return ONLY the title, nothing else.',
    `Generate a 5-8 word title for this conversation:\n\n"${userInstruction.slice(0, 200)}"`,
    // ENG-1609 — this step runs outside the turn's cost scope, so it names its workspace and task.
    { maxTokens: 30, temperature: 0.3, tag: 'chat.conversation-title', attribution },
  )
  const title = usableGeneratedTitle(result, userInstruction)
  if (!title) return null

  await service
    .from('agent_conversations')
    .update({ title })
    .eq('id', conversationId)
  return title
}

async function enqueuePreferenceNapFromStep(
  input: PreferenceNapInput,
): Promise<{ started: boolean }> {
  'use step'
  let kind = input.kind
  if (!kind && looksLikeExplicitRemember(input.userMessage)) {
    kind = 'explicit'
  }
  if (!kind) {
    if (!input.conversationId) return { started: false }
    try {
      const client = await createServiceClient()
      const count = await countConversationUserMessages(client, input.conversationId)
      if (!shouldRunPassiveNap(count)) return { started: false }
      if (await passiveNapRanRecently(client, input.conversationId)) return { started: false }
      await stampPassiveNap(client, input.workspaceId, input.conversationId)
      kind = 'passive'
    } catch {
      return { started: false }
    }
  }
  try {
    await start(preferenceNapWorkflow, [{ ...input, kind }])
    return { started: true }
  } catch (error) {
    if (kind === 'passive' && input.conversationId) {
      try {
        const client = await createServiceClient()
        await clearPassiveNapStamp(client, input.conversationId)
      } catch {
        // Leave the stamp. The next passive slot waits out the interval instead of starting twice.
      }
    }
    throw new RetryableError(
      error instanceof Error ? error.message : 'preference nap start failed',
    )
  }
}

async function runWorkflowAgentStream(
  loaded: LoadedProductionAgentTurn & {
    writable?: WritableStream<ModelCallStreamPart>
    onStepEnd?: WorkflowAgentStepEnd
    waitForSubmittedEffect?: WaitForSubmittedWorkflowEffect
    requestApproval?: RequestWorkflowApproval
    askOperator?: AskWorkflowOperator
    finishLine?: AgentStreamFinishLine
    stopTurn?: () => boolean
    repeatedFailures?: RepeatedFailureGuard
  },
): Promise<AgentStreamResult> {
  const policy = executionPolicyFor(loaded.task.executionProfile ?? 'workspace')
  const preview = loaded.task.executionProfile === 'mission_control_preview'
  // ENG-848 — a chat turn takes CHAT_AGENT_SETTINGS; unattended turns keep the policy's model.
  const turnModel = agentModelFor(loaded.task)
  if (!turnModel.modelId) throw new Error('PREVIEW_MODEL_NOT_CONFIGURED')
  const forbiddenTools = Array.isArray(loaded.task.input?.forbiddenTools)
    ? loaded.task.input.forbiddenTools.filter(
        (value): value is string => typeof value === 'string',
      )
    : []
  const soleCompletionCallIds = new Set<string>()
  // ENG-1004 — only a chat turn has someone to ask; `holdPieceToolsUntilAsked` also stands down
  // when `ask_operator` is not offered, so an armed turn can never be held with no way out.
  // Format-missing (9 Oct): a vague brief without article/carousel/post still has someone to ask.
  const questionsFirst = loaded.task.triggerType === 'chat' && asksForQuestionsFirst(loaded.userInstruction)
  const formatMissing = loaded.task.triggerType === 'chat' && briefNeedsClarifyingQuestion(loaded.userInstruction)
  const mustAskBeforeMaking = questionsFirst || formatMissing
  const askHoldCopy = questionsFirst
    ? undefined
    : formatMissing
      ? { hold: FORMAT_MISSING_HOLD, completionHold: FORMAT_MISSING_COMPLETION_HOLD }
      : undefined
  // ENG-1838 — talk does not build the tool adapters. Every other turn keeps this list,
  // in this order, so the cached prefix on a real brief stays stable.
  const tools = loaded.greetingFastPath
    ? {}
    : preview
      ? createPreviewWorkflowToolAdapters(loaded.task)
      : observeToolResults(guardRepeatedFailures(holdPieceToolsUntilAsked(observeSoleCompletions(carryOperatorAnswersIntoPipeline(createWorkflowToolAdapters({
        task: {
          id: loaded.task.id,
          workspaceId: loaded.task.workspaceId,
          actorUserId: loaded.task.actorUserId,
          conversationId: loaded.task.conversationId,
          executionProfile: loaded.task.executionProfile,
        },
        enabledTools: new Set(loaded.enabledTools),
        forbiddenTools,
        executeLocalTool: executeLocalWorkflowToolThenLearn,
        sendEffectCommand: sendWorkflowEffectCommandFromStep,
        prepareApproval: async (approval) => await prepareWorkflowApprovalFromStep(loaded, approval),
        waitForSubmittedEffect: loaded.waitForSubmittedEffect,
        requestApproval: loaded.requestApproval,
        askOperator: loaded.askOperator,
      })), soleCompletionCallIds), mustAskBeforeMaking, askHoldCopy), loaded.repeatedFailures), loaded.finishLine)
  const agent = new WorkflowAgent({
    id: 'a47-agent-turn',
    model: createOpenRouterWorkflowModel(turnModel.modelId, {
      // 'agent.chat' | 'agent.automation' | 'agent.cron' — automations run through this same loop
      // (788 of 1,145 turns in the 30 days to 2026-09-07), so the trigger is the cut that matters.
      meter: { tag: meterTagFor(loaded.task), workspaceId: loaded.task.workspaceId, taskId: loaded.task.id },
      // ENG-571 — the brief and the 21 tool schemas are ~19k tokens re-sent on every step, and
      // 90.5% of non-first steps land inside the 5-minute cache window. Measured: $0.0607 → $0.0105
      // per repeated step. Anthropic-only: for any other model the breakpoint is not added, and
      // OpenAI caches the same prefix by itself (see `prompt-cache.ts`).
      cachePrompt: policy.cachePrompt,
      ...(turnModel.reasoning ? { reasoning: turnModel.reasoning } : {}),
    }),
    instructions: loaded.systemPrompt,
    tools: tools as any,
    stopWhen: preview
      ? ({ steps }) => previewStepBudget(steps).stop
      : [
          isStepCount(policy.stepLimit),
          // Synchronous on purpose: the loop tests conditions with `.some()`, so a Promise is truthy.
          ({ steps }: { steps: WorkflowAgentStep[] }) => stepRepliedAndCompleted(steps.at(-1), soleCompletionCallIds),
          ...(loaded.finishLine ? [() => loaded.finishLine?.reached() === true] : []),
          ...(loaded.stopTurn ? [() => loaded.stopTurn?.() === true] : []),
          ...(loaded.repeatedFailures ? [() => loaded.repeatedFailures?.tripped() === true] : []),
        ],
    ...(preview ? {
      prepareStep: ({ steps }: { steps: WorkflowAgentStep[] }) => {
        const budget = previewStepBudget(steps)
        if (budget.stop) throw new Error('PREVIEW_TURN_BUDGET_EXHAUSTED')
        return { maxOutputTokens: budget.maxOutputTokens }
      },
    } : {}),
    temperature: 0.7,
    maxOutputTokens: policy.maxOutputTokensPerCall,
  })
  const result = await agent.stream({
    messages: loaded.messages,
    writable: loaded.writable,
    onStepEnd: loaded.onStepEnd,
  })
  const lastStep: WorkflowAgentStep | undefined = result.steps.at(-1)
  return {
    messages: result.messages,
    inputMessageCount: loaded.inputMessageCount,
    completedReply: lastStep && stepRepliedAndCompleted(lastStep, soleCompletionCallIds) ? lastStep.text : null,
  }
}

/**
 * Hand every tool result to the finish line on its way back to the model. Runs in the workflow
 * context, so on replay the same results arrive in the same order and the stop decision is
 * reproduced exactly.
 */
export function observeToolResults<T extends Record<string, { execute: (...args: any[]) => Promise<unknown> }>>(
  tools: T,
  finishLine: AgentStreamFinishLine | undefined,
): T {
  if (!finishLine) return tools
  return Object.fromEntries(Object.entries(tools).map(([name, tool]) => [name, {
    ...tool,
    execute: async (...args: any[]) => {
      const result = await tool.execute(...args)
      finishLine.observe(name, result)
      return result
    },
  }])) as T
}

/**
 * ENG-1336 — every tool result passes the repeated-failure guard on its way back to the model, which
 * adds a stop instruction to a failure it has already seen. Workflow context, like `observeToolResults`.
 */
export function guardRepeatedFailures<T extends Record<string, { execute: (...args: any[]) => Promise<unknown> }>>(
  tools: T,
  guard: RepeatedFailureGuard | undefined,
): T {
  if (!guard) return tools
  return Object.fromEntries(Object.entries(tools).map(([name, tool]) => [name, {
    ...tool,
    execute: async (...args: any[]) => guard.observe(name, args[0], await tool.execute(...args)),
  }])) as T
}

async function loadApprovalRequestFromDatabase(approvalId: string): Promise<ApprovalRequestRow | null> {
  'use step'
  const service = await createServiceClient()
  const { data, error } = await service
    .from('agent_approval_requests')
    .select('id, task_id, tool_call_id, action_hash, status, expires_at')
    .eq('id', approvalId)
    .maybeSingle()
  if (error) throw new Error(`Failed to load approval request: ${error.message}`)
  return data as ApprovalRequestRow | null
}

async function deriveApprovalWaitTokenFromStep(input: {
  taskId: string
  waitSequence: number
}): Promise<string> {
  'use step'
  const { deriveWaitToken } = await import('@/lib/agent/durable/wait-tokens')
  return deriveWaitToken({
    taskId: input.taskId,
    waitType: 'approval',
    waitSequence: input.waitSequence,
  })
}

async function waitForApprovalDecisionFromHook(input: {
  taskId: string
  waitSequence: number
}): Promise<AgentApprovalWakeResult> {
  const token = await deriveApprovalWaitTokenFromStep(input)
  return await createApprovalWaitHook(token)
}

async function deriveInputWaitTokenFromStep(input: {
  taskId: string
  waitSequence: number
}): Promise<string> {
  'use step'
  const { deriveWaitToken } = await import('@/lib/agent/durable/wait-tokens')
  return deriveWaitToken({
    taskId: input.taskId,
    waitType: 'user_input',
    waitSequence: input.waitSequence,
  })
}

/**
 * Wait for the operator's answers, or give up after 24 hours.
 *
 * The race is the whole point. `agent_approval_requests` has carried an `expires_at` since July and
 * NOTHING races it — an approval nobody decides waits forever, and Mission Control surfaces it
 * without resolving it. Copying that shape here would have made every unanswered question a
 * permanently parked task. `Promise.race([hook, sleep()])` is the documented timeout pattern in
 * Workflow 4.7.0 (docs/foundations/common-patterns), and `sleep` is durable, so the deadline
 * survives a redeploy.
 */
async function armOperatorAnswerHookFromWorkflow(input: {
  taskId: string
  waitSequence: number
}): Promise<{ pending: Promise<AgentTaskInputWakeResult | { outcome: 'expired' }> }> {
  const token = await deriveInputWaitTokenFromStep(input)
  const hook = createTaskInputWaitHook(token)
  // createHook() does not register the token. Workflow 4.7 commits registration only when the
  // run suspends, and a step started in that same turn (createQuestionSet) can finish first —
  // the chips are clickable, resumeHook throws Hook not found. getConflict() is that suspension:
  // it resolves once the hook is registered, without waiting for the operator's answer.
  const conflict = await hook.getConflict()
  if (conflict) {
    throw new Error('Operator answer hook is already owned by another run')
  }
  return {
    pending: Promise.race([
      hook,
      sleep(`${CLARIFYING_QUESTION_EXPIRY_HOURS}h`).then(() => ({ outcome: 'expired' as const })),
    ]),
  }
}

async function waitForOperatorAnswersFromHook(input: {
  taskId: string
  waitSequence: number
}): Promise<AgentTaskInputWakeResult | { outcome: 'expired' }> {
  const { pending } = await armOperatorAnswerHookFromWorkflow(input)
  return await pending
}

async function createQuestionSetFromStep(
  input: CreateQuestionSetInput,
): Promise<Record<string, unknown>> {
  'use step'
  return await createApprovalStore().createQuestionSet(input)
}

async function closeQuestionSetFromStep(input: {
  taskId: string
  waitSequence: number
  status: 'answered' | 'expired'
}): Promise<unknown> {
  'use step'
  return await createApprovalStore().closeQuestionSet(
    input.taskId,
    input.waitSequence,
    input.status,
  )
}

/**
 * ENG-573 — see `ProductionAgentRuntime.releaseAskedUrls`. A step, because it reads and writes the
 * persisted turn state; `agent-tools` is reached dynamically like every other Node-only module here.
 */
async function releaseAskedUrlsFromStep(taskId: string, workspaceId: string): Promise<number> {
  'use step'
  const { releaseAskedUrls } = await import('@/lib/agent/agent-tools')
  const { loadAgentTurnState, saveAgentTurnState } = await import('@/lib/agent/durable/turn-state-store')
  const service = await createServiceClient()
  await assertWorkspaceExecutionTask(service, taskId)
  const turnState = await loadAgentTurnState(service, taskId, workspaceId)
  const released = releaseAskedUrls(turnState.urls)
  if (released > 0) await saveAgentTurnState(service, taskId, workspaceId, turnState)
  return released
}

/**
 * Re-read the committed answers rather than trusting the wake payload.
 *
 * Same reasoning as `loadApprovalRequest`: the hook payload says an input landed, the database says
 * what it was. The row is the authority.
 */
async function loadTaskInputFromStep(inputId: string): Promise<{
  content: unknown
  wait_sequence: number
} | null> {
  'use step'
  const service = await createServiceClient()
  const { data, error } = await service
    .from('agent_task_inputs')
    .select('content, wait_sequence')
    .eq('id', inputId)
    .maybeSingle()
  if (error) throw new Error(`Failed to load task input: ${error.message}`)
  return data as { content: unknown; wait_sequence: number } | null
}

async function upsertTaskMessageFromStep(
  input: UpsertTaskMessageInput,
): Promise<unknown> {
  'use step'
  return await upsertTaskMessage(input)
}

async function appendTaskEventFromStep(
  input: AppendTaskEventInput,
): Promise<unknown> {
  'use step'
  return await appendTaskEvent(input)
}

async function chargeTurnUsageFromStep(input: ChargeTurnUsageInput): Promise<unknown> {
  'use step'
  const { chargeAgentTurn } = await import('@/lib/usage/charge-agent-turn')
  const service = await createServiceClient()
  const result = await chargeAgentTurn(service, input)
  if (result.status === 'error') throw new Error(`Turn charge failed: ${result.message}`)
  return { status: result.status }
}

/** ENG-2009 — a "Reject & fix it" turn puts its piece back in review when it ends. A no-op otherwise. */
async function settleStaffFixFromStep(taskId: string): Promise<void> {
  'use step'
  const { settleStaffFixForTask } = await import('@/lib/content/staff-fix')
  await settleStaffFixForTask(await createServiceClient(), taskId)
}

async function markTaskTerminalFromStep(
  input: MarkTaskTerminalInput,
): Promise<boolean> {
  'use step'
  return await markTaskTerminal(input)
}

async function beginWaitFromStep(input: BeginWaitInput): Promise<number> {
  'use step'
  return await beginWait(input)
}

async function createApprovalRequestFromStep(
  input: CreateApprovalInput,
): Promise<ApprovalRequestRow> {
  'use step'
  return await createApprovalStore().createApproval(input) as ApprovalRequestRow
}

async function acquireComputeSlotFromStep(
  taskId: string,
  claimOwner: string,
  leaseSeconds?: number,
): Promise<boolean> {
  'use step'
  return await acquireComputeSlot(taskId, claimOwner, leaseSeconds)
}

async function markWaitingForSlotFromStep(taskId: string): Promise<boolean> {
  'use step'
  return await markWaitingForSlot(taskId)
}

async function settleTaskCancellationFromStep(taskId: string): Promise<unknown> {
  'use step'
  return await settleTaskCancellation(taskId)
}

async function releaseComputeSlotFromStep(
  taskId: string,
  claimOwner: string,
): Promise<boolean> {
  'use step'
  return await releaseComputeSlot(taskId, claimOwner)
}

async function executeLocalWorkflowToolFromStep(
  input: Parameters<ExecuteLocalWorkflowTool>[0],
): ReturnType<ExecuteLocalWorkflowTool> {
  'use step'
  const { executeAgentTool } = await import('@/lib/agent/agent-tools')
  const {
    agentToolContextFromTurnState,
    loadAgentTurnState,
    saveAgentTurnState,
  } = await import('@/lib/agent/durable/turn-state-store')
  const service = await createServiceClient()
  await assertWorkspaceExecutionTask(service, input.taskId)
  const turnState = await loadAgentTurnState(service, input.taskId, input.workspaceId)
  const result = await executeAgentTool(
    input.toolName,
    input.args,
    input.workspaceId,
    input.actorUserId,
    service,
    input.conversationId,
    agentToolContextFromTurnState(input.taskId, turnState),
  )
  await saveAgentTurnState(service, input.taskId, input.workspaceId, turnState)
  return result
}

/** ENG-892 — see `withRejectionLearning`: the review's step first, then learning in its own step. */
const executeLocalWorkflowToolThenLearn = withRejectionLearning(
  (input) => executeLocalWorkflowToolFromStep(input),
  (rejection) => learnFromAgentRejectionFromStep(rejection),
)

async function learnFromAgentRejectionFromStep(rejection: AgentRejectionToLearn): Promise<void> {
  'use step'
  const { recordRejectionLearning } = await import('@/lib/learning/record-rejection')
  const service = await createServiceClient()
  // Never throws. The sheet rebuild (one more model call) is left to the next panel action or
  // HTTP-path capture.
  await recordRejectionLearning({
    client: service,
    workspaceId: rejection.workspaceId,
    contentOutputId: rejection.contentOutputId,
    createdBy: rejection.actorUserId,
    rejectionReason: rejection.reason,
    refreshSheet: false,
  })
}

async function sendWorkflowEffectCommandFromStep(
  command: Parameters<SendWorkflowEffectCommand>[0],
): ReturnType<SendWorkflowEffectCommand> {
  'use step'
  const {
    AgentEffectClientError,
    sendAgentEffectCommand,
  } = await import('@/lib/agent/effects/client')
  try {
    return await sendAgentEffectCommand(command)
  } catch (error) {
    // Permanent executor/client failures must not burn the step's default retries
    // (ENG-191 — claim-then-abandon was amplified by 3 useless retries).
    if (error instanceof AgentEffectClientError) {
      if (error.retryable) {
        throw new RetryableError(error.message)
      }
      throw new FatalError(`${error.code}: ${error.message}`)
    }
    throw error
  }
}

function approvalSafeSummary(toolName: string, actionType: string): string {
  return `${toolName}: ${actionType}`.slice(0, 500)
}

async function prepareWorkflowApprovalFromStep(
  loaded: LoadedProductionAgentTurn,
  input: Parameters<PrepareWorkflowApproval>[0],
): ReturnType<PrepareWorkflowApproval> {
  'use step'
  const {
    approvalActionHash,
    resolveAgentEffectApprovalAction,
  } = await import('@/lib/agent/effects/approval-actions')
  const { getAgentToolRegistration } = await import('@/lib/agent/tool-registry')
  const service = await createServiceClient()
  const action = await resolveAgentEffectApprovalAction({
    toolName: input.toolName,
    operationKey: input.operationKey,
    args: input.args,
    task: {
      id: loaded.task.id,
      workspaceId: loaded.task.workspaceId,
      actorUserId: loaded.task.actorUserId,
      conversationId: loaded.task.conversationId,
      runtime: AGENT_RUNTIME,
      status: 'running',
      cancelRequestedAt: null,
    },
    client: service,
  })
  const registration = getAgentToolRegistration(input.toolName)
  if (!registration) throw new Error(`Unknown tool ${input.toolName}`)
  return {
    actionType: action.actionType,
    safeSummary: approvalSafeSummary(input.toolName, action.actionType),
    actionHash: approvalActionHash(action, registration.version),
    resourceVersions: action.resourceVersions,
    platform: action.platform,
    accountId: action.accountId,
    quotedMaxCredits: action.maxCredits,
  }
}

async function persistAssistantText(input: {
  runtime: ProductionAgentRuntime
  task: ProductionTaskRow
  content: string
  outputIndex: number
  done: boolean
  metadata?: Record<string, unknown>
}): Promise<void> {
  if (!input.task.conversationId || !input.content.trim()) return
  await input.runtime.upsertMessage({
    taskId: input.task.id,
    workspaceId: input.task.workspaceId,
    conversationId: input.task.conversationId,
    eventKey: workflowAssistantEventKey(input.task.id, input.outputIndex),
    role: 'agent',
    content: input.content,
    metadata: {
      taskId: input.task.id,
      iteration: input.outputIndex,
      done: input.done,
      ...input.metadata,
    },
  })
}

/**
 * ENG-491 — keep the interview in the transcript after the card unmounts, and after a reload.
 *
 * Fail-soft: the answers already reached the model through the wait result. Losing the bubble is
 * worse than hanging the turn on a schema throw, which is the outage `persistAssistantText` is
 * allowed to cause because THAT row is the reply.
 */
async function persistInterviewTranscript(input: {
  runtime: ProductionAgentRuntime
  task: ProductionTaskRow
  waitSequence: number
  content: string
}): Promise<void> {
  if (!input.task.conversationId || !input.content.trim()) return
  try {
    await input.runtime.upsertMessage({
      taskId: input.task.id,
      workspaceId: input.task.workspaceId,
      conversationId: input.task.conversationId,
      eventKey: workflowInterviewEventKey(input.task.id, input.waitSequence),
      role: 'agent',
      messageType: 'structured_choice',
      content: input.content,
      metadata: {
        taskId: input.task.id,
        toolName: 'ask_operator',
        done: true,
      },
    })
  } catch (error) {
    console.error('[agent-turn] interview transcript not persisted', {
      taskId: input.task.id,
      waitSequence: input.waitSequence,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/**
 * ENG-491 — fail-soft chip rows for history. Sibling of `persistInterviewTranscript`: a missing
 * chip is not worth hanging the turn, and `persistWorkflowStep` already owns telemetry + reply.
 */
async function persistToolCallChips(input: {
  runtime: ProductionAgentRuntime
  task: ProductionTaskRow
  activity: ReturnType<typeof toolActivityForStep>
}): Promise<void> {
  if (!input.task.conversationId) return
  for (const identity of input.activity) {
    const toolName = identity.toolName?.trim() || 'tool'
    const error = identity.success === false ? identity.error : undefined
    try {
      await input.runtime.upsertMessage({
        taskId: input.task.id,
        workspaceId: input.task.workspaceId,
        conversationId: input.task.conversationId,
        eventKey: workflowToolCallMessageEventKey(input.task.id, identity.toolCallId),
        role: 'agent',
        messageType: 'tool_call',
        toolCallId: identity.toolCallId,
        content: identity.success === false ? `${toolName}: Failed` : `${toolName}: Done`,
        metadata: {
          taskId: input.task.id,
          toolName,
          toolCallId: identity.toolCallId,
          done: true,
          ...(typeof identity.success === 'boolean' ? { success: identity.success } : {}),
          // ENG-499 - the chip strip reads citations from `metadata.result` via
          // `sourcesFromToolResult`, so this row is written in the envelope that function expects.
          // Without it a reloaded research step rendered as a bare label: the sources an operator
          // watched arrive live were on the stream only, and had never been written anywhere.
          // FLAT, not `{ data: { sources } }`: `safeResultSchema` is strict and declares no `data`
          // key, so the nested spelling throws and this fail-soft write loses the chip entirely.
          // `sourcesFromToolResult` reads `result.sources` as well as `result.data.sources`.
          // ENG-1336 — a failed step keeps its error beside them, for "Show details" after a reload.
          ...(identity.sources || error
            ? { result: { ...(identity.sources ? { sources: identity.sources } : {}), ...(error ? { error } : {}) } }
            : {}),
        },
      })
    } catch (error) {
      console.error('[agent-turn] tool_call row not persisted', {
        taskId: input.task.id,
        toolCallId: identity.toolCallId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}

/**
 * The step that first mentions a tool often has its name and no result. That write lands `Done`.
 * The result — including `{ type: 'json', value: { success: false } }` and `error-text` — is on the
 * finished turn's messages. Rewrite those chips to `Failed` before the task is marked complete, so
 * a reload does not paint a green tick over a watch or a social read that failed.
 */
async function correctFailedToolChips(input: {
  runtime: ProductionAgentRuntime
  task: ProductionTaskRow
  failed: ReturnType<typeof failedToolCallsFromMessages>
}): Promise<void> {
  if (!input.task.conversationId) return
  for (const call of input.failed) {
    try {
      await input.runtime.upsertMessage({
        taskId: input.task.id,
        workspaceId: input.task.workspaceId,
        conversationId: input.task.conversationId,
        eventKey: workflowToolCallMessageEventKey(input.task.id, call.toolCallId),
        role: 'agent',
        messageType: 'tool_call',
        toolCallId: call.toolCallId,
        content: `${call.toolName}: Failed`,
        metadata: {
          taskId: input.task.id,
          toolName: call.toolName,
          toolCallId: call.toolCallId,
          done: true,
          success: false,
          // ENG-1336 — the reason, for "Show details" after a reload.
          ...(call.error ? { result: { error: call.error } } : {}),
        },
      })
    } catch (error) {
      console.error('[agent-turn] failed tool_call row not corrected', {
        taskId: input.task.id,
        toolCallId: call.toolCallId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}

async function persistWorkflowStep(input: {
  runtime: ProductionAgentRuntime
  task: ProductionTaskRow
  step: WorkflowAgentStep
  // REQUIRED, not optional. An omitted accumulator would classify every reply blind while looking
  // exactly like a turn that ran no generation tool — the one confusion the record is built to
  // prevent. The type is what stops a second call site from being wired without it.
  generationActivity: ReturnType<typeof createGenerationActivityAccumulator>
  /**
   * ENG-924 — this step crossed an unattended turn's finish line, so its text is the model's
   * narration from BEFORE the draft existed ("Now I'll generate the carousel…"). The fixed closing
   * summary is the reply; saving both read as the answer said twice. Chips and telemetry still land.
   */
  closesUnattendedTurn?: boolean
}): Promise<number> {
  const activity = toolActivityForStep(input.step)
  // Before the early return below, and before the reply is classified: a step with no text still
  // carries the tool activity the NEXT reply — and the no-step fallback — is judged against.
  input.generationActivity.absorb(activity)

  // TWO OBJECTS, TWO SCHEMAS, ON PURPOSE.
  //
  // `agentMessageMetadataSchema` (chat rows) and `agentTaskEventMetadataSchema` (telemetry rows) are
  // BOTH `strictObject`, and they are not the same set of keys. Building one bag and sending it to
  // both is what shipped `toolActivityCount` into a chat message: the message store threw, and
  // because `persistAssistantText` is correctly NOT swallowed, the step failed and retried to
  // exhaustion. Declaring the keys in the event schema alone fixed half of it and left the other
  // half live — the same bug, one store over.
  //
  // A chat message has no use for tool counts. It carries what it always carried; the telemetry
  // additions ride on the EVENT only.
  const messageMetadata = {
    taskId: input.task.id,
    stepNumber: input.step.stepNumber,
    finishReason: input.step.finishReason,
    modelProvider: input.step.model.provider,
    modelId: input.step.model.modelId,
    ...usageMetadata(input.step),
  }
  const metadata = {
    ...messageMetadata,
    // Counts, not just the derived list. A step that reports `finishReason: 'tool-calls'` while
    // every array is empty is the exact silent state that hid the missing telemetry for weeks;
    // recording the shape of the input makes that visible in the row itself rather than requiring
    // someone to re-derive it from token deltas.
    toolActivityCount: activity.length,
    toolSourceCounts: {
      content: ((input.step.content ?? []) as unknown[]).filter((part) =>
        String((part as { type?: unknown })?.type ?? '').startsWith('tool-')).length,
      toolCalls: ((input.step.toolCalls ?? []) as unknown[]).length,
      toolResults: ((input.step.toolResults ?? []) as unknown[]).length,
    },
  }
  // TELEMETRY MUST NOT BE ABLE TO END A TURN.
  //
  // This runs inside the agent's `onStepEnd`, so anything thrown here escapes into the workflow and
  // the step never settles — the turn retries it, throws again, and the task sits at `running` with
  // zero completed steps and no error recorded anywhere. Measured, in production: adding three keys
  // to the step metadata without declaring them in `agentTaskEventMetadataSchema` (a `strictObject`,
  // so `.parse` throws on an unknown key) took chat down in every workspace, and the symptom was a
  // spinner rather than a failure.
  //
  // The schema is still the contract and a new key still belongs in it. This is the blast radius:
  // a telemetry row worth having is never worth a turn, so a failure here is logged and the turn
  // continues. `persistAssistantText` below is deliberately NOT wrapped — that is the operator's
  // reply, not telemetry, and losing it silently is a different and worse failure.
  const appendTelemetry = async (event: AppendTaskEventInput) => {
    try {
      await input.runtime.appendEvent(event)
    } catch (error) {
      console.error('[agent-turn] step telemetry not recorded', {
        taskId: input.task.id,
        stepNumber: input.step.stepNumber,
        eventType: event.eventType,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  // ENG-848 — every runtime write below is its own durable step, and each step boundary cost 1–4 s
  // on staging (task 7067c731: four one-after-another writes took 7.9 s between the pipeline
  // finishing and the next model call). The telemetry rows depend on nothing and nothing reads
  // them in order, so they run IN PARALLEL with the chat rows. The chat rows keep their order —
  // chips, then the text — because history is sorted by `created_at`.
  const telemetry = Promise.all([
    appendTelemetry({
      taskId: input.task.id,
      workspaceId: input.task.workspaceId,
      eventKey: workflowStepEventKey(input.task.id, input.step.stepNumber),
      eventType: 'agent_step_completed',
      metadata,
    }),
    ...activity.map((identity) => appendTelemetry({
      taskId: input.task.id,
      workspaceId: input.task.workspaceId,
      eventKey: workflowToolResultEventKey(
        input.task.id,
        input.step.stepNumber,
        identity.toolCallId,
      ),
      eventType: 'tool_step_result',
      toolCallId: identity.toolCallId,
      metadata: {
        ...metadata,
        toolName: identity.toolName,
        toolCallId: identity.toolCallId,
        success: identity.success,
      },
    })),
  ])

  const transcript = (async (): Promise<number> => {
    // ENG-491 — the live panel paints tool chips from the SDK stream. History is `agent_messages`,
    // and until this write the only durable rows were assistant TEXT, so a reload dropped every
    // chip. Fail-soft: a chip is not worth hanging the turn (the same blast radius as telemetry).
    await persistToolCallChips({
      runtime: input.runtime,
      task: input.task,
      activity,
    })

    if (!input.step.text.trim() || input.closesUnattendedTurn) return 0
    await persistAssistantText({
      runtime: input.runtime,
      task: input.task,
      content: input.step.text,
      outputIndex: input.step.stepNumber,
      done: input.step.finishReason !== 'tool-calls',
      metadata: {
        ...messageMetadata,
        // Spreads to NOTHING when the reply is not article-shaped, so an ordinary reply's stored
        // metadata is byte-identical to what it was before this detector existed.
        ...articleShapeMetadata({
          text: input.step.text,
          activity: input.generationActivity.snapshot(),
          taskId: input.task.id,
          stepNumber: input.step.stepNumber,
          now: input.runtime.now,
        }),
      },
    })
    return 1
  })()

  // Settled together so a failed reply write (which must still end the step, as before) never
  // leaves the telemetry writes floating. `telemetry` cannot reject: `appendTelemetry` swallows.
  const [, persisted] = await Promise.allSettled([telemetry, transcript])
  if (persisted.status === 'rejected') throw persisted.reason
  return persisted.value
}

/**
 * ENG-343 R5/R8 — write one row per schema-rejected tool call, and never end a turn doing it.
 *
 * ORCHESTRATOR SCOPE, like the `rememberDeskHabitHandledInMessages` scan below it. `result.messages`
 * is data the generator already holds; nothing here is passed into a `'use step'` call, which is the
 * boundary a function crossed to take production chat down (ENG-312).
 *
 * BEST-EFFORT BY DESIGN, not by omission. `appendEvent` failures are logged and swallowed for the
 * same reason the step telemetry's are: a telemetry row worth having is never worth a turn. So a
 * sustained event-store outage loses records, not turns — which is the trade this feature is willing
 * to make, and the reason the deliberate rejection probe is part of the verification rather than an
 * inference from clean numbers.
 *
 * THE COULD-NOT-OBSERVE ARM IS THE POINT OF THE FUNCTION, not a nicety. Everything here rests on an
 * SDK message template we do not own. If it is reworded, the scan silently finds nothing and the
 * dashboards read as a fixed system. So a turn whose STEPS carried the rejection fingerprint
 * (`finishReason: 'tool-calls'` with no tool activity) while the SCAN found nothing writes a row
 * saying exactly that.
 */
async function recordToolInputRejections(input: {
  runtime: ProductionAgentRuntime
  task: ProductionTaskRow
  messages: readonly unknown[]
  fingerprintSteps: number
}): Promise<void> {
  const append = async (event: AppendTaskEventInput) => {
    try {
      await input.runtime.appendEvent(event)
    } catch (error) {
      // The error text is never logged: it embeds the whole rejected input, which is the operator's
      // own words, and logs have a wider audience and a longer retention than the row does.
      console.error('[agent-turn] tool rejection not recorded', {
        taskId: input.task.id,
        eventKey: event.eventKey,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  let rejections: readonly ToolInputRejection[] = []
  try {
    rejections = collectToolInputRejections(input.messages)
  } catch (error) {
    console.error('[agent-turn] tool rejection scan failed', {
      taskId: input.task.id,
      error: error instanceof Error ? error.message : String(error),
    })
  }

  for (const rejection of rejections) {
    await append({
      taskId: input.task.id,
      workspaceId: input.task.workspaceId,
      eventKey: toolInputRejectedEventKey(input.task.id, rejection.toolCallId),
      eventType: TOOL_INPUT_REJECTED,
      toolCallId: rejection.toolCallId,
      metadata: {
        toolName: rejection.toolName,
        toolCallId: rejection.toolCallId,
        attempt: rejection.attempt,
        // Spread to nothing when empty, so a row carries a key only when it means something.
        ...(rejection.offendingKeys.length > 0 ? { offendingKeys: [...rejection.offendingKeys] } : {}),
        ...(rejection.inputUnparsed ? { inputUnparsed: true } : {}),
        ...(rejection.keysTruncated ? { keysTruncated: true } : {}),
      },
    })
  }

  if (rejections.length === 0 && input.fingerprintSteps > 0) {
    await append({
      taskId: input.task.id,
      workspaceId: input.task.workspaceId,
      eventKey: toolInputRejectedEventKey(input.task.id, 'could-not-observe'),
      eventType: TOOL_INPUT_REJECTED,
      metadata: { couldNotObserve: true, fingerprintSteps: input.fingerprintSteps },
    })
  }
}

export function createProductionAgentRuntime(): ProductionAgentRuntime {
  return {
    bindWorkflowRun: (taskId, workflowRunId) =>
      bindWorkflowRunFromStep(taskId, workflowRunId),
    loadTask: (taskId) => loadTaskFromDatabase(taskId),
    resolveActor: (workspaceId, actorUserId) =>
      resolveActorFromDatabase(workspaceId, actorUserId),
    buildSystemPrompt: (workspaceId, actorUserId) =>
      buildSystemPromptFromDatabase(workspaceId, actorUserId),
    buildPreviewPrompt: (task) => buildPreviewPromptFromStep(task),
    loadHistory: (conversationId, limit) => loadHistoryFromDatabase(conversationId, limit),
    loadPriorAttachments: (conversationId, beforeTaskId) =>
      loadPriorAttachmentsFromDatabase(conversationId, beforeTaskId),
    generateConversationTitle: (conversationId, userInstruction, attribution) =>
      generateConversationTitleFromDatabase(conversationId, userInstruction, attribution),
    enqueuePreferenceNap: (input) => enqueuePreferenceNapFromStep(input),
    upsertMessage: (input) => upsertTaskMessageFromStep(input),
    appendEvent: (input) => appendTaskEventFromStep(input),
    markTaskTerminal: (input) => markTaskTerminalFromStep(input),
    beginWait: (input) => beginWaitFromStep(input),
    createApprovalRequest: (input) => createApprovalRequestFromStep(input),
    loadApprovalRequest: (approvalId) =>
      loadApprovalRequestFromDatabase(approvalId),
    waitForApprovalDecision: waitForApprovalDecisionFromHook,
    createQuestionSet: (input) => createQuestionSetFromStep(input),
    closeQuestionSet: (input) => closeQuestionSetFromStep(input),
    loadTaskInput: (inputId) => loadTaskInputFromStep(inputId),
    waitForOperatorAnswers: waitForOperatorAnswersFromHook,
    armOperatorAnswerHook: armOperatorAnswerHookFromWorkflow,
    releaseAskedUrls: (taskId, workspaceId) => releaseAskedUrlsFromStep(taskId, workspaceId),
    acquireComputeSlot: (taskId, claimOwner, leaseSeconds) =>
      acquireComputeSlotFromStep(taskId, claimOwner, leaseSeconds),
    releaseComputeSlot: (taskId, claimOwner) =>
      releaseComputeSlotFromStep(taskId, claimOwner),
    markWaitingForSlot: (taskId) => markWaitingForSlotFromStep(taskId),
    settleCancellation: (taskId) => settleTaskCancellationFromStep(taskId),
    chargeTurnUsage: (input) => chargeTurnUsageFromStep(input),
    executeLocalTool: (input) => executeLocalWorkflowToolThenLearn(input),
    sendEffectCommand: (input) => sendWorkflowEffectCommandFromStep(input),
    prepareApproval: async (input) => {
      throw new Error(`prepareApproval requires loaded task context for ${input.toolName}`)
    },
    runAgentStream: runWorkflowAgentStream,
    now: () => new Date(),
  }
}

export async function bindAndLoadTask(
  taskId: string,
  workflowRunId: string,
  runtime: ProductionAgentRuntime = createProductionAgentRuntime(),
): Promise<BindWorkflowRunResult | { won: true; task: ProductionTaskRow }> {
  const binding = await runtime.bindWorkflowRun(taskId, workflowRunId)
  if (!binding.won) return binding
  const task = await runtime.loadTask(taskId)
  if (!task || task.id !== taskId) throw new Error('Agent task not found')
  if (task.status === 'cancelling' || task.status === 'cancelled') {
    throw new Error('Agent task is cancelling')
  }
  return { won: true, task }
}

async function loadProductionAgentTurn(
  taskId: string,
  runtime: ProductionAgentRuntime,
): Promise<LoadedProductionAgentTurn> {
  const task = await runtime.loadTask(taskId)
  if (!task) throw new Error('Agent task not found')
  if (task.status !== 'dispatching' && task.status !== 'running') {
    throw new Error(`Agent task is not executable (${task.status})`)
  }
  const policy = executionPolicyFor(task.executionProfile ?? 'workspace')
  const preview = task.executionProfile === 'mission_control_preview'
  const previewPrompt = preview ? await runtime.buildPreviewPrompt(task) : null
  if (!preview) {
    const actor = await runtime.resolveActor(task.workspaceId, task.actorUserId)
    if (!actor.ok) throw new Error('Workspace access denied')
  }
  const instruction = typeof task.input?.message === 'string' ? task.input.message : ''
  if (!instruction.trim() || instruction.length > 10_000) {
    throw new Error('Agent task instruction is invalid')
  }
  const visibleInstruction = stripHeadlessOperatorBlock(instruction)
  const persistedUserContent = visibleInstruction.trim() ? visibleInstruction : instruction
  const ownAttachments = policy.allowAttachments && Array.isArray(task.input?.attachments)
    ? task.input.attachments.flatMap((value): ChatAttachmentRef[] => {
        if (!value || typeof value !== 'object') return []
        const row = value as Record<string, unknown>
        if (typeof row.path !== 'string' || !row.path.trim()) return []
        return [{
          path: row.path,
          ...(typeof row.name === 'string' ? { name: row.name } : {}),
        }]
      })
    : []
  // An attachment stays in play for the REST OF THE CONVERSATION, not just the message it rode in
  // on. Without this the natural two-step — "what does this say?" then "make a carousel in this
  // style" — left the model with no path on the second turn, so it invented one, the workspace
  // guard refused it, and the run died. Only looked up when this message brought none of its own:
  // re-attaching is how the operator swaps the reference.
  // ENG-1838 — talk answers in words (greetings, thanks, who/what are you, simple maths).
  // A brief, a confirmation ("ok"), a person/news question, an attachment, or an unattended
  // run stays on the full prompt, the history, and the current tool list.
  // Talk does not carry an earlier file forward. A follow-up brief still does.
  const talkFastPath = !preview
    && task.triggerType === 'chat'
    && ownAttachments.length === 0
    && isTalkOnlyMessage(persistedUserContent)
  const prior = talkFastPath || !policy.allowAttachments || ownAttachments.length > 0
    ? null
    : await runtime.loadPriorAttachments(task.conversationId, task.id)
  const { attachments, carried } = attachmentsForTurn({
    current: ownAttachments,
    prior: prior?.attachments,
    priorUploadedAt: prior?.uploadedAt,
  })
  const modelInstruction = policy.allowAttachments ? attachmentManifestFor(instruction, attachments, carried) : instruction

  const [promptBundle, historyRows] = await Promise.all([
    preview
      ? Promise.resolve({ prompt: previewPrompt!, enabledTools: [] as AgentToolName[] })
      : talkFastPath
        ? Promise.resolve({ prompt: GREETING_FAST_PATH_INSTRUCTION, enabledTools: [] as AgentToolName[] })
        : runtime.buildSystemPrompt(task.workspaceId, task.actorUserId),
    talkFastPath
      ? Promise.resolve([] as AgentHistoryRow[])
      : preview
        ? runtime.loadHistory(task.conversationId, policy.historyLimit)
        : runtime.loadHistory(task.conversationId),
  ])
  const systemPrompt = promptBundle.prompt
  // ENG-1837. A clear chat message sees one group. Unclear messages, previews,
  // greetings, and unattended runs keep the list they already have.
  const enabledTools = talkFastPath || preview || task.triggerType !== 'chat'
    ? promptBundle.enabledTools
    : [...toolsShownForMessage(persistedUserContent, promptBundle.enabledTools)]
  // `create_agent_turn` already inserts this turn's plain user row as `user:initial` before the
  // workflow starts. History therefore already contains it — drop that trailing row so we append
  // the (possibly attachment-enriched) modelInstruction exactly once. Without this the model saw
  // the same user text twice, and a second persist under `${taskId}:user` duplicated the bubble
  // when the conversation was reopened (ENG-214 video QA).
  const historyMessages = historyToModelMessages(preview ? historyRows.slice(-policy.historyLimit) : historyRows)
  const lastHistory = historyMessages[historyMessages.length - 1]
  const historyAlreadyHasTurn =
    lastHistory?.role === 'user'
    && typeof lastHistory.content === 'string'
    && (lastHistory.content === instruction || lastHistory.content === persistedUserContent)
  const messages: ModelMessage[] = [
    ...(historyAlreadyHasTurn ? historyMessages.slice(0, -1) : historyMessages),
    { role: 'user', content: modelInstruction },
  ]

  if (task.conversationId) {
    // Same event_key as the RPC insert so upsert is idempotent under
    // agent_messages_task_event_key_unique — a task-scoped key used to create a second row.
    // Persist the client-visible brief only; the model still receives `modelInstruction`
    // (full standing order) on this turn.
    await runtime.upsertMessage({
      taskId: task.id,
      workspaceId: task.workspaceId,
      conversationId: task.conversationId,
      eventKey: 'user:initial',
      role: 'user',
      content: persistedUserContent,
      senderId: task.actorUserId,
      metadata: { taskId: task.id },
    })
  }

  return {
    task,
    systemPrompt,
    enabledTools,
    messages,
    inputMessageCount: messages.length,
    userInstruction: persistedUserContent,
    ...(talkFastPath ? { greetingFastPath: true } : {}),
  }
}

export async function runProductionAgent(input: {
  taskId: string
  writable?: WritableStream<ModelCallStreamPart>
  runtime?: ProductionAgentRuntime
}): Promise<AgentTurnResult> {
  const runtime = input.runtime ?? createProductionAgentRuntime()
  const claimOwner = `workflow-agent:${input.taskId}`
  let activeWindowStartedAt = runtime.now().getTime()
  let activeExecutionMs = 0
  let computeSlotHeld = false
  /**
   * ENG-478 D6. Set when a clarifying ask must END the turn, and read AFTER the stream returns.
   *
   * A tool executor CANNOT abort this turn by throwing. `@ai-sdk/workflow`'s `executeTool` wraps
   * every `execute` in try/catch and turns any throw into a tool RESULT with `isError: true`
   * (node_modules/@ai-sdk/workflow/dist/index.js:1951) — the model reads the message and keeps
   * going. So a `throw` inside `requestOperatorAnswers` would have quietly become "carry on and
   * guess", which is the exact behaviour Andre ruled out. The throw has to happen out here, in the
   * generator, where the outer catch can mark the task terminal.
   */
  let operatorAskFailure: string | null = null
  /**
   * ENG-1001. Set when a turn queued for a compute slot for the whole window and never got one —
   * before it started, or coming back from an approval or a question. Same reason as
   * `operatorAskFailure` for being a flag: mid-turn, the throw that ends the wait happens inside a
   * tool, where it becomes prose; the flag is what ends the turn (`stopTurn`) and picks the notice.
   */
  let computeSlotTimeout: 'before_start' | 'mid_turn' | null = null
  /**
   * ENG-1018. Set when the operator pressed Stop while this turn was parked — on a question, an
   * approval, a long step or the slot queue. Stop normally cancels the workflow run outright and
   * none of this code runs again; this is for a cancel that did not reach the run. The task is
   * already `cancelling` then, so the next slot acquire is refused: without the flag that refusal
   * read as a failure and the turn was marked `failed` — over a Stop, and over a paid step that
   * might still be in flight. A flag for the same reason as `computeSlotTimeout`: mid-turn the
   * refusal happens inside a tool, where a throw becomes prose.
   */
  let stopped = false
  let loadedTurn: LoadedProductionAgentTurn | null = null

  function accountActiveExecution(): void {
    const now = runtime.now().getTime()
    activeExecutionMs += Math.max(0, now - activeWindowStartedAt)
    if (activeExecutionMs > MAX_ACTIVE_EXECUTION_MS) {
      throw new Error('Agent active execution time exceeded 30 minutes')
    }
  }

  /**
   * ENG-1001 — take a compute slot, waiting in line for one when the workspace's three are busy.
   *
   * Before this, a full workspace failed the turn on the spot with no reply in the chat. Now the
   * task is parked as `waiting` / `waiting_for_slot` (the chat says so), and the workflow sleeps and
   * tries again until a slot frees or the window closes. The workflow `sleep` costs nothing while it
   * waits, and the slot's own lease (`ACTIVE_LEASE_SECONDS`) is untouched: a queued turn holds no
   * slot, so it cannot starve the turns it is queued behind.
   *
   * Unattended runs (the morning routine) share these slots and come through here too. For them
   * this is strictly better than before: they used to fail at once and now wait their turn.
   */
  async function acquireComputeSlotInLine(options: { giveUp: boolean }): Promise<boolean> {
    const tryAcquire = async () => {
      try {
        return await runtime.acquireComputeSlot(input.taskId, claimOwner, ACTIVE_LEASE_SECONDS)
      } catch (error) {
        // ENG-1018 — the database refuses a slot to a task that is being stopped.
        if (!(await taskWasStopped())) throw error
        stopped = true
        return false
      }
    }
    if (await tryAcquire()) return true
    if (stopped) return false
    await runtime.markWaitingForSlot(input.taskId)
    const deadline = runtime.now().getTime() + COMPUTE_SLOT_QUEUE_MS
    for (
      let attempt = 0;
      !options.giveUp
      || (attempt < MAX_COMPUTE_SLOT_ATTEMPTS && runtime.now().getTime() < deadline);
      attempt += 1
    ) {
      await sleep(`${COMPUTE_SLOT_RETRY_SECONDS}s`)
      if (await tryAcquire()) return true
      if (stopped) return false
    }
    return false
  }

  async function taskWasStopped(): Promise<boolean> {
    const task = await runtime.loadTask(input.taskId).catch(() => null)
    return task?.status === 'cancelling' || task?.status === 'cancelled'
  }

  /**
   * ENG-1144 — charge whatever the model loop spent, on every ending (completed, stopped, failed).
   * Best-effort: the charge is idempotent per task and never changes the turn's outcome.
   */
  async function chargeTurn(): Promise<void> {
    const task = loadedTurn?.task
    if (!task || !runtime.chargeTurnUsage) return
    await runtime.chargeTurnUsage({
      taskId: task.id,
      workspaceId: task.workspaceId,
      actorUserId: task.actorUserId,
      triggerType: task.triggerType,
      executionProfile: task.executionProfile ?? 'workspace',
    }).catch(() => null)
  }

  /** ENG-1018 — Stop reached a parked turn: settle it, never mark it failed. */
  async function endStoppedTurn(): Promise<AgentTurnResult> {
    if (computeSlotHeld) {
      await runtime.releaseComputeSlot(input.taskId, claimOwner).catch(() => false)
      computeSlotHeld = false
    }
    // A refusal here, or a task the settlement keeps `cancelling` (an effect still open), is left to
    // the reconciler, exactly as when Stop cancels the run outright.
    await runtime.settleCancellation(input.taskId).catch(() => null)
    await chargeTurn()
    return { status: 'stopped', taskId: input.taskId }
  }

  /**
   * After an approval or a question nothing is in flight, so giving up after the window is safe.
   * After a submitted long step it is NOT: a paid job may still be running, and ending the task
   * would leave it unobserved (the reconciler only observes `running` tasks). That path waits in
   * line for as long as it takes — slot leases expire on their own, so the line always moves.
   */
  async function reacquireAfterWait(options: { effectInFlight: boolean } = { effectInFlight: false }): Promise<void> {
    if (!(await acquireComputeSlotInLine({ giveUp: !options.effectInFlight }))) {
      if (stopped) {
        throw new Error('This request was stopped. Do not write anything and do not call another tool.')
      }
      computeSlotTimeout = 'mid_turn'
      throw new Error(
        'No compute slot came free in 10 minutes, so this task is ending. Do not write anything '
        + 'and do not call another tool.',
      )
    }
    computeSlotHeld = true
    activeWindowStartedAt = runtime.now().getTime()
  }

  /** ENG-1001 — the line never moved: tell the operator in the chat, then end the turn. */
  async function endTurnForFullWorkspace(): Promise<AgentTurnResult> {
    const midTurn = computeSlotTimeout === 'mid_turn'
    const task = loadedTurn?.task
    if (task?.conversationId) {
      await runtime.upsertMessage({
        taskId: task.id,
        workspaceId: task.workspaceId,
        conversationId: task.conversationId,
        eventKey: `${task.id}:capacity-timeout`,
        role: 'agent',
        content: midTurn ? COMPUTE_SLOT_TIMEOUT_MID_TURN_NOTICE : COMPUTE_SLOT_TIMEOUT_NOTICE,
        metadata: { taskId: task.id, done: true, errorCode: COMPUTE_SLOT_TIMEOUT_ERROR_CODE },
      })
    }
    await runtime.markTaskTerminal({
      taskId: input.taskId,
      status: 'failed',
      errorCode: COMPUTE_SLOT_TIMEOUT_ERROR_CODE,
      errorMessage: 'No compute slot came free in this workspace within 10 minutes.',
    })
    if (midTurn) await chargeTurn()
    return { status: 'capacity_timeout', taskId: input.taskId }
  }

  async function requestApproval(
    loaded: LoadedProductionAgentTurn,
    approval: Parameters<RequestWorkflowApproval>[0],
  ): Promise<Awaited<ReturnType<RequestWorkflowApproval>>> {
    accountActiveExecution()
    const waitSequence = await runtime.beginWait({
      taskId: input.taskId,
      expectedStatus: 'running',
      reason: 'approval',
      currentStage: `approval:${approval.toolName}`,
    })
    computeSlotHeld = false
    const expiresAt = new Date(
      runtime.now().getTime() + APPROVAL_EXPIRY_HOURS * 60 * 60 * 1_000,
    ).toISOString()
    const created = await runtime.createApprovalRequest({
      workspaceId: loaded.task.workspaceId,
      taskId: loaded.task.id,
      toolCallId: approval.toolCallId,
      actionType: approval.actionType,
      safeSummary: approval.safeSummary,
      actionHash: approval.actionHash,
      requestedBy: loaded.task.actorUserId,
      expiresAt,
      resourceVersions: approval.resourceVersions,
      platform: approval.platform ?? undefined,
      accountId: approval.accountId ?? undefined,
      quotedMaxCredits: approval.quotedMaxCredits,
    })
    const decision = await runtime.waitForApprovalDecision({
      taskId: loaded.task.id,
      waitSequence,
    })
    await reacquireAfterWait()

    if (decision.outcome !== 'approved') return { outcome: decision.outcome }
    const reloaded = await runtime.loadApprovalRequest(decision.approvalId)
    if (
      !reloaded
      || reloaded.id !== created.id
      || reloaded.task_id !== loaded.task.id
      || reloaded.tool_call_id !== approval.toolCallId
      || reloaded.action_hash !== approval.actionHash
      || reloaded.status !== 'approved'
      || decision.actionHash !== approval.actionHash
      || Date.parse(String(reloaded.expires_at ?? '')) <= runtime.now().getTime()
    ) {
      throw new Error('Approval decision no longer matches the requested action')
    }
    return { outcome: 'approved' }
  }

  /**
   * ENG-478. The twin of `requestApproval` above, and it must keep that shape:
   * `beginWait` → release the compute slot → arm the hook → create the row → wait → `reacquireAfterWait()`.
   * ENG-1211 — the hook must be listening before `createQuestionSet` makes the chips clickable.
   *
   * The slot release is not optional. A task waiting on a human holds a workspace concurrency slot
   * for as long as the human takes, and a question can legitimately sit for hours.
   *
   * ONE wait for the WHOLE set of questions, never one per question. The operator walks the steps
   * client-side with no round trip; a wait per question would cost a slot release and re-acquire on
   * every tap. See docs/CLARIFYING-QUESTIONS.md D2a.
   */
  async function requestOperatorAnswers(
    loaded: LoadedProductionAgentTurn,
    ask: { toolCallId: string; questions: readonly ClarifyingQuestion[] },
  ): Promise<
    { success: true; data: { answers: string; skipped: boolean } }
    | { success: false; error: string }
  > {
    // GUARD 2 of 2, and the only one that is a boundary (D7).
    //
    // Guard 1 is `headless: 'forbidden'`, which keeps `ask_operator` out of an unattended run's
    // tool definitions. That is a HINT: tool-policy.ts's own docblock records that a model can emit
    // a call for a name it was never offered. If one arrives here, `beginWait` would park the task
    // for 24 hours waiting on a human who does not exist — a production hang, and precisely the
    // #733 failure shape (nine consecutive hourly runs, zero drafts) that this ticket must not
    // reintroduce at scale.
    //
    // It REFUSES rather than throws on purpose. A cron that asks should still finish its draft on
    // a stated assumption; killing the run would trade a hang for an outage.
    if (loaded.task.triggerType !== 'chat') {
      return {
        success: false,
        error: 'No human is watching this run, so questions cannot be answered. Proceed on your '
          + 'best assumption and state clearly in the draft what you assumed.',
      }
    }

    accountActiveExecution()
    const waitSequence = await runtime.beginWait({
      taskId: input.taskId,
      expectedStatus: 'running',
      reason: 'user_input',
      currentStage: 'ask_operator',
    })
    computeSlotHeld = false
    const expiresAt = new Date(
      runtime.now().getTime() + CLARIFYING_QUESTION_EXPIRY_HOURS * 60 * 60 * 1_000,
    ).toISOString()
    const armed = runtime.armOperatorAnswerHook
      ? await runtime.armOperatorAnswerHook({
          taskId: loaded.task.id,
          waitSequence,
        })
      : { pending: runtime.waitForOperatorAnswers({ taskId: loaded.task.id, waitSequence }) }
    await runtime.createQuestionSet({
      workspaceId: loaded.task.workspaceId,
      taskId: loaded.task.id,
      waitSequence,
      toolCallId: ask.toolCallId,
      questions: ask.questions,
      requestedBy: loaded.task.actorUserId,
      expiresAt,
    })
    const wake = await armed.pending
    await reacquireAfterWait()

    if (wake.outcome !== 'received') {
      await runtime.closeQuestionSet({
        taskId: loaded.task.id,
        waitSequence,
        status: 'expired',
      })
      // Andre's decision (D6): stop and flag, never guess on a client's behalf 24 hours later.
      // The flag is what actually stops the turn — see its declaration for why a throw here would
      // have been read by the model as prose and ignored. The returned error is belt-and-braces so
      // a model that gets one more step does not spend it writing the piece anyway.
      operatorAskFailure =
        `No answer to the agent's questions after ${CLARIFYING_QUESTION_EXPIRY_HOURS} hours`
      return {
        success: false,
        error: 'The operator never answered and this task is ending. Do not write anything, do '
          + 'not guess, and do not call another tool.',
      }
    }

    const committed = await runtime.loadTaskInput(wake.inputId)
    if (!committed || committed.wait_sequence !== waitSequence) {
      // Same reasoning as the expiry arm: end the turn from the generator, not from here. Closing
      // the set matters too — this was the one path that left a `pending` row behind forever.
      await runtime.closeQuestionSet({
        taskId: loaded.task.id,
        waitSequence,
        status: 'expired',
      })
      operatorAskFailure = 'Operator answers no longer match the question that was asked'
      return {
        success: false,
        error: 'That answer did not match the question that was asked, and this task is ending. '
          + 'Do not write anything and do not call another tool.',
      }
    }
    await runtime.closeQuestionSet({
      taskId: loaded.task.id,
      waitSequence,
      status: 'answered',
    })

    // The row is the authority, not the wake payload — same reasoning as the approval re-read.
    const content = committed.content as { message?: unknown; answers?: unknown } | null
    const parsed = clarifyingAnswerSetSchema.safeParse(content?.answers)
    if (!parsed.success) {
      // A bare reply through the pre-ENG-478 textarea path carries prose and no answer set. That is
      // a legitimate way to answer — treat the prose as the answer to everything.
      const message = typeof content?.message === 'string' ? content.message.trim() : ''
      if (!message) return { success: false, error: 'The reply carried no answer.' }
      await persistInterviewTranscript({
        runtime,
        task: loaded.task,
        waitSequence,
        content: formatProseInterviewForTranscript(message),
      })
      // ENG-573 — the operator has spoken, so a pasted link parked in `asked` is theirs no longer:
      // back to `unresolved`, where research_topic may read it. This is the same turn (ENG-478
      // pauses rather than ends it), so nothing else would ever re-classify the link, and the
      // durable research handler now refuses an `asked` URL the way the inline one always did.
      // After the answer-shape checks on purpose: an empty reply releases nothing.
      await runtime.releaseAskedUrls(loaded.task.id, loaded.task.workspaceId)
      return { success: true, data: { answers: message, skipped: false } }
    }
    await persistInterviewTranscript({
      runtime,
      task: loaded.task,
      waitSequence,
      content: formatInterviewForTranscript(ask.questions, parsed.data),
    })
    // ENG-573 — same release as the prose arm above, for the same reason.
    const askedUrlsReleased = await runtime.releaseAskedUrls(loaded.task.id, loaded.task.workspaceId)
    // D9. Counts only — the operator's own words never reach this table, which is
    // browser-readable through RLS.
    await runtime.appendEvent({
      taskId: loaded.task.id,
      workspaceId: loaded.task.workspaceId,
      eventKey: `clarifying_answered:${waitSequence}`,
      eventType: 'clarifying_answered',
      toolCallId: ask.toolCallId,
      metadata: {
        waitReason: 'user_input',
        waitSequence,
        clarifyingAsk: {
          questionCount: ask.questions.length,
          optionAnswers: parsed.data.filter((answer) => answer.source === 'option').length,
          freeTextAnswers: parsed.data.filter((answer) => answer.source === 'free_text').length,
          skippedAnswers: parsed.data.filter((answer) => answer.source === 'skipped').length,
          // ENG-573 — how many pasted links this answer released from `asked`, so "why was my
          // link researched after the question?" is answerable from the audit trail.
          askedUrlsReleased,
        },
      },
    })

    return {
      success: true,
      data: {
        answers: formatAnswersForModel(ask.questions, parsed.data),
        skipped: hasSkippedAnswer(parsed.data),
      },
    }
  }

  try {
    const loaded = await loadProductionAgentTurn(input.taskId, runtime)
    loadedTurn = loaded
    // ENG-1838 — talk still takes a compute slot. `acquire_agent_compute_slot` is what
    // moves the task from `dispatching` to `running`. Skipping it left a slow talk turn
    // at `dispatching` until the reconciler marked it `agent_dispatch_stuck` (Andre review #2).
    if (!(await acquireComputeSlotInLine({ giveUp: true }))) {
      if (stopped) return await endStoppedTurn()
      computeSlotTimeout = 'before_start'
      return await endTurnForFullWorkspace()
    }
    computeSlotHeld = true
    activeWindowStartedAt = runtime.now().getTime()

    let persistedAssistantCount = 0
    let lastStepNumber = -1
    let lastFinishReason: string = ''
    // ENG-848 (A6a) — nobody reads an unattended turn's closing reply, so it ends when its draft
    // exists (see automation-finish-line.ts). Chat turns keep the model's own reply.
    const finishLine = loaded.task.triggerType !== 'chat'
      && (loaded.task.executionProfile ?? 'workspace') === 'workspace'
      ? createAutomationFinishLine()
      : null
    // The rejection fingerprint, counted where it is visible. A step that asked for a tool and ran
    // none is the ONLY signal the runtime gives that a call was thrown out — the invalid call itself
    // is filtered out before this callback sees it. Counted here purely so the post-stream scan can
    // notice it explained nothing.
    let rejectionFingerprintSteps = 0
    const generationActivity = createGenerationActivityAccumulator()
    const repeatedFailures = createRepeatedFailureGuard()
    const result = await runtime.runAgentStream({
      ...loaded,
      writable: input.writable,
      onStepEnd: async (step) => {
        lastStepNumber = Math.max(lastStepNumber, step.stepNumber)
        lastFinishReason = step.finishReason
        if (step.finishReason === 'tool-calls' && toolActivityForStep(step).length === 0) {
          rejectionFingerprintSteps += 1
        }
        persistedAssistantCount += await persistWorkflowStep({
          runtime,
          task: loaded.task,
          step,
          generationActivity,
          // The finish line observes tool results before this callback runs, so it reads true on
          // exactly the step whose pipeline result ended the turn — and on replay, the same step.
          closesUnattendedTurn: finishLine?.reached() === true,
        })
      },
      waitForSubmittedEffect: async (effect) => {
        if (loaded.task.executionProfile === 'mission_control_preview') throw new Error('PREVIEW_EFFECT_WAIT_FORBIDDEN')
        accountActiveExecution()
        await runtime.beginWait({
          taskId: input.taskId,
          expectedStatus: 'running',
          reason: 'external_job',
          currentStage: `${effect.toolName}:${effect.operationKey}`,
        })
        computeSlotHeld = false
        await sleep(`${submittedEffectWaitSeconds(effect.attempt)}s`)
        await reacquireAfterWait({ effectInFlight: true })
      },
      requestApproval: async (approval) => {
        if (loaded.task.executionProfile === 'mission_control_preview') throw new Error('PREVIEW_APPROVAL_FORBIDDEN')
        return requestApproval(loaded, approval)
      },
      askOperator: async (ask) => {
        if (loaded.task.executionProfile === 'mission_control_preview') throw new Error('PREVIEW_APPROVAL_FORBIDDEN')
        return requestOperatorAnswers(loaded, ask)
      },
      ...(finishLine ? { finishLine } : {}),
      stopTurn: () => computeSlotTimeout !== null || stopped,
      repeatedFailures,
    })
    if (stopped) return await endStoppedTurn()
    if (computeSlotTimeout) return await endTurnForFullWorkspace()
    accountActiveExecution()
    // BEFORE any message is persisted: whatever the model said after a failed ask is a guess the
    // operator never sanctioned, and it must not reach the conversation or the feed.
    if (operatorAskFailure) throw new FatalError(operatorAskFailure)
    const assistantTexts = assistantTextFromModelMessages(
      result.messages,
      result.inputMessageCount,
    )
    const finishedDraft = finishLine?.draft() ?? null
    if (finishedDraft) {
      // The closing message the skipped model call would have written, from the result itself.
      await persistAssistantText({
        runtime,
        task: loaded.task,
        content: automationDraftSummary(finishedDraft),
        outputIndex: lastStepNumber + 1,
        done: true,
      })
      persistedAssistantCount += 1
    }
    // ENG-991 — a scheduled turn whose strict window had nothing new. When the finish line ended it
    // (its second "nothing new"), the narration of that step was not saved, so a fixed note closes
    // the conversation. When the model stopped by itself, its own reply stands. Either way the task
    // records it, so the routine's settlement watch can hold the pick as "nothing new today".
    const nothingNew = finishedDraft ? null : finishLine?.nothingNew() ?? null
    const nothingNewNote = nothingNew && finishLine?.reached() ? automationNothingNewSummary(nothingNew) : null
    if (nothingNewNote) {
      await persistAssistantText({
        runtime,
        task: loaded.task,
        content: nothingNewNote,
        outputIndex: lastStepNumber + 1,
        done: true,
      })
      persistedAssistantCount += 1
    }
    // ENG-1580 — an unattended turn that made no draft and stopped on purpose: its own last words go on
    // the task, so the routine's card says why instead of "the run finished without producing a piece".
    // Only a closing reply counts: never one the step limit or the failure guard cut off (review).
    // ENG-2185 — a reply written beside `complete_task` (the directive's own shape) is one too, though the
    // tool's result is the last message. A nothing-new run says why as well: the fixed note that closed it,
    // its own last words, or the plain reason when it ended by itself with none.
    const closingReply = nothingNewNote ?? (finishLine && !finishedDraft && !repeatedFailures.tripped()
      ? result.completedReply
        ?? finalAssistantReply(result.messages, result.inputMessageCount)
        ?? (nothingNew && lastFinishReason === 'stop' ? NOTHING_NEW_REASON : null)
      : null)
    const stopReason = closingReply ? automationStopReason([closingReply]) : null
    const shouldFallbackPersistMessages = persistedAssistantCount === 0
    for (let index = 0; shouldFallbackPersistMessages && index < assistantTexts.length; index += 1) {
      const content = assistantTexts[index]
      await persistAssistantText({
        runtime,
        task: loaded.task,
        content,
        outputIndex: index,
        done: index === assistantTexts.length - 1,
        // The fallback is a save point like any other, so it is a detector seam like any other —
        // a turn that persisted zero steps is exactly the shape the first incident took.
        metadata: articleShapeMetadata({
          text: content,
          activity: generationActivity.snapshot(),
          taskId: loaded.task.id,
          stepNumber: index,
          now: runtime.now,
        }),
      })
      persistedAssistantCount += 1
    }
    // ENG-1336 — a turn never ends in silence (production, 16 Oct: 14 failed make_reel steps, the
    // step limit, and no message at all). The guard or the step limit stopped the model before it
    // wrote a reply, so the turn says so itself; after the guard, any earlier narration ("Let me make
    // the reel now") is not the answer either.
    let failedCalls: ReturnType<typeof failedToolCallsFromMessages> = []
    try {
      failedCalls = failedToolCallsFromMessages(result.messages)
    } catch (error) {
      // Fail-soft: the scan only labels chips; it must never fail the turn.
      console.error('[agent-turn] tool outcome scan failed', {
        taskId: loaded.task.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
    if (persistedAssistantCount === 0 || repeatedFailures.tripped()) {
      const repeated = repeatedFailures.worst()
      const failedSteps = failedCalls.length
      await persistAssistantText({
        runtime,
        task: loaded.task,
        content: noReplyFallbackText({
          repeated,
          failedSteps,
          stepLabel: repeated ? TOOL_LABELS[repeated.toolName as AgentToolName] : undefined,
        }),
        // `iteration` is capped at 15 by the message schema, and a throw here would fail the turn.
        outputIndex: Math.min(lastStepNumber + 1, 15),
        done: true,
      })
      persistedAssistantCount += 1
    }
    // Before the terminal write: a chip saved as Done while the result was still unknown is rewritten
    // to Failed here, and the refetch that follows `completed` must already see that row.
    await correctFailedToolChips({
      runtime,
      task: loaded.task,
      failed: failedCalls,
    })
    // ENG-848 — the turn is marked done as soon as its reply is saved. The title, the rejection
    // record and the preference nap used to run first, and kept the chat on "Finishing up" for
    // ~7 s after the reply (staging task 7067c731: reply saved 15:41:10, task completed 15:41:17).
    // None of them can change the reply, and all three are best-effort; a late failure in them
    // reaches the catch below, whose terminal write is a no-op on a task already completed.
    await runtime.markTaskTerminal({
      taskId: input.taskId,
      status: 'completed',
      output: {
        runtime: AGENT_RUNTIME,
        assistantMessageCount: Math.max(persistedAssistantCount, assistantTexts.length),
        ...(nothingNew ? { nothingNew: true } : {}),
        ...(stopReason ? { stopReason } : {}),
      },
    })
    if (computeSlotHeld) {
      await runtime.releaseComputeSlot(input.taskId, claimOwner)
      computeSlotHeld = false
    }
    // Talk turns stay untitled and skip the preference nap. They are not desk work.
    if (
      !loaded.greetingFastPath
      && executionPolicyFor(loaded.task.executionProfile ?? 'workspace').generateTitle
      && loaded.task.conversationId
    ) {
      await runtime.generateConversationTitle(
        loaded.task.conversationId,
        loaded.userInstruction,
        { workspaceId: loaded.task.workspaceId, taskId: loaded.task.id, publisherId: loaded.task.actorUserId },
      ).catch(() => null)
    }
    await recordToolInputRejections({
      runtime,
      task: loaded.task,
      messages: result.messages,
      fingerprintSteps: rejectionFingerprintSteps,
    })
    if (
      !loaded.greetingFastPath
      && executionPolicyFor(loaded.task.executionProfile ?? 'workspace').distillPreferences
      && !rememberDeskHabitHandledInMessages(result.messages)
    ) {
      await runtime.enqueuePreferenceNap({
        workspaceId: loaded.task.workspaceId,
        actorUserId: loaded.task.actorUserId,
        userMessage: loaded.userInstruction,
        conversationId: loaded.task.conversationId,
      }).catch(() => null)
    }
    await chargeTurn()
    return { status: 'completed', taskId: input.taskId }
  } catch (error) {
    // ENG-1018 — a Stop is not a failure, whatever the error it surfaced as.
    if (stopped || await taskWasStopped()) return await endStoppedTurn()
    // A slot timeout that escaped the stream instead of becoming a tool result still owes the
    // operator the plain explanation, not the generic failure below.
    if (computeSlotTimeout) return await endTurnForFullWorkspace()
    await runtime.markTaskTerminal({
      taskId: input.taskId,
      status: 'failed',
      errorCode: error instanceof Error && error.message === 'PREVIEW_SESSION_RESET_REQUIRED'
        ? 'PREVIEW_SESSION_RESET_REQUIRED' : 'workflow_agent_failed',
      errorMessage: safeErrorMessage(error),
    })
    if (computeSlotHeld) {
      await runtime.releaseComputeSlot(input.taskId, claimOwner).catch(() => false)
    }
    await chargeTurn()
    throw error
  }
}

export async function agentTurnWorkflow(
  input: AgentTurnWorkflowInput,
): Promise<AgentTurnResult> {
  'use workflow'

  const parsed = agentTurnWorkflowInputSchema.parse(input)
  const { workflowRunId } = getWorkflowMetadata()
  const binding = await bindAndLoadTask(parsed.taskId, workflowRunId)
  if (!binding.won) {
    return {
      status: 'duplicate_start',
      taskId: parsed.taskId,
      runId: binding.runId,
    }
  }
  const writable = getWritable<ModelCallStreamPart>()
  const result = await runProductionAgent({ taskId: parsed.taskId, writable })
  // After the terminal write, on every returned outcome (done, failed, stopped). Not in a `finally`:
  // a thrown turn is settled by the feed instead (`loadPieceFixes`). The step never throws.
  await settleStaffFixFromStep(parsed.taskId)
  return result
}
