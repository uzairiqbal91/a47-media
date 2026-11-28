import type { SupabaseClient } from '@supabase/supabase-js'
import { EXPECTED_AGENT_TOOLS } from '@/lib/agent/tool-registry-types'
import { mcpToolsForMessage } from '@/lib/mcp/tool-groups'
import { createServiceClient } from '@/lib/supabase/server'
import type { McCapabilityKind } from '@/lib/workspace/mc-capabilities'
import { BRAND_TOOLS, brandsOpenToCustomers } from '@/lib/workspace/brand-launch'

/**
 * Who may list and call a tool on the one a47 MCP server.
 * This is the only access map. It does not group tools by message.
 * A later list is: registered tools, then this role filter, then optional grouping.
 *
 * A name in `MCP_TOOL_ACCESS` uses that entry. A name in `MCP_B2C_TOOL_NAMES`
 * is open to B2C and staff. Every other name is staff-only, including a new
 * Mission Control tool, so `desk-tools.ts` can call `assertToolAllowed`
 * without a second map.
 */
export type McpToolRole = 'b2c' | 'staff'

export type McpToolActor = {
  role: McpToolRole
}

export const MCP_DEFAULT_TOOL_ROLES: readonly McpToolRole[] = ['b2c', 'staff']

const STAFF_ONLY = ['staff'] as const

/**
 * Staff-only ads tools (not on the B2C allowlist).
 * `search_ad_library` is the competitor ad library reader (ENG-1880).
 * `my_brand` is not here. It is on the B2C allowlist, so B2C can read and edit.
 * `list_workspaces` is on the B2C allowlist. It lists workspaces the account belongs to.
 * Every Mission Control tool is registered here as staff-only. None of them
 * are on the B2C allowlist. `MCP_DESK_TOOLS` is spend metadata, not this map.
 * `make_ad`, `check_ad` and `usage_left` are not here. They are on `MCP_B2C_TOOL_NAMES`, open to B2C and staff.
 * `resize_ad` is here and on the B2C allowlist, open to B2C and staff.
 */
function staffToolAccess<const T extends readonly string[]>(
  names: T,
): Record<T[number], typeof STAFF_ONLY> {
  const access = {} as Record<T[number], typeof STAFF_ONLY>
  for (const name of names) access[name as T[number]] = STAFF_ONLY
  return access
}

/** Staff Mission Control automations. Not on the B2C allowlist. */
export const MCP_AUTOMATION_TOOL_NAMES = [
  'list_automations',
  'get_automation',
  'create_automation',
  'update_automation',
  'set_automation_status',
  'delete_automation',
  'run_automation',
  'get_automation_result',
] as const

/** Staff Instagram posting. Not on the B2C allowlist. */
export const MCP_POST_IT_TOOL_NAMES = [
  'list_channels',
  'list_ready_posts',
  'post_it',
  'get_post_status',
  'skip_post',
] as const

export const MCP_TOOL_ACCESS = {
  search_ad_library: STAFF_ONLY,
  // ENG-2105/2106/2110: staff only here; `rolesForMcpTool` opens them to B2C when the launch switch is on
  // (ENG-2119, `brandsOpenToCustomers`).
  add_brand: STAFF_ONLY,
  set_up_brand_voice: STAFF_ONLY,
  archive_brand: STAFF_ONLY,
  resize_ad: MCP_DEFAULT_TOOL_ROLES,
  // ENG-2034 — reads a kept `watch_video` answer, which is a staff-only tool.
  get_watch_result: STAFF_ONLY,
  // ENG-2358 — reads a kept `find_video_stills` answer, which is a staff-only tool.
  get_stills_result: STAFF_ONLY,
  // ENG-2390 — a Reel's stills step after plan_ad stills: true. Reel mode is staff only.
  review_stills: STAFF_ONLY,
  ...staffToolAccess(MCP_AUTOMATION_TOOL_NAMES),
  ...staffToolAccess(MCP_POST_IT_TOOL_NAMES),
  ...staffToolAccess(EXPECTED_AGENT_TOOLS),
} satisfies Readonly<Record<string, readonly McpToolRole[]>>

/**
 * Every tool a B2C account may list and call today.
 * A name that is not here is staff-only.
 */
export const MCP_B2C_TOOL_NAMES = [
  'start_image',
  'list_video_models',
  'estimate_video_cost',
  'start_video',
  'list_ad_templates',
  'plan_ad',
  'make_ad',
  'resize_ad',
  'check_ad',
  'my_brand',
  'usage_left',
  'list_workspaces',
  'save_chat_photo',
  'latest_chat_photo',
  'pick_reference',
  'list_voices',
  'start_speech',
  'start_sound_scene',
  'cancel_generation',
  'list_library_links',
  'show_media_gallery',
  'get_generation_link',
  'get_video_job_link',
  'get_sound_scene_link',
  'gallery_page',
  'gallery_refresh_urls',
  'generation_status',
  'prepare_chat_photo_upload',
  'finish_chat_photo_upload',
  'reference_image_page',
] as const

