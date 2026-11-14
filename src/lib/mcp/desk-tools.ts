import type { AuthInfo, McpServer } from '@modelcontextprotocol/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { after } from 'next/server'
import { z } from 'zod'
import type { AgentToolContext } from '@/lib/agent/agent-tools'
import type { AgentToolName } from '@/lib/agent/tool-registry'
import { getAgentToolRegistration } from '@/lib/agent/tool-registry'
import {
  noteResult,
  readPassedWorkspaceId,
  WORKSPACE_ID_FIELD,
  workspaceForToolCall,
  type PickAccountWorkspace,
} from '@/lib/mcp/account-workspaces'
import { LINK_SERVER_ERROR } from '@/lib/mcp/b2c-media-links'
import { MCP_DESK_TOOLS, type McpDeskToolName } from '@/lib/mcp/public-tools'
import { CANNOT_SPEND, RECONNECT_FOR_WRITE } from '@/lib/mcp/start-media'
import {
  assertToolAllowed,
  mcpToolActorForPublisher,
  McpToolAccessError,
  type McpToolActor,
} from '@/lib/mcp/tool-access'
import { readMcpWatch, startMcpWatch, type McpWatchOutcome } from '@/lib/mcp/watch-jobs'
import { createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WORKSPACE_FIELD = WORKSPACE_ID_FIELD
const RESULT_LIMIT = 12_000

export type DeskActor = { publisherId: string; canSpend: boolean }

type DeskResult = {
  isError?: true
  content: Array<{ type: 'text'; text: string }>
}

type ExecuteDeskTool = (
  toolName: AgentToolName,
  toolArgs: Record<string, unknown>,
  workspaceId: string,
  userId: string,
  serviceClient: SupabaseClient,
  conversationId?: string | null,
  context?: AgentToolContext,
) => Promise<{ success: boolean; data?: unknown; error?: string }>

/** May this person use this workspace? The same check, and the same refusal, as the executor. */
type CanUseWorkspace = (
  workspaceId: string,
  publisherId: string,
  service: SupabaseClient,
) => Promise<{ ok: true } | { ok: false; message: string }>

const NO_WORKSPACE_ACCESS = 'Workspace not found or access denied.'

const canUseWorkspace: CanUseWorkspace = async (workspaceId, publisherId, service) => {
  const actor = await resolveWorkspaceActor(workspaceId, publisherId, service, { requireOnboarded: true })
  if (actor.ok) return { ok: true }
  return {
    ok: false,
    message: actor.reason === 'infra_error' ? 'Workspace access check failed. Try again.' : NO_WORKSPACE_ACCESS,
  }
}

export const WATCH_RUNNING_TEXT = (id: string) =>
  'Still watching. This video takes longer than the app waits, so the watch carries on and is charged once. '
  + `Call get_watch_result with this watch_id in about a minute.\nwatch_id: ${id}`
export const WATCH_LOST_TEXT = (id: string) =>
  'This watch stopped before it saved an answer. It may have been charged: A47 has been told and will check it. '
  + `You can start the watch again.\nwatch_id: ${id}`
export const WATCH_GONE_TEXT =
  'No watch with that id. Answers are kept for 24 hours, so an older watch is gone. Start the watch again.'

function textResult(text: string, isError = false): DeskResult {
  return isError
    ? { isError: true, content: [{ type: 'text', text }] }
    : { content: [{ type: 'text', text }] }
}

function recordOf(value: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value))
}

function deskSchema(name: McpDeskToolName) {
  const schema = getAgentToolRegistration(name)?.inputSchema
  if (!schema || !(schema instanceof z.ZodObject)) {
    throw new Error(`ENG-1867: ${name} is not an object schema`)
  }
  return schema.extend({
    workspace_id: z.uuid().optional().describe(WORKSPACE_FIELD),
  })
}

/**
 * Calls the Mission Control executor for this person and this workspace.
 * `executeAgentTool` checks workspace ownership (`created_by` or staff) before the tool runs.
 * The dynamic import keeps that executor off the registration path and out of the unit test.
 */
