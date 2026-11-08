import type { AuthInfo, McpServer } from '@modelcontextprotocol/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import type { AgentToolName } from '@/lib/agent/tool-registry'
import { getAgentToolRegistration } from '@/lib/agent/tool-registry'
import { LINK_SERVER_ERROR } from '@/lib/mcp/b2c-media-links'
import { MCP_DESK_TOOLS, type McpDeskToolName } from '@/lib/mcp/public-tools'
import { CANNOT_SPEND, RECONNECT_FOR_WRITE } from '@/lib/mcp/start-media'
import {
  assertToolAllowed,
  mcpToolActorForPublisher,
  McpToolAccessError,
  type McpToolActor,
} from '@/lib/mcp/tool-access'
import { createServiceClient } from '@/lib/supabase/server'

const WORKSPACE_FIELD = 'The brand workspace. The signed-in person must own it or be A47 staff.'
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
) => Promise<{ success: boolean; data?: unknown; error?: string }>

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
    workspace_id: z.uuid().describe(WORKSPACE_FIELD),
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
): Promise<{ success: boolean; data?: unknown; error?: string }> {
  const run = execute ?? (await import('@/lib/agent/agent-tools')).executeAgentTool
  return run(name, toolArgs, workspaceId, publisherId, service)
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
  if (tool.spends) {
    if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
    if (await deps.externalSpendRefused(actor.publisherId)) return textResult(CANNOT_SPEND)
  }
  const workspaceId = args.workspace_id
  if (typeof workspaceId !== 'string' || !z.uuid().safeParse(workspaceId).success) {
    return textResult('Name the brand workspace.')
  }
  const toolArgs = { ...args }
  delete toolArgs.workspace_id
  try {
    const service = deps.serviceClient ?? await createServiceClient()
    const result = await executeDeskTool(name, toolArgs, workspaceId, actor.publisherId, service, deps.execute)
    if (!result.success) {
      return textResult(result.error?.trim() || 'That did not work. Try again.')
    }
    const body = result.data === undefined ? 'Done.' : JSON.stringify(result.data)
    if (body.length <= RESULT_LIMIT) return textResult(body)
    return textResult(`${body.slice(0, RESULT_LIMIT)}\n…cut off. Ask a smaller question.`)
  } catch {
    console.error('[api/mcp] desk tool failed', name)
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
        description: `${registration.description} Pass workspace_id for the brand. This calls the Mission Control tool. It does not publish.`,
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
}
