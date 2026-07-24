import { createServiceClient } from '@/lib/supabase/service'

import {
  parseCreateAgentTurnInput,
  type AgentTaskStatus,
  type AgentWaitReason,
  type BindWorkflowRunResult,
  type CreateAgentTurnInput,
} from './contracts'

export type AgentTaskStoreClient = Awaited<ReturnType<typeof createServiceClient>>

type RpcResult<T> = { data: T | null; error: { message: string } | null }

export type CreatedAgentTurn = Readonly<{
  id: string
  conversationId: string
  messageId: string
  created: boolean
}>

export type BeginWaitInput = Readonly<{
  taskId: string
  expectedStatus: Extract<AgentTaskStatus, 'dispatching' | 'running'>
  reason: AgentWaitReason
  currentStage: string
}>

export type MarkTaskTerminalInput = Readonly<{
  taskId: string
  status: Extract<AgentTaskStatus, 'completed' | 'failed' | 'cancelled'>
  output?: Record<string, unknown>
  errorCode?: string
  errorMessage?: string
}>

function assertRpc<T>(result: RpcResult<T>, operation: string): T {
  if (result.error) throw new Error(`${operation}: ${result.error.message}`)
  if (result.data === null) throw new Error(`${operation}: no result returned`)
  return result.data
}

function assertUuid(value: string, field: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error(`${field} must be a UUID`)
  }
}

function assertText(value: string, field: string, maxLength: number): void {
  if (!value.trim() || value.length > maxLength) throw new Error(`${field} is invalid`)
}

