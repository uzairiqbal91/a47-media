import { WorkflowAgent, type ModelCallStreamPart } from '@ai-sdk/workflow'
import { isStepCount, type ModelMessage } from 'ai'
import { getWritable } from 'workflow'
import { z } from 'zod'

import { PostgresEffectLedger } from '@/lib/agent/durable/postgres-effect-ledger'
import { projectSafeEffectResult } from '@/lib/agent/durable/safe-effect-result'
import {
  assistantTextFromModelMessages,
  historyToModelMessages,
  type AgentHistoryRow,
} from '@/lib/agent/durable/workflow-messages'
import {
  parseDurableAgentTurnInput,
  type DurableAgentTurnInput,
} from '@/lib/agent/durable/contracts'
import { createOpenRouterWorkflowModel } from '@/lib/ai/openrouter-workflow-model'
import { createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { buildAgentSystemPrompt } from '@/lib/agent/workspace-context'
import {
  workflowApprovalHook,
  workflowApprovalToken,
  type WorkflowApprovalDecision,
} from './agent-turn-spike-hooks'

const AGENT_MODEL = 'anthropic/claude-sonnet-4.5'
const MAX_CONVERSATION_MESSAGES = 20

interface LoadedAgentTurn {
  systemPrompt: string
  messages: ModelMessage[]
  inputMessageCount: number
}

interface FakePaidResult {
  receiptId: string
  label: string
  charged: false
  note: string
}

function parseFakePaidResult(value: Record<string, unknown> | null): FakePaidResult {
  if (
    !value
    || typeof value.receiptId !== 'string'
    || typeof value.label !== 'string'
    || value.charged !== false
    || typeof value.note !== 'string'
  ) {
    throw new Error('Stored fake paid-action result is invalid')
  }
  return value as unknown as FakePaidResult
}

interface TaskRow {
  id: string
  workspace_id: string
  conversation_id: string | null
  triggered_by: string
  status: string
  input: { message?: unknown } | null
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function requireCurrentTask(input: DurableAgentTurnInput): Promise<TaskRow> {
  const service = await createServiceClient()
  const { data: task, error } = await service
    .from('agent_tasks')
    .select('id, workspace_id, conversation_id, triggered_by, status, input')
    .eq('id', input.taskId)
    .maybeSingle()

  if (error || !task) throw new Error('Durable agent task not found')
  const row = task as TaskRow
  if (
    row.workspace_id !== input.workspaceId
    || row.conversation_id !== input.conversationId
    || row.triggered_by !== input.actorUserId
    || row.input?.message !== input.instruction
  ) {
    throw new Error('Durable agent task identity mismatch')
  }

  const actor = await resolveWorkspaceActor(input.workspaceId, input.actorUserId, service, {
    requireOnboarded: true,
  })
  if (!actor.ok) throw new Error('Workspace access denied')

  return row
}

async function loadAgentTurnStep(rawInput: DurableAgentTurnInput): Promise<LoadedAgentTurn> {
  'use step'

  const input = parseDurableAgentTurnInput(rawInput)
  const task = await requireCurrentTask(input)
  const service = await createServiceClient()

  if (task.status === 'processing') {
    const { data: claimed, error: claimError } = await service
      .from('agent_tasks')
      .update({ status: 'executing' })
      .eq('id', input.taskId)
      .eq('status', 'processing')
      .select('id')
      .maybeSingle()
    if (claimError || !claimed) throw new Error('Durable agent task could not be claimed')
  } else if (task.status !== 'executing') {
    throw new Error(`Durable agent task is already ${task.status}`)
  }

  const systemPrompt = await buildAgentSystemPrompt(input.workspaceId, input.actorUserId, service)
  const { data: historyDesc, error: historyError } = await service
    .from('agent_messages')
    .select('role, content, message_type')
    .eq('conversation_id', input.conversationId)
    .order('created_at', { ascending: false })
    .limit(MAX_CONVERSATION_MESSAGES)
  if (historyError) throw new Error(`Failed to load conversation history: ${historyError.message}`)

  const history = historyToModelMessages(
    ([...(historyDesc ?? [])].reverse()) as AgentHistoryRow[],
  )
  const messages: ModelMessage[] = [
    ...history,
    { role: 'user', content: input.instruction },
  ]

  // A step can retry after a partial failure. Make the human message insert idempotent by task id.
  const { data: existingMessage, error: existingMessageError } = await service
    .from('agent_messages')
    .select('id')
    .eq('conversation_id', input.conversationId)
    .contains('metadata', { taskId: input.taskId, workflowSpike: true })
    .maybeSingle()
  if (existingMessageError) {
    throw new Error(`Failed to check workflow message: ${existingMessageError.message}`)
  }
  if (!existingMessage) {
    const { error: insertError } = await service.from('agent_messages').insert({
      conversation_id: input.conversationId,
      workspace_id: input.workspaceId,
      role: 'user',
      message_type: 'text',
      content: input.instruction,
      sender_id: input.actorUserId,
      metadata: { taskId: input.taskId, workflowSpike: true },
    })
    if (insertError) throw new Error(`Failed to persist workflow message: ${insertError.message}`)
  }

  return { systemPrompt, messages, inputMessageCount: messages.length }
}

async function inspectWorkspaceStep(input: DurableAgentTurnInput) {
  'use step'

  await requireCurrentTask(input)
  const service = await createServiceClient()
  const [{ count: messageCount, error: messageError }, { data: recentTasks, error: taskError }] =
    await Promise.all([
      service
        .from('agent_messages')
        .select('*', { count: 'exact', head: true })
        .eq('workspace_id', input.workspaceId),
      service
        .from('agent_tasks')
        .select('id, status, task_type, created_at')
        .eq('workspace_id', input.workspaceId)
        .order('created_at', { ascending: false })
        .limit(5),
    ])
  if (messageError || taskError) throw new Error('Failed to inspect workspace agent state')

  return {
    workspaceId: input.workspaceId,
    messageCount: messageCount ?? 0,
    recentTasks: recentTasks ?? [],
  }
}

async function fakePaidActionStep(
  input: DurableAgentTurnInput,
  args: { label: string },
  toolCallId: string,
): Promise<FakePaidResult> {
  'use step'

  await requireCurrentTask(input)
  const service = await createServiceClient()
  const ledger = new PostgresEffectLedger(service)
  const claimOwner = `workflow-spike-${crypto.randomUUID()}`
  const claim = await ledger.claimEffect({
    taskId: input.taskId,
    toolCallId,
    toolName: 'fake_paid_action',
    toolVersion: 1,
    args,
    claimOwner,
  })
  if (claim.kind === 'replay_succeeded') return parseFakePaidResult(claim.effect.safeResult)
  if (claim.kind === 'determinism_violation') {
    throw new Error(`Fake paid action determinism violation (${claim.errorId})`)
  }
  if (claim.kind !== 'claimed') {
    throw new Error(`Fake paid action requires reconciliation (${claim.effect.id})`)
  }

  await ledger.beginEffectSubmission({
    effectId: claim.effect.id,
    claimOwner,
    claimToken: claim.effect.claimToken,
  })
  const result: FakePaidResult = {
    receiptId: `fake-${input.taskId}-${toolCallId}`,
    label: args.label,
    charged: false,
    note: 'Probe only: no provider was called and no credits were charged.',
  }
  await ledger.markEffectSubmitted({
    effectId: claim.effect.id,
    claimOwner,
    claimToken: claim.effect.claimToken,
    providerExternalId: result.receiptId,
  })
  await ledger.markEffectSucceeded({
    effectId: claim.effect.id,
    expectedState: 'submitted',
    safeResult: projectSafeEffectResult(result),
    settledCredits: 0,
  })
  return result
}

async function verifyApprovalAfterResumeStep(
  input: DurableAgentTurnInput,
  decision: WorkflowApprovalDecision,
): Promise<{ approved: boolean; approvedBy: string; comment?: string }> {
  'use step'

  const task = await requireCurrentTask(input)
  if (task.triggered_by === decision.approvedBy) {
    throw new Error('The task author cannot approve their own action')
  }

  const service = await createServiceClient()
  const approverActor = await resolveWorkspaceActor(input.workspaceId, decision.approvedBy, service, {
    requireOnboarded: true,
  })
  if (!approverActor.ok) throw new Error('Approver no longer has workspace access')

  const { data: approver, error } = await service
    .from('compliance_workspace_approvers')
    .select('id')
    .eq('client_workspace_id', input.workspaceId)
    .eq('approver_id', decision.approvedBy)
    .is('revoked_at', null)
    .maybeSingle()
  if (error || !approver) throw new Error('Approver is no longer active for this workspace')

  return decision
}

async function persistSuccessStep(
  input: DurableAgentTurnInput,
  resultMessages: ModelMessage[],
  inputMessageCount: number,
): Promise<void> {
  'use step'

  await requireCurrentTask(input)
  const service = await createServiceClient()
  const assistantTexts = assistantTextFromModelMessages(resultMessages, inputMessageCount)

  for (let index = 0; index < assistantTexts.length; index += 1) {
    const text = assistantTexts[index]
    const metadata = { taskId: input.taskId, workflowSpike: true, outputIndex: index }
    const { data: existing, error: readError } = await service
      .from('agent_messages')
      .select('id')
      .eq('conversation_id', input.conversationId)
      .contains('metadata', metadata)
      .maybeSingle()
    if (readError) throw new Error(`Failed to check agent output: ${readError.message}`)
    if (existing) continue

    const { error: insertError } = await service.from('agent_messages').insert({
      conversation_id: input.conversationId,
      workspace_id: input.workspaceId,
      role: 'agent',
      message_type: 'text',
      content: text,
      metadata,
    })
    if (insertError) throw new Error(`Failed to persist agent output: ${insertError.message}`)
  }

  const { error: updateError } = await service
    .from('agent_tasks')
    .update({
      status: 'completed',
      output: {
        workflowSpike: true,
        assistantMessageCount: assistantTexts.length,
      },
    })
    .eq('id', input.taskId)
    .eq('status', 'executing')
  if (updateError) throw new Error(`Failed to complete workflow task: ${updateError.message}`)
}

async function persistFailureStep(input: DurableAgentTurnInput, message: string): Promise<void> {
  'use step'

  const service = await createServiceClient()
  await service
    .from('agent_tasks')
    .update({ status: 'failed', error: message.slice(0, 2_000) })
    .eq('id', input.taskId)
    .in('status', ['processing', 'executing'])
}

/** One durable workflow run per human instruction. */
export async function runAgentTurnSpike(rawInput: DurableAgentTurnInput): Promise<{ taskId: string }> {
  'use workflow'

  const input = parseDurableAgentTurnInput(rawInput)
  try {
    const loaded = await loadAgentTurnStep(input)
    const tools = {
      inspect_workspace: {
        description: 'Inspect recent agent task state for this workspace without changing anything.',
        inputSchema: z.strictObject({}),
        execute: async () => inspectWorkspaceStep(input),
      },
      fake_paid_action: {
        description:
          'Run the ledger-backed paid-action probe. It never contacts a provider or charges credits.',
        inputSchema: z.strictObject({
          label: z.string().trim().min(1).max(120),
        }),
        execute: async (args: { label: string }, options: { toolCallId: string }) =>
          fakePaidActionStep(input, args, options.toolCallId),
      },
      request_publish_approval: {
        description:
          'Pause this workflow and request an independent configured human approver. This probe never publishes.',
        inputSchema: z.strictObject({
          summary: z.string().trim().min(1).max(500),
        }),
        execute: async (
          _args: { summary: string },
          options: { toolCallId: string },
        ) => {
          const hook = workflowApprovalHook.create({
            token: workflowApprovalToken(input.taskId, options.toolCallId),
          })
          const decision = await hook
          return verifyApprovalAfterResumeStep(input, decision)
        },
      },
    }

    const agent = new WorkflowAgent({
      model: createOpenRouterWorkflowModel(AGENT_MODEL),
      instructions: `${loaded.systemPrompt}\n\n## Durable runtime spike\nThis isolated probe exposes only inspect_workspace, fake_paid_action, and request_publish_approval. Never claim that fake_paid_action charged money or that request_publish_approval published content. Do not call complete_task; finish by replying to the operator.`,
      tools,
      stopWhen: isStepCount(15),
      temperature: 0.7,
      maxOutputTokens: 4_096,
    })
    const result = await agent.stream({
      messages: loaded.messages,
      writable: getWritable<ModelCallStreamPart>(),
    })

    await persistSuccessStep(input, result.messages, loaded.inputMessageCount)
    return { taskId: input.taskId }
  } catch (error) {
    await persistFailureStep(input, errorMessage(error))
    throw error
  }
}