async function executeDeskTool(
  name: McpDeskToolName,
  toolArgs: Record<string, unknown>,
  workspaceId: string,
  publisherId: string,
  service: SupabaseClient,
  execute?: ExecuteDeskTool,
  context?: AgentToolContext,
): Promise<{ success: boolean; data?: unknown; error?: string }> {
  const run = execute ?? (await import('@/lib/agent/agent-tools')).executeAgentTool
  return context
    ? run(name, toolArgs, workspaceId, publisherId, service, null, context)
    : run(name, toolArgs, workspaceId, publisherId, service)
}

function dataResult(data: unknown): DeskResult {
  const body = data === undefined ? 'Done.' : JSON.stringify(data)
  if (body.length <= RESULT_LIMIT) return textResult(body)
  return textResult(`${body.slice(0, RESULT_LIMIT)}\n…cut off. Ask a smaller question.`)
}

/** ENG-2034 — what an MCP watch says, for each state of its saved row. */
export function watchOutcomeResult(outcome: McpWatchOutcome): DeskResult {
  switch (outcome.kind) {
    case 'answer':
      return dataResult(outcome.data)
    case 'failed':
      return textResult(outcome.message)
    case 'running':
      return textResult(WATCH_RUNNING_TEXT(outcome.id))
    case 'lost':
      return textResult(WATCH_LOST_TEXT(outcome.id))
    case 'gone':
      return textResult(WATCH_GONE_TEXT)
    case 'refused':
      return textResult(outcome.message)
  }
}