const B2C_TOOL_NAMES: ReadonlySet<string> = new Set(MCP_B2C_TOOL_NAMES)
const MISSION_CONTROL_TOOLS: ReadonlySet<string> = new Set(EXPECTED_AGENT_TOOLS)

export const MCP_TOOL_ROLE_REFUSAL_SUFFIX = 'is only available to A47 staff.'

export function mcpToolRoleRefusal(name: string): string {
  return `${name} ${MCP_TOOL_ROLE_REFUSAL_SUFFIX}`
}

export class McpToolAccessError extends Error {
  readonly toolName: string

  constructor(toolName: string) {
    super(mcpToolRoleRefusal(toolName))
    this.name = 'McpToolAccessError'
    this.toolName = toolName
  }
}

const BRAND_TOOL_NAMES: ReadonlySet<string> = new Set(BRAND_TOOLS)

/** Roles that may list and call `name`. One rule for the list filter and for calls. */
export function rolesForMcpTool(name: string): readonly McpToolRole[] {
  // ENG-2119: the brand tools open to customers with the launch switch, read per call.
  if (BRAND_TOOL_NAMES.has(name) && brandsOpenToCustomers()) return MCP_DEFAULT_TOOL_ROLES
  if (Object.hasOwn(MCP_TOOL_ACCESS, name)) {
    return MCP_TOOL_ACCESS[name as keyof typeof MCP_TOOL_ACCESS]
  }
  // `__proto__`, `constructor`, and `toString` are inherited. Reading them
  // used to return a function and throw TypeError. Refuse the name instead.
  if (name in MCP_TOOL_ACCESS) throw new McpToolAccessError(name)
  if (MISSION_CONTROL_TOOLS.has(name)) return STAFF_ONLY
  if (B2C_TOOL_NAMES.has(name)) return MCP_DEFAULT_TOOL_ROLES
  return STAFF_ONLY
}

export function mcpToolAllowed(toolName: string, actor: McpToolActor): boolean {
  return rolesForMcpTool(toolName).includes(actor.role)
}

/** Refuses the call when this actor's role is not allowed. Use this on every tools/call. */
export function assertToolAllowed(toolName: string, actor: McpToolActor): void {
  if (!mcpToolAllowed(toolName, actor)) throw new McpToolAccessError(toolName)
}

export function filterMcpToolsForActor<T extends { name: string }>(
  tools: readonly T[],
  actor: McpToolActor,
): T[] {
  return tools.filter((tool) => mcpToolAllowed(tool.name, actor))
}

export function mcpToolRequiresStaff(name: string): boolean {
  try {
    return !rolesForMcpTool(name).includes('b2c')
  } catch (error) {
    if (error instanceof McpToolAccessError) return true
    throw error
  }
}

/** Staff sees staff tools. Everyone else, including a failed lookup, sees the B2C set. */
export function mcpToolRoleFromKind(kind: McCapabilityKind): McpToolRole {
  switch (kind) {
    case 'staff':
      return 'staff'
    case 'external':
    case 'none':
    case 'unknown':
      return 'b2c'
    default: {
      const _exhaustive: never = kind
      return _exhaustive
    }
  }
}

/**
 * One lookup for OAuth access tokens and API keys.
 * The caller passes the publisher id from the token subject.
 * A missing row or a failed read denies staff.
 */
export async function mcpToolActorForPublisher(
  publisherId: string,
  client?: SupabaseClient,
): Promise<McpToolActor> {
  try {
    const supabase = client ?? await createServiceClient()
    const { data, error } = await supabase
      .from('publishers')
      .select('is_staff')
      .eq('id', publisherId)
      .maybeSingle()
    if (error || data?.is_staff !== true) return { role: 'b2c' }
    return { role: 'staff' }
  } catch (error) {
    console.error('[mcp/tool-access] role lookup failed', {
      publisherId,
      message: error instanceof Error ? error.message : 'unknown',
    })
    return { role: 'b2c' }
  }
}

type RpcMessage = {
  id?: unknown
  method?: unknown
  params?: { name?: unknown }
}

function rpcMessages(body: unknown): RpcMessage[] {
  if (Array.isArray(body)) return body.filter((item): item is RpcMessage => !!item && typeof item === 'object')
  if (!body || typeof body !== 'object') return []
  return [body as RpcMessage]
}

export function mcpRequestListsTools(body: unknown): boolean {
  return rpcMessages(body).some((message) => message.method === 'tools/list')
}

