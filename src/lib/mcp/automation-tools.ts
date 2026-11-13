import type { AuthInfo, McpServer } from '@modelcontextprotocol/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import {
  automationSummary,
  buildMcpCreateBody,
  createAutomation,
  deleteAutomation,
  getAutomation,
  listAutomations,
  prepareAutomationRun,
  readAutomationResult,
  resolveAutomationTimezone,
  setAutomationStatus,
  updateAutomation,
  UTC_TIMEZONE_NOTE,
  type AutomationSummary,
} from '@/lib/automation/manage'
import { LINK_SERVER_ERROR } from '@/lib/mcp/b2c-media-links'
import { CANNOT_SPEND, RECONNECT_FOR_WRITE } from '@/lib/mcp/start-media'
import {
  assertToolAllowed,
  MCP_AUTOMATION_TOOL_NAMES,
  mcpToolActorForPublisher,
  McpToolAccessError,
  type McpToolActor,
} from '@/lib/mcp/tool-access'
import { createServiceClient } from '@/lib/supabase/server'

const WORKSPACE_FIELD = 'The brand workspace. The signed-in person must own it or be A47 staff.'

export const RUN_AUTOMATION_CONFIRM_LINE =
  'This uses workspace usage, the same as a chat turn. Say yes to run it.'

export const DELETE_AUTOMATION_CONFIRM_LINE =
  'Say confirm: true to delete this automation. Nothing was deleted.'

export type AutomationToolName = (typeof MCP_AUTOMATION_TOOL_NAMES)[number]

type ToolActor = { publisherId: string; canSpend: boolean }

type ToolResult = {
  isError?: true
  content: Array<{ type: 'text'; text: string }>
}

type ToolDeps = {
  serviceClient?: SupabaseClient
  toolActor?: McpToolActor
  externalSpendRefused?: (publisherId: string) => Promise<boolean>
}

const workspaceId = z.uuid().describe(WORKSPACE_FIELD)
const automationId = z.uuid().describe('The automation id.')

const scheduleType = z.enum(['hourly', 'daily', 'weekly'])
const scheduleDays = z.array(z.number().int().min(0).max(6))

function textResult(text: string, isError = false): ToolResult {
  return isError
    ? { isError: true, content: [{ type: 'text', text }] }
    : { content: [{ type: 'text', text }] }
}

function recordOf(value: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value))
}

async function errorText(response: Response): Promise<string> {
  try {
    const body = await response.json() as { error?: unknown }
    if (typeof body.error === 'string' && body.error.trim()) return body.error
  } catch {
    return 'That did not work. Try again.'
  }
  return 'That did not work. Try again.'
}

function summaryLine(summary: AutomationSummary, note?: string): string {
  return [note, JSON.stringify(summary)].filter((line): line is string => Boolean(line)).join('\n')
}

async function summaryFrom(response: Response, note?: string): Promise<ToolResult> {
  if (response.status >= 400) return textResult(await errorText(response), true)
  const body = await response.json() as { automation?: Record<string, unknown> }
  if (!body.automation) return textResult('That did not work. Try again.', true)
  return textResult(summaryLine(automationSummary(body.automation), note))
}

function passed(args: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(args, key) && args[key] !== undefined
}

