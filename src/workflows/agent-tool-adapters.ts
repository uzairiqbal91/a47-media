import type { SupabaseClient } from '@supabase/supabase-js'
import { PREVIEW_AGENT_TOOL_REGISTRATIONS } from '@/lib/mission-control/preview/agent-tool-registrations'
import type { PreviewAgentTask } from '@/lib/mission-control/preview/agent-tools'
import type { AgentExecutionProfile } from '@/lib/agent/execution-profile'

import type { ToolExecutionResult } from '@/lib/agent/agent-tools'
import type { ClarifyingQuestion } from '@/lib/agent/clarifying-questions'
import {
  AGENT_TOOL_REGISTRY,
  offeredAgentTools,
  type AgentToolName,
  type ApprovalPolicy,
  type ToolExecutionClass,
} from '@/lib/agent/tool-registry'
import type {
  AgentEffectCommand,
  AgentEffectSuccessResponse,
} from '@/lib/agent/effects/command-contracts'
import {
  contentOutputIdFromError,
  contentOutputIdFromValue,
  formatSavedPipelineFailureNotice,
  unwrapPipelineFailureReason,
} from '@/lib/agent/pipeline-failure-notice'
import { omitRefusedBlankOptionalArgs } from '@/lib/agent/model-tool-args'

export interface WorkflowToolTaskContext {
  executionProfile?: AgentExecutionProfile
  id: string
  workspaceId: string
  actorUserId: string
  conversationId: string | null
}

export type ExecuteLocalWorkflowTool = (input: {
  taskId: string
  toolCallId: string
  toolName: AgentToolName
  args: Record<string, unknown>
  workspaceId: string
  actorUserId: string
  conversationId: string | null
}) => Promise<ToolExecutionResult>

/** ENG-892 — a committed `review_content` rejection, for the workspace's lessons. */
export interface AgentRejectionToLearn {
  workspaceId: string
  contentOutputId: string
  actorUserId: string
  reason: string
}

/** The rejection a finished local tool call committed, or null when it committed none. */
export function rejectionToLearnFrom(
  input: Parameters<ExecuteLocalWorkflowTool>[0],
  result: ToolExecutionResult,
): AgentRejectionToLearn | null {
  if (input.toolName !== 'review_content' || !result?.success || input.args.action !== 'reject') return null
  const reason = typeof input.args.reason === 'string' ? input.args.reason.trim() : ''
  const contentOutputId = typeof input.args.content_output_id === 'string' ? input.args.content_output_id : ''
  if (!reason || !contentOutputId) return null
  return { workspaceId: input.workspaceId, contentOutputId, actorUserId: input.actorUserId, reason }
}

/**
 * ENG-892 — the agent's `review_content` rejection teaches the workspace in its OWN step, after the
 * review step has committed and returned: the distill and self-check model calls never run inside
 * the review's 30-second local step, so they can never time it out. Learning is keyed per rejection
 * (`recordRejectionLearning`), so a replay never counts one twice, and a learning failure never
 * becomes the tool's result.
 */
export function withRejectionLearning(
  execute: ExecuteLocalWorkflowTool,
  learn: (rejection: AgentRejectionToLearn) => Promise<void>,
): ExecuteLocalWorkflowTool {
  return async (input) => {
    const result = await execute(input)
    const rejection = rejectionToLearnFrom(input, result)
    if (rejection) {
      try {
        await learn(rejection)
      } catch {
        // Best-effort: the review is already committed and is the tool's answer.
      }
    }
    return result
  }
}

export type SendWorkflowEffectCommand = (
  command: AgentEffectCommand,
) => Promise<AgentEffectSuccessResponse>

export type WaitForSubmittedWorkflowEffect = (input: {
  effectId: string
  taskId: string
  toolCallId: string
  toolName: AgentToolName
  operationKey: string
  attempt: number
}) => Promise<void>

export type RequestWorkflowApproval = (input: {
  toolName: AgentToolName
  toolCallId: string
  actionType: string
  safeSummary: string
  actionHash: string
  resourceVersions: Record<string, unknown>
  platform: string | null
  accountId: string | null
  quotedMaxCredits: number
}) => Promise<{ outcome: 'approved' | 'rejected' | 'expired' }>

/**
 * ENG-478. `ask_operator` looks like a `control` tool but must NOT go down the local-execution
 * path: local execution happens inside a `'use step'`, and a step cannot await a durable hook.
 * It is threaded from the orchestrating generator exactly as `requestApproval` is.
 */
