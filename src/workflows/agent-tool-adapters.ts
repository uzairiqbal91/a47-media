import type { SupabaseClient } from '@supabase/supabase-js'

import { executeAgentTool, type ToolExecutionResult } from '@/lib/agent/agent-tools'
import {
  AGENT_TOOL_REGISTRY,
  type AgentToolName,
  type ApprovalPolicy,
  type ToolExecutionClass,
} from '@/lib/agent/tool-registry'
import {
  approvalActionHash,
  resolveAgentEffectApprovalAction,
} from '@/lib/agent/effects/approval-actions'
import { sendAgentEffectCommand } from '@/lib/agent/effects/client'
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

export interface WorkflowToolAdapterDependencies {
  task: WorkflowToolTaskContext
  serviceClient?: SupabaseClient
  executeLocalTool?: ExecuteLocalWorkflowTool
  sendEffectCommand?: SendWorkflowEffectCommand
  waitForSubmittedEffect?: WaitForSubmittedWorkflowEffect
  requestApproval?: RequestWorkflowApproval
}

const MAX_SUBMITTED_OBSERVATIONS = 60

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

async function defaultExecuteLocalTool(
  input: Parameters<ExecuteLocalWorkflowTool>[0],
  serviceClient?: SupabaseClient,
): Promise<ToolExecutionResult> {
  if (!serviceClient) throw new Error('Workflow local tool execution requires a Supabase client')
  return await executeAgentTool(
    input.toolName,
    input.args,
    input.workspaceId,
    input.actorUserId,
    serviceClient,
    input.conversationId,
    { agentTaskId: input.taskId },
  )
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
    ?? ((input) => defaultExecuteLocalTool(input, dependencies.serviceClient))
  const sendEffectCommand = dependencies.sendEffectCommand ?? sendAgentEffectCommand

  for (const registration of AGENT_TOOL_REGISTRY) {
    adapters[registration.name] = {
      description: registration.description,
      inputSchema: registration.inputSchema,
      execute: async (args, options) => {
        if (isLocalExecutionClass(registration.executionClass)) {
          return await executeLocalTool({
            taskId: dependencies.task.id,
            toolName: registration.name,
            args,
            workspaceId: dependencies.task.workspaceId,
            actorUserId: dependencies.task.actorUserId,
            conversationId: dependencies.task.conversationId,
          })
        }

        if (requiresApproval(registration.approval, args)) {
          if (!dependencies.requestApproval || !dependencies.serviceClient) {
            throw new Error(`Workflow approval is not configured for ${registration.name}`)
          }
          const action = await resolveAgentEffectApprovalAction({
            toolName: registration.name,
            operationKey: registration.operationKeys[0] ?? '',
            args,
            task: {
              id: dependencies.task.id,
              workspaceId: dependencies.task.workspaceId,
              actorUserId: dependencies.task.actorUserId,
              conversationId: dependencies.task.conversationId,
              runtime: 'workflow-agent-v1',
              status: 'running',
              cancelRequestedAt: null,
            },
            client: dependencies.serviceClient,
          })
          const decision = await dependencies.requestApproval({
            toolName: registration.name,
            toolCallId: options.toolCallId,
            actionType: action.actionType,
            safeSummary: `${registration.name}: ${action.actionType}`,
            actionHash: approvalActionHash(action, registration.version),
            resourceVersions: action.resourceVersions,
            platform: action.platform,
            accountId: action.accountId,
            quotedMaxCredits: action.maxCredits,
          })
          if (decision.outcome !== 'approved') return approvalRefusal(decision.outcome)
        }

        let lastResult: unknown = null
        for (const operationKey of registration.operationKeys) {
          for (let attempt = 0; attempt <= MAX_SUBMITTED_OBSERVATIONS; attempt += 1) {
            const response = await sendEffectCommand({
              version: 1,
              taskId: dependencies.task.id,
              toolCallId: options.toolCallId,
              toolName: registration.name,
              toolVersion: registration.version,
              operationKey,
              args,
            })
            if (response.state === 'succeeded') {
              lastResult = response.result ?? null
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