export function createTaskStore(client?: AgentTaskStoreClient) {
  async function service(): Promise<AgentTaskStoreClient> {
    return client ?? createServiceClient()
  }

  return {
    async createAgentTurn(input: CreateAgentTurnInput): Promise<CreatedAgentTurn> {
      const parsed = parseCreateAgentTurnInput(input)
      const db = await service()
      const result = assertRpc(await db.rpc('create_agent_turn', {
        p_workspace_id: parsed.workspaceId,
        p_conversation_id: parsed.conversationId ?? null,
        p_actor_user_id: parsed.actorUserId,
        p_client_request_id: parsed.clientRequestId,
        p_instruction: parsed.instruction,
        p_attachments: parsed.attachments ?? [],
        p_trigger_type: parsed.triggerType ?? 'chat',
        p_forbidden_tools: parsed.forbiddenTools ?? [],
      }) as RpcResult<Array<{
        task_id: string
        conversation_id: string
        message_id: string
        created: boolean
      }>>, 'create agent turn')
      const row = result[0]
      if (!row) throw new Error('create agent turn: no row returned')
      return {
        id: row.task_id,
        conversationId: row.conversation_id,
        messageId: row.message_id,
        created: row.created,
      }
    },

    bindWorkflowRun(taskId: string, runId: string): Promise<BindWorkflowRunResult> {
      assertUuid(taskId, 'taskId')
      assertText(runId, 'runId', 500)
      return service().then(async (db) => {
        const won = assertRpc(await db.rpc('bind_agent_workflow_run', {
          p_task_id: taskId,
          p_external_run_id: runId,
        }) as RpcResult<boolean>, 'bind workflow run')
        if (won) return { won: true, runId }

        const { data, error } = await db.from('agent_tasks')
          .select('external_run_id').eq('id', taskId).single()
        if (error || !data?.external_run_id) {
          throw new Error(`bind workflow run: ${error?.message ?? 'winning run not found'}`)
        }
        return { won: false, runId: data.external_run_id }
      })
    },

    acquireComputeSlot(taskId: string, claimOwner: string, leaseSeconds = 120): Promise<boolean> {
      assertUuid(taskId, 'taskId')
      assertText(claimOwner, 'claimOwner', 500)
      if (!Number.isInteger(leaseSeconds) || leaseSeconds < 1 || leaseSeconds > 3600) {
        throw new Error('leaseSeconds is invalid')
      }
      return service().then(async (db) => assertRpc(await db.rpc('acquire_agent_compute_slot', {
        p_task_id: taskId, p_claim_owner: claimOwner, p_lease_seconds: leaseSeconds,
      }) as RpcResult<boolean>, 'acquire compute slot'))
    },

    releaseComputeSlot(taskId: string, claimOwner: string): Promise<boolean> {
      assertUuid(taskId, 'taskId')
      assertText(claimOwner, 'claimOwner', 500)
      return service().then(async (db) => assertRpc(await db.rpc('release_agent_compute_slot', {
        p_task_id: taskId, p_claim_owner: claimOwner,
      }) as RpcResult<boolean>, 'release compute slot'))
    },

    beginWait(input: BeginWaitInput): Promise<number> {
      assertUuid(input.taskId, 'taskId')
      if (input.expectedStatus !== 'dispatching' && input.expectedStatus !== 'running') {
        throw new Error('task cannot begin a wait from this status')
      }
      assertText(input.currentStage, 'currentStage', 200)
      return service().then(async (db) => assertRpc(await db.rpc('begin_agent_wait', {
        p_task_id: input.taskId,
        p_expected_status: input.expectedStatus,
        p_status_reason: input.reason,
        p_current_stage: input.currentStage,
      }) as RpcResult<number>, 'begin agent wait'))
    },

    markTaskTerminal(input: MarkTaskTerminalInput): Promise<boolean> {
      assertUuid(input.taskId, 'taskId')
      if (!['completed', 'failed', 'cancelled'].includes(input.status)) {
        throw new Error('status must be terminal')
      }
      if (input.errorCode && input.errorCode.length > 128) throw new Error('errorCode is too long')
      if (input.errorMessage && input.errorMessage.length > 1000) throw new Error('errorMessage is too long')
      return service().then(async (db) => assertRpc(await db.rpc('mark_agent_task_terminal', {
        p_task_id: input.taskId,
        p_terminal_status: input.status,
        p_output: input.output ?? null,
        p_error_code: input.errorCode ?? null,
        p_error_message: input.errorMessage ?? null,
      }) as RpcResult<boolean>, 'mark task terminal'))
    },

    requestCancellation(taskId: string, requestedBy: string, reason?: string): Promise<boolean> {
      assertUuid(taskId, 'taskId')
      assertUuid(requestedBy, 'requestedBy')
      if (reason && reason.length > 1000) throw new Error('reason is too long')
      return service().then(async (db) => assertRpc(await db.rpc('request_agent_cancellation', {
        p_task_id: taskId, p_requested_by: requestedBy, p_reason: reason ?? null,
      }) as RpcResult<boolean>, 'request cancellation'))
    },
  }
}

export async function createAgentTurn(input: CreateAgentTurnInput): Promise<CreatedAgentTurn> {
  return createTaskStore().createAgentTurn(input)
}

export async function bindWorkflowRun(taskId: string, runId: string): Promise<BindWorkflowRunResult> {
  return createTaskStore().bindWorkflowRun(taskId, runId)
}

export async function acquireComputeSlot(taskId: string, claimOwner: string, leaseSeconds?: number): Promise<boolean> {
  return createTaskStore().acquireComputeSlot(taskId, claimOwner, leaseSeconds)
}

export async function releaseComputeSlot(taskId: string, claimOwner: string): Promise<boolean> {
  return createTaskStore().releaseComputeSlot(taskId, claimOwner)
}

export async function beginWait(input: BeginWaitInput): Promise<number> {
  return createTaskStore().beginWait(input)
}

export async function markTaskTerminal(input: MarkTaskTerminalInput): Promise<boolean> {
  return createTaskStore().markTaskTerminal(input)
}

export async function requestCancellation(taskId: string, requestedBy: string, reason?: string): Promise<boolean> {
  return createTaskStore().requestCancellation(taskId, requestedBy, reason)
}