/** Optional sentence on tools/list. Grouping reads it after the role filter. */
export function mcpToolsListMessage(body: unknown): string | null {
  for (const message of rpcMessages(body)) {
    if (message.method !== 'tools/list') continue
    const params = message.params as { message?: unknown } | undefined
    if (typeof params?.message === 'string' && params.message.trim()) return params.message.trim()
  }
  return null
}

/** Every tools/call in the body. The route checks each one. */
export function mcpToolCalls(body: unknown): { id: unknown; name: string }[] {
  const calls: { id: unknown; name: string }[] = []
  for (const message of rpcMessages(body)) {
    if (message.method !== 'tools/call') continue
    const name = message.params?.name
    if (typeof name !== 'string' || name.length === 0) continue
    calls.push({ id: message.id, name })
  }
  return calls
}

export function mcpToolRefusalResponse(id: unknown, name: string, accept: string | null, text = mcpToolRoleRefusal(name)): Response {
  const message = {
    jsonrpc: '2.0' as const,
    id: id ?? null,
    result: {
      isError: true as const,
      content: [{ type: 'text' as const, text }],
    },
  }
  const body = JSON.stringify(message)
  if (accept?.includes('text/event-stream')) {
    return new Response(`event: message\ndata: ${body}\n\n`, {
      status: 200,
      headers: {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
      },
    })
  }
  return new Response(body, {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    },
  })
}

type ListedTool = { name?: string }

function filterToolArray(
  tools: ListedTool[],
  actor: McpToolActor,
  message?: string | null,
): { tools: ListedTool[]; removed: boolean } {
  const named = tools.filter((tool): tool is ListedTool & { name: string } => typeof tool?.name === 'string')
  const safeNamed = named.filter((tool) => {
    try {
      rolesForMcpTool(tool.name)
      return true
    } catch (error) {
      if (error instanceof McpToolAccessError) return false
      throw error
    }
  })
  const allowed = filterMcpToolsForActor(safeNamed, actor)
  const allowedNames = new Set(allowed.map((tool) => tool.name))
  const roleKept = tools.filter((tool) => typeof tool?.name !== 'string' || allowedNames.has(tool.name))
  const text = message?.trim()
  if (!text) return { tools: roleKept, removed: roleKept.length !== tools.length }
  const namedKept = roleKept.filter((tool): tool is ListedTool & { name: string } => typeof tool?.name === 'string')
  const groupedNames = mcpToolsForMessage(text, namedKept.map((tool) => tool.name))
  const byName = new Map(namedKept.map((tool) => [tool.name, tool]))
  const grouped = groupedNames.flatMap((name) => {
    const tool = byName.get(name)
    return tool ? [tool] : []
  })
  const unnamed = roleKept.filter((tool) => typeof tool?.name !== 'string')
  const next = [...unnamed, ...grouped]
  const removed = next.length !== tools.length || next.some((tool, index) => tool !== tools[index])
  return { tools: next, removed }
}

/**
 * Role filter first (`filterMcpToolsForActor`), then an optional group.
 * The group only keeps names that survived the role filter.
 */
export function filterMcpToolsListBody(
  raw: string,
  actor: McpToolActor,
  message?: string | null,
): string {
  let removed = false
  const lines = raw.split('\n')
  const nextLines = lines.map((line) => {
    const match = /^data:\s?([\s\S]*)$/.exec(line)
    if (!match?.[1] || match[1] === '[DONE]') return line
    let parsed: unknown
    try {
      parsed = JSON.parse(match[1])
    } catch {
      return line
    }
    const result = parsed && typeof parsed === 'object'
      ? (parsed as { result?: { tools?: unknown } }).result
      : undefined
    if (!result || !Array.isArray(result.tools)) return line
    const filtered = filterToolArray(result.tools as ListedTool[], actor, message)
    if (!filtered.removed) return line
    removed = true
    result.tools = filtered.tools
    const prefix = line.startsWith('data: ') ? 'data: ' : 'data:'
    return `${prefix}${JSON.stringify(parsed)}`
  })
  if (removed) return nextLines.join('\n')

  try {
    const parsed = JSON.parse(raw) as { result?: { tools?: unknown } }
    if (!parsed?.result || !Array.isArray(parsed.result.tools)) return raw
    const filtered = filterToolArray(parsed.result.tools as ListedTool[], actor, message)
    if (!filtered.removed) return raw
    parsed.result.tools = filtered.tools
    return JSON.stringify(parsed)
  } catch {
    return raw
  }
}

export function toolsListBodyHasStaffTool(raw: string): boolean {
  for (const name of Object.keys(MCP_TOOL_ACCESS)) {
    if (mcpToolRequiresStaff(name) && raw.includes(`"${name}"`)) return true
  }
  for (const name of MISSION_CONTROL_TOOLS) {
    if (raw.includes(`"${name}"`)) return true
  }
  return false
}
