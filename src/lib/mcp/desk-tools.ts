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
import { videoStillsEnabled } from '@/lib/agent/video-stills-flag'
import { readMcpWatch, startMcpWatch, type McpKeptTool, type McpWatchOutcome } from '@/lib/mcp/watch-jobs'
import { createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { mcpWorkspaceLockedRefusal } from '@/lib/clients/onboarding-copy'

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
  if (actor.reason === 'infra_error') return { ok: false, message: 'Workspace access check failed. Try again.' }
  // ENG-2450: only an actor who may use the workspace reaches `not_onboarded`; missing and not-yours stay alike.
  if (actor.reason === 'not_onboarded') return { ok: false, message: mcpWorkspaceLockedRefusal(actor.workspace.name) }
  return { ok: false, message: NO_WORKSPACE_ACCESS }
}

export const WATCH_RUNNING_TEXT = (id: string) =>
  'Still watching. This video takes longer than the app waits, so the watch carries on and is charged once. '
  + `Call get_watch_result with this watch_id in about a minute.\nwatch_id: ${id}`
export const WATCH_LOST_TEXT = (id: string) =>
  'This watch stopped before it saved an answer. It may have been charged: A47 has been told and will check it. '
  + `You can start the watch again.\nwatch_id: ${id}`
export const WATCH_GONE_TEXT =
  'No watch with that id. Answers are kept for 24 hours, so an older watch is gone. Start the watch again.'

export const STILLS_RUNNING_TEXT = (id: string) =>
  'Still taking the stills. This takes up to about four minutes, so it carries on and is charged once. '
  + `Call get_stills_result with this stills_id in about a minute.\nstills_id: ${id}`
export const STILLS_LOST_TEXT = (id: string) =>
  'Taking the stills stopped before it saved them. It may have been charged: A47 has been told and will check it. '
  + `You can ask again.\nstills_id: ${id}`
export const STILLS_GONE_TEXT =
  'No stills with that id. They are kept for 24 hours, so older ones are gone. Ask for the stills again.'
export const STILLS_OFF_TEXT = 'find_video_stills is switched off.'
/** One hour, as the chat gallery's links. */
export const STILLS_LINK_SECONDS = 3600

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
  return run(name, toolArgs, workspaceId, publisherId, service, null, { ...context, surface: 'mcp' })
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

type StillsData = {
  stills?: unknown
  requested?: unknown
  refunded?: unknown
  part?: unknown
  paths?: Array<{ path?: unknown; at?: unknown }>
}

/**
 * ENG-2358 — a stills answer on MCP: fresh one-hour links to the stored stills, never the storage
 * paths. Only paths under the row's own workspace prefix are signed.
 */
async function stillsAnswer(
  outcome: Extract<McpWatchOutcome, { kind: 'answer' }>,
  service: SupabaseClient,
): Promise<DeskResult> {
  const { CHAT_STILLS_BUCKET, isChatStillPath } = await import('@/lib/content/chat-video-stills')
  const data = (outcome.data ?? {}) as StillsData
  const stills = (data.paths ?? []).filter(
    (still): still is { path: string; at: number } => isChatStillPath(still.path, outcome.workspaceId) && typeof still.at === 'number',
  )
  const { data: signed } = stills.length > 0
    ? await service.storage.from(CHAT_STILLS_BUCKET).createSignedUrls(stills.map((still) => still.path), STILLS_LINK_SECONDS)
    : { data: [] as Array<{ path: string | null; signedUrl: string }> }
  const urlByPath = new Map((signed ?? []).flatMap((item) => (item.signedUrl && item.path ? [[item.path, item.signedUrl] as const] : [])))
  const links = stills.flatMap((still) => {
    const url = urlByPath.get(still.path)
    return url ? [{ atSeconds: Math.max(0, Math.floor(still.at)), url }] : []
  })
  if (links.length === 0) return textResult('The stills were taken but could not be opened just now. Call get_stills_result again in a moment.')
  return dataResult({
    stills_id: outcome.id,
    stills: links.length,
    requested: data.requested,
    refunded: data.refunded === true,
    ...(data.part ? { part: data.part } : {}),
    links,
    note: 'Each link opens one still (a JPEG) from that second of the video and lasts one hour. '
      + 'Show each as a clickable link with its time. get_stills_result with this stills_id gives fresh links for 24 hours.',
  })
}