export async function runDeskTool(
  name: McpDeskToolName,
  args: Record<string, unknown>,
  actor: DeskActor | null,
  deps: {
    externalSpendRefused: (publisherId: string) => Promise<boolean>
    serviceClient?: SupabaseClient
    execute?: ExecuteDeskTool
    toolActor?: McpToolActor
    /** ENG-2034 test seams for the kept watch. */
    canUseWorkspace?: CanUseWorkspace
    origin?: string
    pickWorkspace?: PickAccountWorkspace
    schedule?: (work: () => Promise<void>) => void
    watchWaitMs?: number
  },
): Promise<DeskResult> {
  if (!actor) return textResult(LINK_SERVER_ERROR, true)
  const tool = MCP_DESK_TOOLS.find((item) => item.name === name)
  if (!tool) return textResult(LINK_SERVER_ERROR, true)
  try {
    const toolActor = deps.toolActor ?? await mcpToolActorForPublisher(actor.publisherId, deps.serviceClient)
    assertToolAllowed(name, toolActor)
  } catch (error) {
    if (error instanceof McpToolAccessError) return textResult(error.message, true)
    throw error
  }
  const passedId = readPassedWorkspaceId(args.workspace_id)
  if (tool.spends && passedId.state === 'invalid') {
    if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
    if (await deps.externalSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
  }
  const chosen = await workspaceForToolCall({
    raw: args.workspace_id,
    userId: actor.publisherId,
    client: deps.serviceClient,
    origin: deps.origin,
    pickWorkspace: deps.pickWorkspace,
  })
  if (!chosen.ok) return textResult(chosen.message, chosen.isError)
  const workspaceId = chosen.workspaceId
  const say = (body: string, isError = false): DeskResult => noteResult(textResult(body, isError), chosen.line)
  if (tool.spends) {
    if (!actor.canSpend) return say(RECONNECT_FOR_WRITE)
    if (await deps.externalSpendRefused(actor.publisherId)) return say(CANNOT_SPEND)
  }
  const toolArgs = { ...args }
  delete toolArgs.workspace_id
  try {
    const service = chosen.client ?? deps.serviceClient ?? await createServiceClient()
    if (name === 'watch_video') {
      // ENG-2034 — the app stops waiting long before a long watch ends: keep the answer for 24 hours.
      const outcome = await startMcpWatch({
        service,
        workspaceId,
        publisherId: actor.publisherId,
        args: toolArgs,
        canUse: () => (deps.canUseWorkspace ?? canUseWorkspace)(workspaceId, actor.publisherId, service),
        run: (watchId) => executeDeskTool(
          name, toolArgs, workspaceId, actor.publisherId, service, deps.execute, { watchIdempotencyKey: watchId },
        ),
        schedule: deps.schedule ?? ((work) => after(work)),
        waitMs: deps.watchWaitMs,
      })
      return noteResult(watchOutcomeResult(outcome), chosen.line)
    }
    const result = await executeDeskTool(name, toolArgs, workspaceId, actor.publisherId, service, deps.execute)
    if (!result.success) {
      return say(result.error?.trim() || 'That did not work. Try again.')
    }
    return noteResult(dataResult(result.data), chosen.line)
  } catch {
    console.error('[api/mcp] desk tool failed', name)
    return say(LINK_SERVER_ERROR, true)
  }
}

export const GET_WATCH_RESULT_TOOL = 'get_watch_result'

const WATCH_VIDEO_MCP_LINE =
  ' On MCP, a long watch answers "Still watching" with a watch_id: call get_watch_result with it, and do not start the same watch again.'
  + ' The answer is kept for 24 hours, then deleted.'

const GET_WATCH_RESULT_DESCRIPTION =
  'The answer of a watch_video that said "Still watching", by its watch_id. Free. '
  + 'It returns the transcript and breakdown when the watch is done, "Still watching" while it runs, or why it failed. '
  + 'Answers are kept for 24 hours. Never start the same watch_video again to get the answer: call this instead.'

/** ENG-2034 — `get_watch_result`: the kept answer of one MCP watch, for a person who may use its workspace. */
export async function runWatchResult(
  args: Record<string, unknown>,
  actor: DeskActor | null,
  deps: {
    serviceClient?: SupabaseClient
    toolActor?: McpToolActor
    canUseWorkspace?: CanUseWorkspace
  } = {},
): Promise<DeskResult> {
  if (!actor) return textResult(LINK_SERVER_ERROR, true)
  try {
    const toolActor = deps.toolActor ?? await mcpToolActorForPublisher(actor.publisherId, deps.serviceClient)
    assertToolAllowed(GET_WATCH_RESULT_TOOL, toolActor)
  } catch (error) {
    if (error instanceof McpToolAccessError) return textResult(error.message, true)
    throw error
  }
  const watchId = z.uuid().safeParse(args.watch_id)
  if (!watchId.success) return textResult('Pass the watch_id from the "Still watching" reply.')
  try {
    const service = deps.serviceClient ?? await createServiceClient()
    const check = deps.canUseWorkspace ?? canUseWorkspace
    const outcome = await readMcpWatch({
      service,
      watchId: watchId.data,
      canUse: async (workspaceId) => (await check(workspaceId, actor.publisherId, service)).ok,
    })
    return watchOutcomeResult(outcome)
  } catch {
    console.error('[api/mcp] get_watch_result failed')
    return textResult(LINK_SERVER_ERROR, true)
  }
}

export function registerDeskTools(
  server: Pick<McpServer, 'registerTool'>,
  auth: {
    actorFromAuth: (authInfo: AuthInfo | undefined) => DeskActor | null
    externalSpendRefused: (publisherId: string) => Promise<boolean>
  },
): void {
  for (const tool of MCP_DESK_TOOLS) {
    const registration = getAgentToolRegistration(tool.name)
    if (!registration) throw new Error(`ENG-1867: missing ${tool.name}`)
    server.registerTool(
      tool.name,
      {
        title: registration.label,
        description: `${registration.description}${tool.name === 'watch_video' ? WATCH_VIDEO_MCP_LINE : ''} workspace_id is optional when this account has one workspace, or a personal one. This calls the Mission Control tool. It does not publish.`,
        inputSchema: deskSchema(tool.name),
        annotations: { readOnlyHint: !tool.spends },
      },
      async (args, ctx) => runDeskTool(
        tool.name,
        recordOf(args),
        auth.actorFromAuth(ctx.http?.authInfo),
        { externalSpendRefused: auth.externalSpendRefused },
      ),
    )
  }
  server.registerTool(
    GET_WATCH_RESULT_TOOL,
    {
      title: 'Get watch result',
      description: GET_WATCH_RESULT_DESCRIPTION,
      inputSchema: z.object({
        watch_id: z.uuid().describe('The watch_id from the "Still watching" reply.'),
      }),
      annotations: { readOnlyHint: true },
    },
    async (args, ctx) => runWatchResult(recordOf(args), auth.actorFromAuth(ctx.http?.authInfo)),
  )
}
