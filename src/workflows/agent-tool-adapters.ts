import type { SupabaseClient } from '@supabase/supabase-js'

import type { ToolExecutionResult } from '@/lib/agent/agent-tools'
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

export interface WorkflowToolTaskContext {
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
}

const MAX_SUBMITTED_OBSERVATIONS = 60

function isToolFailureResult(result: unknown): result is { success: false; error: string } {
  return typeof result === 'object'
    && result !== null
    && 'success' in result
    && (result as { success: unknown }).success === false
    && typeof (result as { error?: unknown }).error === 'string'
}

function effectExecutionFailure(error: unknown): ToolExecutionResult | null {
  if (!(error instanceof Error) || error.name !== 'FatalError') return null
  const message = error.message.trim()
  if (!message.startsWith('EXECUTION_FAILED:')) return null
  return {
    success: false,
    error: message.slice('EXECUTION_FAILED:'.length).trim(),
  }
}

function savedCarouselFailure(contentOutputId: string, error: unknown): ToolExecutionResult {
  const reason = error instanceof Error && error.message.trim()
    ? error.message.trim()
    : 'The carousel workflow could not confirm its final operation.'
  return {
    success: false,
    error:
      `Generation hit an error after the piece was saved. The draft is in your feed `
      + `(content_output_id: ${contentOutputId}). Do NOT call generate_full_pipeline again for this request — `
      + `that would create a duplicate. The pipeline reported: ${reason}`,
  }
}

function checkpointContentOutputId(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const candidate = (value as Record<string, unknown>).contentOutputId
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : null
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
      execute: async (args, options) => {
        // WorkflowAgent serializes Zod schemas to JSON Schema before its durable step, so Zod
        // preprocessors do not run at the AJV boundary. Re-parse here to apply canonicalization
        // before args enter the effect ledger or its idempotency hash.
        const canonicalArgs = registration.name === 'generate_full_pipeline'
          ? registration.inputSchema.parse(args) as Record<string, unknown>
          : args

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
        let savedCarouselContentOutputId: string | null = null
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
              const failure = effectExecutionFailure(error)
              if (failure) return failure
              // A carousel draft exists from `generate-content` onward. If a later render or
              // settlement step loses its acknowledgement, returning the generic retryable error
              // invites the model to issue a brand-new toolCallId and create a duplicate output.
              // Preserve the durable ledger failure, but tell the current model turn the truthful
              // saved-draft state so the existing FAILURE HONESTY rule stops that second call.
              if (
                registration.name === 'generate_full_pipeline'
                && canonicalArgs.modality === 'carousel'
                && savedCarouselContentOutputId
              ) {
                return savedCarouselFailure(savedCarouselContentOutputId, error)
              }
              throw error
            }
            if (response.state === 'succeeded') {
              lastResult = response.result ?? null
              if (registration.name === 'generate_full_pipeline' && canonicalArgs.modality === 'carousel') {
                savedCarouselContentOutputId = checkpointContentOutputId(lastResult)
                  ?? savedCarouselContentOutputId
              }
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
