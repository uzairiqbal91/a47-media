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
import {
  adResultUrl,
  automationPageUrl,
  quoteAdAutomation,
  quotePostAutomation,
  quoteStoryAutomation,
  readAutomationOutput,
} from '@/lib/automation/output-type'
import {
  noteResult,
  WORKSPACE_ID_FIELD,
  workspaceForToolCall,
  type PickAccountWorkspace,
} from '@/lib/mcp/account-workspaces'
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

const WORKSPACE_FIELD = WORKSPACE_ID_FIELD

export const RUN_AUTOMATION_CONFIRM_LINE = quotePostAutomation().line

export const AD_RUN_PRICE_UNKNOWN =
  "This ad's price could not be worked out, so it was not started. Ask again when the price can be quoted."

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
  origin?: string
  pickWorkspace?: PickAccountWorkspace
}

const workspaceId = z.uuid().optional().describe(WORKSPACE_FIELD)
const automationId = z.uuid().describe('The automation id.')

const scheduleType = z.enum(['hourly', 'daily', 'weekly'])
const scheduleDays = z.array(z.number().int().min(0).max(6))
const AD_MODE_FIELD = "Ad automations only. 'reel' makes an organic Reel with no offer or shop link, ending on a send line. A47 staff only."
const adMode = z.enum(['ad', 'reel'])
const VARIETY_FIELD = 'Generate a fresh idea or episode concept on each run instead of repeating the same concept. Recent runs\' concepts are taken into account to avoid repetition. Defaults to off.'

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
  let body: { automation?: Record<string, unknown>; needs_confirm?: unknown; line?: unknown; error?: unknown }
  try {
    body = await response.json()
  } catch {
    return textResult('That did not work. Try again.', true)
  }
  if (body.needs_confirm === true && typeof body.line === 'string') return textResult(body.line)
  if (response.status >= 400) {
    const message = typeof body.error === 'string' && body.error.trim() ? body.error : 'That did not work. Try again.'
    return textResult(message, true)
  }
  if (!body.automation) return textResult('That did not work. Try again.', true)
  return textResult(summaryLine(automationSummary(body.automation), note))
}

type AdRunQuote =
  | { kind: 'post' }
  | { kind: 'ad'; line: string }
  | { kind: 'ad-unpriced' }