export type AskWorkflowOperator = (input: {
  toolCallId: string
  questions: readonly ClarifyingQuestion[]
}) => Promise<{ success: true; data: { answers: string; skipped: boolean } }
  | { success: false; error: string }>

export type PrepareWorkflowApproval = (input: {
  toolName: AgentToolName
  operationKey: string
  args: Record<string, unknown>
}) => Promise<{
  actionType: string
  safeSummary: string
  actionHash: string
  resourceVersions: Record<string, unknown>
  platform: string | null
  accountId: string | null
  quotedMaxCredits: number
}>

export interface WorkflowToolAdapterDependencies {
  task: WorkflowToolTaskContext
  forbiddenTools?: readonly string[]
  /**
   * Workspace policy set (including hidden names the executor may still run).
   * Adapters offer catalog-active ∩ enabled − forbidden. Omit in unit tests to
   * offer every catalog-active tool. Do not pre-filter to offered names.
   */
  enabledTools?: ReadonlySet<AgentToolName>
  serviceClient?: SupabaseClient
  executeLocalTool?: ExecuteLocalWorkflowTool
  sendEffectCommand?: SendWorkflowEffectCommand
  waitForSubmittedEffect?: WaitForSubmittedWorkflowEffect
  requestApproval?: RequestWorkflowApproval
  prepareApproval?: PrepareWorkflowApproval
  askOperator?: AskWorkflowOperator
}

/**
 * ENG-848 (A6c) — seconds to wait before re-observing a SUBMITTED effect, by 1-based attempt.
 *
 * The first checks come 2 s apart instead of 5 s: a job that lands in 3 s no longer costs a full
 * 5 s nap. After that the original 5 s cadence. Only the wait changes — every check still goes
 * through the same idempotent effect command, which observes the ledger and never resubmits.
 * (Measured 2026-09-26: no production effect operation reached `submitted` in 30 days, so today
 * this path is idle; it is kept fast for the submit/observe tools that do use it.)
 */
export const SUBMITTED_EFFECT_FAST_CHECKS = 5
export function submittedEffectWaitSeconds(attempt: number): number {
  return attempt <= SUBMITTED_EFFECT_FAST_CHECKS ? 2 : 5
}

/**
 * Sized so the total wait budget stays at least the 300 s it was when every wait was 5 s
 * (60 × 5 s): 5 × 2 s + 58 × 5 s = 300 s.
 */
export const MAX_SUBMITTED_OBSERVATIONS = 63

function isToolFailureResult(result: unknown): result is { success: false; error: string } {
  return typeof result === 'object'
    && result !== null
    && 'success' in result
    && (result as { success: unknown }).success === false
    && typeof (result as { error?: unknown }).error === 'string'
}

/**
 * ENG-732 — the executor's refusal must reach the model as the tool's answer, whatever shape the
 * step boundary hands it back in. On staging (2026-09-19, task 8da44eb6) the executor's message
 * ("… the editable render of that piece is variant X — call edit_carousel_image again …") was in
 * the step log verbatim, yet the model's next step carried a tool result of about a dozen tokens
 * and it told the operator "a fatal error". The old guard demanded `instanceof Error` with
 * `name === 'FatalError'`; the workflow runtime rebuilds a failed step's error from its event
 * (message only), so the guard fell through to `throw error` and the SDK rendered the thrown
 * value, not the message. Now the MESSAGE decides, from any shape, and the shape is logged once
 * so the next such miss is a fact rather than a guess.
 */
function effectExecutionFailure(error: unknown): ToolExecutionResult | null {
  const message = errorMessageOf(error)
  if (!message) return null
  const isExecutionFailed = /(?:^|:\s*)EXECUTION_FAILED:/.test(message)
    || /failed after \d+ retries:\s*EXECUTION_FAILED:/.test(message)
  if (!isExecutionFailed) return null
  if (!(error instanceof Error) || error.name !== 'FatalError') {
    console.warn('[agent-tool-adapters] EXECUTION_FAILED arrived in an unexpected shape', {
      isError: error instanceof Error,
      name: error instanceof Error ? error.name : typeof error,
      keys: error && typeof error === 'object' ? Object.keys(error as object).slice(0, 8) : [],
    })
  }
  return {
    success: false,
    error: unwrapPipelineFailureReason(error instanceof Error ? error : new Error(message)),
  }
}

function errorMessageOf(error: unknown): string {
  if (error instanceof Error) return error.message.trim()
  if (typeof error === 'string') return error.trim()
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string') return message.trim()
  }
  return ''
}

