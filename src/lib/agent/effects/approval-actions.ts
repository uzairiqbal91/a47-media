import type { SupabaseClient } from '@supabase/supabase-js'

import { hashEffectArgs } from '@/lib/agent/durable/canonical-effect-args'
import { getAgentToolRegistration, type AgentToolName } from '@/lib/agent/tool-registry'
import type { AgentEffectTask, ResolvedApprovalAction } from './executor'

type ApprovalActionInput = Readonly<{
  toolName: AgentToolName
  operationKey: string
  args: Record<string, unknown>
  task: AgentEffectTask
  client: SupabaseClient
}>

function stringArg(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  return typeof value === 'string' ? value.trim() : ''
}

function sortedStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return Array.from(new Set(value.map(String).map((item) => item.trim()).filter(Boolean))).sort()
}

function assertWorkspaceResource(
  row: Record<string, unknown> | null,
  workspaceId: string,
  workspaceKey: string,
  resourceName: string,
): Record<string, unknown> {
  if (!row) throw new Error(`${resourceName} was not found`)
  if (row[workspaceKey] !== workspaceId) throw new Error(`${resourceName} is not in this workspace`)
  return row
}

async function loadContentOutput(
  client: SupabaseClient,
  workspaceId: string,
  contentOutputId: string,
): Promise<Record<string, unknown>> {
  const { data, error } = await client
    .from('content_outputs')
    .select('id, client_workspace_id, version_number, review_status, status, video_status, updated_at')
    .eq('id', contentOutputId)
    .eq('client_workspace_id', workspaceId)
    .single()
  if (error) throw new Error(`content output approval lookup failed: ${error.message}`)
  return assertWorkspaceResource(
    data as Record<string, unknown> | null,
    workspaceId,
    'client_workspace_id',
    'content output',
  )
}

async function loadAvatarGeneration(
  client: SupabaseClient,
  workspaceId: string,
  avatarId: string,
): Promise<Record<string, unknown>> {
  const { data, error } = await client
    .from('ai_avatar_generations')
    .select('id, client_workspace_id, status, updated_at, external_task_id')
    .eq('id', avatarId)
    .eq('client_workspace_id', workspaceId)
    .single()
  if (error) throw new Error(`avatar approval lookup failed: ${error.message}`)
  return assertWorkspaceResource(
    data as Record<string, unknown> | null,
    workspaceId,
    'client_workspace_id',
    'avatar generation',
  )
}

function contentOutputVersions(row: Record<string, unknown>): Record<string, unknown> {
  return {
    contentOutputId: row.id,
    contentOutputVersion: row.version_number,
    reviewStatus: row.review_status,
    status: row.status,
    videoStatus: row.video_status,
    updatedAt: row.updated_at,
  }
}

export function approvalActionHash(
  action: ResolvedApprovalAction,
  toolVersion: number,
): string {
  return hashEffectArgs(action.action, toolVersion)
}

export async function resolveAgentEffectApprovalAction(
  input: ApprovalActionInput,
): Promise<ResolvedApprovalAction> {
  const registration = getAgentToolRegistration(input.toolName)
  if (!registration) throw new Error('Unsupported approval tool')

  if (input.toolName === 'publish_content') {
    const contentOutputId = stringArg(input.args, 'content_output_id')
    const platforms = sortedStringList(input.args.platforms)
    const row = await loadContentOutput(input.client, input.task.workspaceId, contentOutputId)
    return {
      actionType: 'publish_content',
      action: {
        toolName: 'publish_content',
        contentOutputId,
        platforms,
      },
      resourceVersions: contentOutputVersions(row),
      platform: null,
      accountId: null,
      maxCredits: registration.maxCredits,
    }
  }

  if (input.toolName === 'delete_avatar') {
    const avatarId = stringArg(input.args, 'avatar_id')
    const row = await loadAvatarGeneration(input.client, input.task.workspaceId, avatarId)
    return {
      actionType: 'delete_avatar',
      action: {
        toolName: 'delete_avatar',
        avatarId,
      },
      resourceVersions: {
        avatarId: row.id,
        status: row.status,
        externalTaskId: row.external_task_id,
        updatedAt: row.updated_at,
      },
      platform: null,
      accountId: null,
      maxCredits: registration.maxCredits,
    }
  }

  if (input.toolName === 'resolve_partial_video') {
    const action = stringArg(input.args, 'action')
    if (action !== 'accept_partial') {
      throw new Error('Only accept_partial requires approval')
    }
    const contentOutputId = stringArg(input.args, 'content_output_id')
    const row = await loadContentOutput(input.client, input.task.workspaceId, contentOutputId)
    return {
      actionType: 'resolve_partial_video.accept_partial',
      action: {
        toolName: 'resolve_partial_video',
        contentOutputId,
        action: 'accept_partial',
      },
      resourceVersions: contentOutputVersions(row),
      platform: null,
      accountId: null,
      maxCredits: registration.maxCredits,
    }
  }

  throw new Error(`Tool ${input.toolName} does not have an approval action resolver`)
}