export async function runAutomationTool(
  name: AutomationToolName,
  args: Record<string, unknown>,
  actor: ToolActor | null,
  deps: ToolDeps = {},
): Promise<ToolResult> {
  if (!actor) return textResult(LINK_SERVER_ERROR, true)
  try {
    const toolActor = deps.toolActor ?? await mcpToolActorForPublisher(actor.publisherId, deps.serviceClient)
    assertToolAllowed(name, toolActor)
  } catch (error) {
    if (error instanceof McpToolAccessError) return textResult(error.message, true)
    throw error
  }

  const workspace = z.uuid().safeParse(args.workspace_id)
  if (!workspace.success) return textResult('Name the brand workspace.')

  if (name === 'delete_automation' && args.confirm !== true) {
    return textResult(DELETE_AUTOMATION_CONFIRM_LINE)
  }
  if (name === 'run_automation' && args.confirm_spend !== true) {
    return textResult(RUN_AUTOMATION_CONFIRM_LINE)
  }
  if (name === 'run_automation') {
    if (!actor.canSpend) return textResult(RECONNECT_FOR_WRITE)
    if (deps.externalSpendRefused && await deps.externalSpendRefused(actor.publisherId)) {
      return textResult(CANNOT_SPEND)
    }
  }

  const service = deps.serviceClient ?? await createServiceClient()
  const userId = actor.publisherId
  const workspaceIdValue = workspace.data

  try {
    switch (name) {
      case 'list_automations': {
        const response = await listAutomations({
          userId,
          userClient: service,
          workspaceId: workspaceIdValue,
        })
        if (response.status >= 400) return textResult(await errorText(response), true)
        const body = await response.json() as { automations?: Record<string, unknown>[] }
        const rows = Array.isArray(body.automations) ? body.automations : []
        return textResult(JSON.stringify(rows.map((row) => automationSummary(row))))
      }
      case 'get_automation': {
        const id = z.uuid().safeParse(args.automation_id)
        if (!id.success) return textResult('Name the automation.')
        const response = await getAutomation({
          userId,
          automationId: id.data,
          workspaceId: workspaceIdValue,
        })
        return summaryFrom(response)
      }
      case 'create_automation': {
        const instruction = typeof args.instruction === 'string' ? args.instruction : ''
        const zone = await resolveAutomationTimezone(service, workspaceIdValue, args.timezone)
        const schedule = scheduleType.safeParse(args.schedule_type)
        const response = await createAutomation({
          userId,
          userClient: service,
          status: args.status === 'paused' ? 'paused' : 'active',
          body: buildMcpCreateBody({
            workspaceId: workspaceIdValue,
            instruction,
            name: typeof args.name === 'string' ? args.name : null,
            scheduleType: schedule.success ? schedule.data : null,
            scheduleTime: typeof args.schedule_time === 'string' ? args.schedule_time : null,
            scheduleDays: scheduleDays.safeParse(args.schedule_days).success
              ? args.schedule_days as number[]
              : null,
            timezone: zone.timezone,
            evergreenBeat: args.evergreen_beat === true,
          }),
        })
        return summaryFrom(response, zone.usedUtcFallback ? UTC_TIMEZONE_NOTE : undefined)
      }
      case 'update_automation': {
        const id = z.uuid().safeParse(args.automation_id)
        if (!id.success) return textResult('Name the automation.')
        const body: Record<string, unknown> = {}
        if (passed(args, 'name')) body.name = args.name
        if (passed(args, 'instruction')) body.instruction = args.instruction
        if (passed(args, 'schedule_type')) body.schedule_type = args.schedule_type
        if (passed(args, 'schedule_time')) body.schedule_time = args.schedule_time
        if (passed(args, 'schedule_days')) body.schedule_days = args.schedule_days
        if (passed(args, 'timezone')) body.timezone = args.timezone
        if (passed(args, 'evergreen_beat')) body.evergreen_beat = args.evergreen_beat
        const response = await updateAutomation({
          userId,
          userClient: service,
          automationId: id.data,
          workspaceId: workspaceIdValue,
          body,
        })
        return summaryFrom(response)
      }
      case 'set_automation_status': {
        const id = z.uuid().safeParse(args.automation_id)
        if (!id.success) return textResult('Name the automation.')
        const status = args.status === 'active' || args.status === 'paused' ? args.status : null
        if (!status) return textResult('Status must be active or paused.')
        const response = await setAutomationStatus({
          userId,
          automationId: id.data,
          workspaceId: workspaceIdValue,
          status,
        })
        return summaryFrom(response)
      }
      case 'delete_automation': {
        const id = z.uuid().safeParse(args.automation_id)
        if (!id.success) return textResult('Name the automation.')
        const response = await deleteAutomation({
          userId,
          automationId: id.data,
          workspaceId: workspaceIdValue,
        })
        if (response.status >= 400) return textResult(await errorText(response), true)
        return textResult(JSON.stringify({ deleted: true, id: id.data }))
      }
      case 'run_automation': {
        const id = z.uuid().safeParse(args.automation_id)
        if (!id.success) return textResult('Name the automation.')
        const prepared = await prepareAutomationRun({
          userId,
          automationId: id.data,
          workspaceId: workspaceIdValue,
          runOnA47: args.run_on_a47 === true,
        })
        if (!prepared.ok) return textResult(await errorText(prepared.response), true)
        const started = await prepared.execute()
        if (!started.taskId) {
          return textResult(started.error ?? 'That did not work. Try again.', true)
        }
        return textResult(JSON.stringify({ started: true, task_id: started.taskId }))
      }
      case 'get_automation_result': {
        const id = z.uuid().safeParse(args.automation_id)
        if (!id.success) return textResult('Name the automation.')
        const response = await readAutomationResult({
          userId,
          automationId: id.data,
          workspaceId: workspaceIdValue,
        })
        if (response.status >= 400) return textResult(await errorText(response), true)
        const body = await response.json() as { result?: unknown }
        return textResult(JSON.stringify(body.result ?? null))
      }
      default: {
        const _exhaustive: never = name
        return _exhaustive
      }
    }
  } catch (error) {
    console.error('[api/mcp] automation tool failed', name, error instanceof Error ? error.message : 'unknown')
    return textResult(LINK_SERVER_ERROR, true)
  }
}

const SHARED = ' Staff only. Pass workspace_id. It does not publish.'