function createCarouselSavedDraftTracker(): {
  observe: (result: unknown) => void
  wrapFailure: (error: unknown) => ToolExecutionResult | null
} {
  let contentOutputId: string | null = null
  return {
    observe(result) {
      contentOutputId = contentOutputIdFromValue(result) ?? contentOutputId
    },
    wrapFailure(error) {
      const savedId = contentOutputId ?? contentOutputIdFromError(error)
      if (!savedId) return null
      return {
        success: false,
        error: formatSavedPipelineFailureNotice(savedId, unwrapPipelineFailureReason(error)),
      }
    },
  }
}

function isLocalExecutionClass(executionClass: ToolExecutionClass): boolean {
  return executionClass === 'read'
    || executionClass === 'local_cas'
    || executionClass === 'control'
}

function requiresApproval(policy: ApprovalPolicy, args: Record<string, unknown>): boolean {
  if (policy === 'never') return false
  if (policy === 'accept_partial') return args.action === 'accept_partial'
  return true
}

function approvalRefusal(outcome: 'rejected' | 'expired') {
  return {
    success: false,
    error: outcome === 'expired'
      ? 'Human approval expired.'
      : 'Human approval was rejected.',
  }
}

export function createWorkflowToolAdapters(
  dependencies: WorkflowToolAdapterDependencies,
): Record<AgentToolName, {
  description: string
  inputSchema: any
  execute: (
    args: Record<string, unknown>,
    options: { toolCallId: string },
  ) => Promise<unknown>
}> {
  if (dependencies.task.executionProfile === 'mission_control_preview') throw new Error('PREVIEW_PRODUCTION_DISPATCH_FORBIDDEN')
  const adapters = {} as Record<AgentToolName, {
    description: string
    inputSchema: any
    execute: (
      args: Record<string, unknown>,
      options: { toolCallId: string },
    ) => Promise<unknown>
  }>
  const executeLocalTool = dependencies.executeLocalTool
  const sendEffectCommand = dependencies.sendEffectCommand
  const offered = new Set(offeredAgentTools({
    enabled: dependencies.enabledTools,
    forbidden: dependencies.forbiddenTools,
  }))

  for (const registration of AGENT_TOOL_REGISTRY) {
    if (!offered.has(registration.name)) continue
    adapters[registration.name] = {
      description: registration.description,
      inputSchema: registration.inputSchema,
      execute: async (rawArgs, options) => {
        await assertProductionWorkflowTaskFromStep(dependencies.task.id)
        // ENG-848 — a blank optional field ("from_library_article_id": " ") passes the SDK's AJV
        // gate, which cannot see `.trim()`, and is refused by the zod parse behind it. Read it as
        // omitted, for every tool, before the args reach the ledger, its hash or an approval.
        // Only ever turns a refused call into a valid one; see `omitRefusedBlankOptionalArgs`.
        const { args, omitted } = omitRefusedBlankOptionalArgs(registration.inputSchema, rawArgs)
        if (omitted.length > 0) {
          console.info('[agent-tool-adapters] blank optional arguments read as omitted', {
            toolName: registration.name,
            toolCallId: options.toolCallId,
            omitted,
          })
        }
        // WorkflowAgent serializes Zod schemas to JSON Schema before its durable step, so Zod
        // preprocessors do not run at the AJV boundary. Re-parse here to apply canonicalization
        // before args enter the effect ledger or its idempotency hash.
        // `ask_operator` is re-parsed for the same reason: every bit of leniency about how the
        // model phrases its questions lives in that schema's transforms (trim, drop blanks,
        // de-duplicate), and a schema that is never re-parsed loses all of them. There is
        // deliberately no `repairToolCall` — that route took production chat down once.
        const canonicalArgs = registration.name === 'generate_full_pipeline'
          || registration.name === 'ask_operator'
          ? registration.inputSchema.parse(args) as Record<string, unknown>
          : args

        // Before the local branch on purpose: this is a `control` tool by class, but local
        // execution runs inside a `'use step'` and a step cannot await a durable hook.
        if (registration.name === 'ask_operator') {
          if (!dependencies.askOperator) {
            throw new Error('Workflow operator questions are not configured for ask_operator')
          }
          return await dependencies.askOperator({
            toolCallId: options.toolCallId,
            questions: canonicalArgs.questions as ClarifyingQuestion[],
          })
        }

        if (isLocalExecutionClass(registration.executionClass)) {
          if (!executeLocalTool) {
            throw new Error(`Workflow local execution is not configured for ${registration.name}`)
          }
          return await executeLocalTool({
            taskId: dependencies.task.id,
            toolCallId: options.toolCallId,
            toolName: registration.name,
            args: canonicalArgs,
            workspaceId: dependencies.task.workspaceId,
            actorUserId: dependencies.task.actorUserId,
            conversationId: dependencies.task.conversationId,
          })
        }

        if (requiresApproval(registration.approval, canonicalArgs)) {
          if (!dependencies.requestApproval || !dependencies.prepareApproval) {
            throw new Error(`Workflow approval is not configured for ${registration.name}`)
          }
          const action = await dependencies.prepareApproval({
            toolName: registration.name,
            operationKey: registration.operationKeys[0] ?? '',
            args: canonicalArgs,
          })
          const decision = await dependencies.requestApproval({
            toolName: registration.name,
            toolCallId: options.toolCallId,
            actionType: action.actionType,
            safeSummary: action.safeSummary,
            actionHash: action.actionHash,
            resourceVersions: action.resourceVersions,
            platform: action.platform,
            accountId: action.accountId,
            quotedMaxCredits: action.quotedMaxCredits,
          })
          if (decision.outcome !== 'approved') return approvalRefusal(decision.outcome)
        }

        if (!sendEffectCommand) {
          throw new Error(`Workflow effect executor is not configured for ${registration.name}`)
        }
        let lastResult: unknown = null
        const savedDraft = registration.name === 'generate_full_pipeline'
          && canonicalArgs.modality === 'carousel'
          ? createCarouselSavedDraftTracker()
          : null
        const operationKeys = registration.name === 'resolve_partial_video'
          ? registration.operationKeys.filter((operationKey) =>
              canonicalArgs.action === 'accept_partial'
                ? operationKey === 'accept_partial_stitch'
                : operationKey === 'retry_failed_scenes')
          : registration.operationKeys
        for (const operationKey of operationKeys) {
          for (let attempt = 0; attempt <= MAX_SUBMITTED_OBSERVATIONS; attempt += 1) {
            let response: AgentEffectSuccessResponse
            try {
              response = await sendEffectCommand({
                version: 1,
                taskId: dependencies.task.id,
                toolCallId: options.toolCallId,
                toolName: registration.name,
                toolVersion: registration.version,
                operationKey,
                args: canonicalArgs,
              })
            } catch (error) {
              // A carousel draft exists from `generate-content` onward. If a later render,
              // EXECUTION_FAILED, or acknowledgement loss reaches this turn, returning the
              // generic tool error invites a brand-new toolCallId and a duplicate output.
              const wrapped = savedDraft?.wrapFailure(error)
              if (wrapped) return wrapped
              const failure = effectExecutionFailure(error)
              if (failure) return failure
              throw error
            }
            if (response.state === 'succeeded') {
              lastResult = response.result ?? null
              savedDraft?.observe(lastResult)
              if (isToolFailureResult(lastResult)) return lastResult
              break
            }
            if (!dependencies.waitForSubmittedEffect) {
              return {
                success: true,
                data: {
                  status: 'waiting',
                  operationKey,
                },
              }
            }
            if (attempt === MAX_SUBMITTED_OBSERVATIONS) {
              throw new Error(`Timed out waiting for ${registration.name}:${operationKey}`)
            }
            await dependencies.waitForSubmittedEffect({
              effectId: response.effectId,
              taskId: dependencies.task.id,
              toolCallId: options.toolCallId,
              toolName: registration.name,
              operationKey,
              attempt: attempt + 1,
            })
          }
        }
        return lastResult
      },
    }
  }

  return adapters
}

async function assertProductionWorkflowTaskFromStep(taskId: string): Promise<void> {
  'use step'
  const { createServiceClient } = await import('@/lib/supabase/service')
  const { assertWorkspaceExecutionTask } = await import('@/lib/agent/execution-profile')
  await assertWorkspaceExecutionTask(await createServiceClient(), taskId)
}

async function executePreviewWorkflowToolFromStep(task: PreviewAgentTask, name: string, args: Record<string, unknown>, toolCallId: string) {
  'use step'
  const { executePreviewAgentTool } = await import('@/lib/mission-control/preview/agent-tools')
  return executePreviewAgentTool(task, name, args, toolCallId)
}

export function createPreviewWorkflowToolAdapters(task: PreviewAgentTask) {
  if (task.executionProfile !== 'mission_control_preview') throw new Error('INVALID_PREVIEW_TASK')
  return Object.fromEntries(PREVIEW_AGENT_TOOL_REGISTRATIONS.map((registration) => [registration.name, {
    description: registration.description,
    inputSchema: registration.inputSchema,
    execute: (args: Record<string, unknown>, options: { toolCallId: string }) => executePreviewWorkflowToolFromStep(task, registration.name, args, options.toolCallId),
  }]))
}