async function adRunConfirmLine(
  service: SupabaseClient,
  workspaceId: string,
  automationId: string,
): Promise<AdRunQuote> {
  const { data, error } = await service
    .from('automations')
    .select('output_type, ad_template, ad_style, ad_duration_sec, selection_criteria, client_workspace_id')
    .eq('id', automationId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const row = data as Record<string, unknown> | null
  if (!row || row.client_workspace_id !== workspaceId) return { kind: 'post' }
  const output = readAutomationOutput(row)
  if (output.type === 'post') return { kind: 'post' }
  const quote = output.type === 'story'
    ? quoteStoryAutomation(output)
    : quoteAdAutomation(output)
  return quote.ok ? { kind: 'ad', line: quote.line } : { kind: 'ad-unpriced' }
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
    const id = z.uuid().safeParse(args.automation_id)
    if (id.success) {
      try {
        const service = deps.serviceClient ?? await createServiceClient()
        const quote = await adRunConfirmLine(service, workspace.data, id.data)
        if (quote.kind === 'ad') return textResult(quote.line)
        if (quote.kind === 'ad-unpriced') return textResult(AD_RUN_PRICE_UNKNOWN, true)
      } catch (error) {
        console.error('[api/mcp] ad run price failed', error instanceof Error ? error.message : 'unknown')
      }
    }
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
            variety: args.variety === true,
            outputType: args.output_type === 'ad' ? 'ad' : args.output_type === 'story' ? 'story' : args.output_type === 'post' ? 'post' : null,
            productUrl: typeof args.product_url === 'string' ? args.product_url : null,
            template: typeof args.template === 'string' ? args.template : null,
            style: typeof args.style === 'string' ? args.style : null,
            durationSec: typeof args.duration_sec === 'number' ? args.duration_sec : null,
            adMode: args.ad_mode === 'reel' ? 'reel' : args.ad_mode === 'ad' ? 'ad' : null,
            confirmSpend: args.confirm_spend === true,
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
        if (passed(args, 'variety')) body.variety = args.variety
        if (passed(args, 'output_type')) body.output_type = args.output_type
        if (passed(args, 'product_url')) body.product_url = args.product_url
        if (passed(args, 'template')) body.template = args.template
        if (passed(args, 'style')) body.style = args.style
        if (passed(args, 'duration_sec')) body.duration_sec = args.duration_sec
        if (passed(args, 'ad_mode')) body.ad_mode = args.ad_mode
        if (passed(args, 'confirm_spend')) body.confirm_spend = args.confirm_spend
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
          confirmSpend: args.confirm_spend === true,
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
        return textResult(JSON.stringify({
          deleted: true,
          id: id.data,
          automation_url: automationPageUrl(workspaceIdValue, id.data),
        }))
      }
      case 'run_automation': {
        const id = z.uuid().safeParse(args.automation_id)
        if (!id.success) return textResult('Name the automation.')
        const quote = await adRunConfirmLine(service, workspaceIdValue, id.data)
        if (quote.kind === 'ad-unpriced') return textResult(AD_RUN_PRICE_UNKNOWN, true)
        const prepared = await prepareAutomationRun({
          userId,
          automationId: id.data,
          workspaceId: workspaceIdValue,
          runOnA47: args.run_on_a47 === true,
          confirmSpend: args.confirm_spend === true,
          startedVia: 'mcp',
        })
        if (!prepared.ok) return textResult(await errorText(prepared.response), true)
        const started = await prepared.execute()
        if (started.waiting) return textResult(started.waiting)
        if (!started.taskId && !started.generationId) {
          return textResult(started.error ?? 'That did not work. Try again.', true)
        }
        return textResult(JSON.stringify({
          started: true,
          ...(started.taskId ? { task_id: started.taskId } : {}),
          ...(started.generationId ? { generation_id: started.generationId, result_url: adResultUrl(started.generationId) } : {}),
          automation_url: automationPageUrl(workspaceIdValue, id.data),
        }))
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

const SHARED = ' Staff only. Leave workspace_id out when this account has one workspace, or a personal one. It does not publish.'

/** Fills a missing workspace id, then runs the tool. An explicit id is unchanged. */
export async function dispatchAutomationTool(
  name: AutomationToolName,
  args: Record<string, unknown>,
  actor: ToolActor | null,
  deps: ToolDeps = {},
): Promise<ToolResult> {
  if (!actor) return runAutomationTool(name, args, null, deps)
  const chosen = await workspaceForToolCall({
    raw: args.workspace_id,
    userId: actor.publisherId,
    client: deps.serviceClient,
    origin: deps.origin,
    pickWorkspace: deps.pickWorkspace,
  })
  if (!chosen.ok) return textResult(chosen.message, chosen.isError)
  const nextDeps = chosen.client ? { ...deps, serviceClient: chosen.client } : deps
  const result = await runAutomationTool(
    name,
    { ...args, workspace_id: chosen.workspaceId },
    actor,
    nextDeps,
  )
  return noteResult(result, chosen.line)
}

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
  ) => dispatchAutomationTool(
    name,
    recordOf(args),
    auth.actorFromAuth(ctx.http?.authInfo),
    { externalSpendRefused: auth.externalSpendRefused },
  )

  server.registerTool(
    'list_automations',
    {
      title: 'List automations',
      description: `Lists this workspace's automations. Each one includes id, name, status, what it makes, schedule, last run, run count and automation_url.${SHARED}`,
      inputSchema: z.object({ workspace_id: workspaceId }),
      annotations: { readOnlyHint: true },
    },
    run('list_automations'),
  )
  server.registerTool(
    'get_automation',
    {
      title: 'Get automation',
      description: `Reads one automation. Returns id, name, status, what it makes, schedule, last run, run count and automation_url.${SHARED}`,
      inputSchema: z.object({ workspace_id: workspaceId, automation_id: automationId }),
      annotations: { readOnlyHint: true },
    },
    run('get_automation'),
  )
  server.registerTool(
    'create_automation',
    {
      title: 'Create automation',
      description: 'Creates one automation. output_type is post (one unpublished feed draft), ad (one video saved to the library), or story (character-driven story video). '
        + 'A post needs an instruction, 10,000 characters max. An ad uses a product link when you pass one. '
        + 'If you leave it out, the brand website is used. If the brand has neither, nothing is created and nothing is charged. '
        + 'A story video uses the brand\'s saved characters, voices and brand photos to create a character-driven story. No product page needed. '
        + 'Each run finds a fresh concept from the instruction and creates the video (variety is on by default for story videos). '
        + 'Template, style and length are optional '
        + '(Seedance 2.5, 9:16, 15 seconds, and the category picks the template and style when you leave them out). '
        + 'Each ad or story run follows the instruction when one is saved: who is on camera, the setting, music, shot order and what never to show. '
        + 'A Reel shows the on-screen lines the instruction gives in quotes, word for word (up to three and a send line), writes the ones it leaves out from the instruction and the brand voice, and shows none when it says "No on-screen text". '
        + 'An ad or story returns its per-run price and saves nothing until confirm_spend is true. '
        + 'Name defaults to "Untitled automation". Schedule defaults to daily at 09:00. '
        + 'Weekly defaults to weekdays. Evergreen beat defaults to off (dated sources from the past week only; the piece is news). '
        + 'Variety defaults to off for posts and ads, on for story videos. '
        + 'Timezone uses the one you pass, then the workspace timezone, then UTC. '
        + `Status defaults to active. Pass paused to leave it off. The reply includes automation_url.${SHARED}`,
      inputSchema: z.object({
        workspace_id: workspaceId,
        instruction: z.string().max(10000).optional().describe('What each run should make. Required for a post. An ad or story run follows it too. For story videos, sets the series theme; each run finds a fresh concept.'),
        name: z.string().optional(),
        schedule_type: scheduleType.optional(),
        schedule_time: z.string().optional().describe('HH:MM or HH:MM:SS. Daily and weekly default to 09:00.'),
        schedule_days: scheduleDays.optional().describe('0 is Sunday. Weekly defaults to Monday through Friday.'),
        timezone: z.string().optional(),
        evergreen_beat: z.boolean().optional().describe('Post automations only. On: each run may use dated sources from the past year, and the piece is written as background or an explainer, never as today\'s news. Off (default): only this week\'s news.'),
        variety: z.boolean().optional().describe(VARIETY_FIELD + ' On by default for story videos.'),
        status: z.enum(['active', 'paused']).optional(),
        output_type: z.enum(['post', 'ad', 'story']).optional().describe('post, ad, or story. Defaults to post. Story videos are character-driven stories using brand assets, no product page needed.'),
        product_url: z.string().optional().describe('Product page for an ad. Leave empty to use the brand website. Not used for story videos.'),
        template: z.string().optional().describe('Optional template for ads and story videos. Leave empty for the category default.'),
        style: z.string().optional().describe('Optional style for ads and story videos. Leave empty for the category default.'),
        duration_sec: z.number().int().min(6).max(30).optional().describe('Video length in seconds for ads and story videos. Defaults to 15.'),
        ad_mode: adMode.optional().describe(AD_MODE_FIELD),
        confirm_spend: z.boolean().optional().describe('Required before an ad or story is saved.'),
      }),
      annotations: { readOnlyHint: false },
    },
    run('create_automation'),
  )
  server.registerTool(
    'update_automation',
    {
      title: 'Update automation',
      description: 'Edits one automation. Pass only the fields to change. '
        + 'Changing an ad or story template, style, length, ad_mode, or switching output types, returns the per-run price and saves nothing until confirm_spend is true. '
        + `The reply includes automation_url.${SHARED}`,
      inputSchema: z.object({
        workspace_id: workspaceId,
        automation_id: automationId,
        name: z.string().optional(),
        instruction: z.string().optional(),
        schedule_type: scheduleType.optional(),
        schedule_time: z.string().nullable().optional(),
        schedule_days: scheduleDays.nullable().optional(),
        timezone: z.string().optional(),
        evergreen_beat: z.boolean().optional().describe('Post automations only. On: each run may use dated sources from the past year, and the piece is written as background or an explainer, never as today\'s news. Off: only this week\'s news.'),
        variety: z.boolean().optional().describe(VARIETY_FIELD + ' On by default for story videos.'),
        output_type: z.enum(['post', 'ad', 'story']).optional().describe('post, ad, or story. Story videos are character-driven stories using brand assets.'),
        product_url: z.string().optional(),
        template: z.string().nullable().optional(),
        style: z.string().nullable().optional(),
        duration_sec: z.number().int().min(6).max(30).nullable().optional(),
        ad_mode: adMode.optional().describe(AD_MODE_FIELD),
        confirm_spend: z.boolean().optional(),
      }),
      annotations: { readOnlyHint: false },
    },
    run('update_automation'),
  )
  server.registerTool(
    'set_automation_status',
    {
      title: 'Set automation status',
      description: 'Sets one automation to active or paused. Turning a post on needs an instruction. '
        + 'Turning an ad on returns the per-run price and stays paused until confirm_spend is true. '
        + `The reply includes automation_url.${SHARED}`,
      inputSchema: z.object({
        workspace_id: workspaceId,
        automation_id: automationId,
        status: z.enum(['active', 'paused']),
        confirm_spend: z.boolean().optional(),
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
      description: 'Runs one automation now. A post returns the task id. An ad returns the generation id and result_url. '
        + 'Without confirm_spend: true a post says about the 20-slide piece price, plus any video tools the run uses. An ad says its per-run price, or that the price could not be worked out. Nothing starts. '
        + 'A second run within 2 minutes is refused. A run in the hour before a daily or weekly slot counts as that slot, so the slot does not run again; an earlier run is an extra run. An ad that finds the workspace out of usage fails, pauses, and rings the bell. It does not keep retrying. '
        + `Nothing is posted. A post stays a draft awaiting approval. Staff publish it with post_it. The reply includes automation_url.${SHARED}`,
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
      description: 'The latest run of one automation: last run, task status, error code, draft id, automation_url and result_url. '
        + 'result_url is the feed draft for a post, or the library Check link for an ad. '
        + 'missed_run is a scheduled slot that did not start; schedule_note says why a scheduled run waited or started late. '
        + 'task.started_by says how a post run was started: Scheduled, Run now by a person, or MCP run_automation by a person. '
        + `Free.${SHARED}`,
      inputSchema: z.object({ workspace_id: workspaceId, automation_id: automationId }),
      annotations: { readOnlyHint: true },
    },
    run('get_automation_result'),
  )
}