export function registerAutomationTools(
  server: Pick<McpServer, 'registerTool'>,
  auth: {
    actorFromAuth: (authInfo: AuthInfo | undefined) => ToolActor | null
    externalSpendRefused: (publisherId: string) => Promise<boolean>
  },
): void {
  const run = (name: AutomationToolName) => async (
    args: object,
    ctx: { http?: { authInfo?: AuthInfo } },
  ) => runAutomationTool(
    name,
    recordOf(args),
    auth.actorFromAuth(ctx.http?.authInfo),
    { externalSpendRefused: auth.externalSpendRefused },
  )

  server.registerTool(
    'list_automations',
    {
      title: 'List automations',
      description: `Lists this workspace's automations. Returns id, name, status, schedule, last run and run count.${SHARED}`,
      inputSchema: z.object({ workspace_id: workspaceId }),
      annotations: { readOnlyHint: true },
    },
    run('list_automations'),
  )
  server.registerTool(
    'get_automation',
    {
      title: 'Get automation',
      description: `Reads one automation. Returns id, name, status, schedule, last run and run count.${SHARED}`,
      inputSchema: z.object({ workspace_id: workspaceId, automation_id: automationId }),
      annotations: { readOnlyHint: true },
    },
    run('get_automation'),
  )
  server.registerTool(
    'create_automation',
    {
      title: 'Create automation',
      description: 'Creates one automation. Instruction is required, 10,000 characters max. '
        + 'Name defaults to "Untitled automation". Schedule defaults to daily at 09:00. '
        + 'Weekly defaults to weekdays. Evergreen beat defaults to off. '
        + 'Timezone uses the one you pass, then the workspace timezone, then UTC. '
        + `Status defaults to active. Pass paused to leave it off.${SHARED}`,
      inputSchema: z.object({
        workspace_id: workspaceId,
        instruction: z.string().min(1).max(10000).describe('What the agent should make each run.'),
        name: z.string().optional(),
        schedule_type: scheduleType.optional(),
        schedule_time: z.string().optional().describe('HH:MM or HH:MM:SS. Daily and weekly default to 09:00.'),
        schedule_days: scheduleDays.optional().describe('0 is Sunday. Weekly defaults to Monday through Friday.'),
        timezone: z.string().optional(),
        evergreen_beat: z.boolean().optional(),
        status: z.enum(['active', 'paused']).optional(),
      }),
      annotations: { readOnlyHint: false },
    },
    run('create_automation'),
  )
  server.registerTool(
    'update_automation',
    {
      title: 'Update automation',
      description: `Edits one automation. Pass only the fields to change.${SHARED}`,
      inputSchema: z.object({
        workspace_id: workspaceId,
        automation_id: automationId,
        name: z.string().optional(),
        instruction: z.string().optional(),
        schedule_type: scheduleType.optional(),
        schedule_time: z.string().nullable().optional(),
        schedule_days: scheduleDays.nullable().optional(),
        timezone: z.string().optional(),
        evergreen_beat: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false },
    },
    run('update_automation'),
  )
  server.registerTool(
    'set_automation_status',
    {
      title: 'Set automation status',
      description: `Sets one automation to active or paused. Turning it on needs an instruction.${SHARED}`,
      inputSchema: z.object({
        workspace_id: workspaceId,
        automation_id: automationId,
        status: z.enum(['active', 'paused']),
      }),
      annotations: { readOnlyHint: false },
    },
    run('set_automation_status'),
  )
  server.registerTool(
    'delete_automation',
    {
      title: 'Delete automation',
      description: `Deletes one automation. Pass confirm: true. Without it, nothing is deleted.${SHARED}`,
      inputSchema: z.object({
        workspace_id: workspaceId,
        automation_id: automationId,
        confirm: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false },
    },
    run('delete_automation'),
  )
  server.registerTool(
    'run_automation',
    {
      title: 'Run automation',
      description: 'Runs one automation now and returns the task id. '
        + 'Without confirm_spend: true it only says this uses workspace usage, the same as a chat turn. '
        + 'A second run within 2 minutes is refused. Out of usage returns the same choice as the website. '
        + `It does not publish.${SHARED}`,
      inputSchema: z.object({
        workspace_id: workspaceId,
        automation_id: automationId,
        confirm_spend: z.boolean().optional(),
        run_on_a47: z.boolean().optional().describe('Staff only, after the client is out of usage.'),
      }),
      annotations: { readOnlyHint: false },
    },
    run('run_automation'),
  )
  server.registerTool(
    'get_automation_result',
    {
      title: 'Get automation result',
      description: 'The latest run of one automation: last run, task status, error code and draft id. '
        + `Free.${SHARED}`,
      inputSchema: z.object({ workspace_id: workspaceId, automation_id: automationId }),
      annotations: { readOnlyHint: true },
    },
    run('get_automation_result'),
  )
}