/** ENG-2358 — what an MCP stills call says, for each state of its saved row. */
async function stillsOutcomeResult(outcome: McpWatchOutcome, service: SupabaseClient): Promise<DeskResult> {
  switch (outcome.kind) {
    case 'answer':
      return stillsAnswer(outcome, service)
    case 'failed':
      return textResult(outcome.message)
    case 'running':
      return textResult(STILLS_RUNNING_TEXT(outcome.id))
    case 'lost':
      return textResult(STILLS_LOST_TEXT(outcome.id))
    case 'gone':
      return textResult(STILLS_GONE_TEXT)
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
    /** ENG-2358 test seam for `FIND_VIDEO_STILLS_ENABLED`. */
    stillsEnabled?: () => boolean
  },
): Promise<DeskResult> {
  if (!actor) return textResult(LINK_SERVER_ERROR, true)
  const tool = MCP_DESK_TOOLS.find((item) => item.name === name)
  if (!tool) return textResult(LINK_SERVER_ERROR, true)
  if (name === 'find_video_stills' && !(deps.stillsEnabled ?? videoStillsEnabled)()) return textResult(STILLS_OFF_TEXT)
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
    if (name === 'find_video_stills') {
      // ENG-2358 — up to four minutes, so it is kept like a watch; the row id is the charge's dedupe key.
      const outcome = await startMcpWatch({
        service,
        workspaceId,
        publisherId: actor.publisherId,
        args: toolArgs,
        tool: 'find_video_stills',
        canUse: () => (deps.canUseWorkspace ?? canUseWorkspace)(workspaceId, actor.publisherId, service),
        run: (stillsId) => executeDeskTool(
          name, toolArgs, workspaceId, actor.publisherId, service, deps.execute, { stillsIdempotencyKey: stillsId },
        ),
        schedule: deps.schedule ?? ((work) => after(work)),
        waitMs: deps.watchWaitMs,
      })
      return noteResult(await stillsOutcomeResult(outcome, service), chosen.line)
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
export const GET_STILLS_RESULT_TOOL = 'get_stills_result'

const WATCH_VIDEO_MCP_LINE =
  ' On MCP, a long watch answers "Still watching" with a watch_id: call get_watch_result with it, and do not start the same watch again.'
  + ' The answer is kept for 24 hours, then deleted.'

const FIND_VIDEO_STILLS_MCP_LINE =
  ' On MCP there is no chat: the link you pass is the person\'s own request, and a video path is one attached in this workspace\'s Mission Control chat.'
  + ' The stills come back as one-hour links, each with its second in the video: show every link. You do not see the pictures unless you open the links.'
  + ' A run that takes longer than the app waits answers "Still taking the stills" with a stills_id: call get_stills_result with it, and do not ask for the same stills again.'

const GET_STILLS_RESULT_DESCRIPTION =
  'The stills of a find_video_stills that said "Still taking the stills", by its stills_id. Free. '
  + 'It returns fresh one-hour links when the stills are ready, "Still taking the stills" while it runs, or why it failed. '
  + 'Stills are kept for 24 hours. Never ask find_video_stills again for the same stills: call this instead.'

const GET_WATCH_RESULT_DESCRIPTION =
  'The answer of a watch_video that said "Still watching", by its watch_id. Free. '
  + 'It returns the transcript and breakdown when the watch is done, "Still watching" while it runs, or why it failed. '
  + 'Answers are kept for 24 hours. Never start the same watch_video again to get the answer: call this instead.'

const KEPT_RESULT = {
  watch_video: { toolName: GET_WATCH_RESULT_TOOL, idField: 'watch_id', ask: 'Pass the watch_id from the "Still watching" reply.' },
  find_video_stills: { toolName: GET_STILLS_RESULT_TOOL, idField: 'stills_id', ask: 'Pass the stills_id from the "Still taking the stills" reply.' },
} as const satisfies Record<McpKeptTool, { toolName: string; idField: string; ask: string }>

/**
 * ENG-2034 — `get_watch_result`, and ENG-2358 `get_stills_result`: the kept answer of one MCP run,
 * for a person who may use its workspace.
 */
export async function runWatchResult(
  args: Record<string, unknown>,
  actor: DeskActor | null,
  deps: {
    serviceClient?: SupabaseClient
    toolActor?: McpToolActor
    canUseWorkspace?: CanUseWorkspace
  } = {},
  tool: McpKeptTool = 'watch_video',
): Promise<DeskResult> {
  const kept = KEPT_RESULT[tool]
  if (!actor) return textResult(LINK_SERVER_ERROR, true)
  try {
    const toolActor = deps.toolActor ?? await mcpToolActorForPublisher(actor.publisherId, deps.serviceClient)
    assertToolAllowed(kept.toolName, toolActor)
  } catch (error) {
    if (error instanceof McpToolAccessError) return textResult(error.message, true)
    throw error
  }
  const keptId = z.uuid().safeParse(args[kept.idField])
  if (!keptId.success) return textResult(kept.ask)
  try {
    const service = deps.serviceClient ?? await createServiceClient()
    const check = deps.canUseWorkspace ?? canUseWorkspace
    const outcome = await readMcpWatch({
      service,
      watchId: keptId.data,
      tool,
      canUse: async (workspaceId) => (await check(workspaceId, actor.publisherId, service)).ok,
    })
    return tool === 'find_video_stills' ? await stillsOutcomeResult(outcome, service) : watchOutcomeResult(outcome)
  } catch {
    console.error('[api/mcp] kept result read failed', kept.toolName)
    return textResult(LINK_SERVER_ERROR, true)
  }
}

export function registerDeskTools(
  server: Pick<McpServer, 'registerTool'>,
  auth: {
    actorFromAuth: (authInfo: AuthInfo | undefined) => DeskActor | null
    externalSpendRefused: (publisherId: string) => Promise<boolean>
    /** ENG-2358 test seam for `FIND_VIDEO_STILLS_ENABLED`. */
    stillsEnabled?: () => boolean
  },
): void {
  const stillsOn = (auth.stillsEnabled ?? videoStillsEnabled)()
  for (const tool of MCP_DESK_TOOLS) {
    // ENG-2358 — off unless FIND_VIDEO_STILLS_ENABLED, as in Mission Control.
    if (tool.name === 'find_video_stills' && !stillsOn) continue
    const registration = getAgentToolRegistration(tool.name)
    if (!registration) throw new Error(`ENG-1867: missing ${tool.name}`)
    const mcpLine = tool.name === 'watch_video' ? WATCH_VIDEO_MCP_LINE : tool.name === 'find_video_stills' ? FIND_VIDEO_STILLS_MCP_LINE : ''
    server.registerTool(
      tool.name,
      {
        title: registration.label,
        description: `${registration.description}${mcpLine} workspace_id is optional when this account has one workspace, or a personal one. This calls the Mission Control tool. It does not publish.`,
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
  if (!stillsOn) return
  server.registerTool(
    GET_STILLS_RESULT_TOOL,
    {
      title: 'Get stills result',
      description: GET_STILLS_RESULT_DESCRIPTION,
      inputSchema: z.object({
        stills_id: z.uuid().describe('The stills_id from the "Still taking the stills" reply.'),
      }),
      annotations: { readOnlyHint: true },
    },
    async (args, ctx) => runWatchResult(recordOf(args), auth.actorFromAuth(ctx.http?.authInfo), {}, 'find_video_stills'),
  )
}
