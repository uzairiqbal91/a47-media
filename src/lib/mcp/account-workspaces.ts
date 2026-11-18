import type { AuthInfo, McpServer } from '@modelcontextprotocol/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { resolveAutomationTimezone } from '@/lib/automation/manage'
import { automationLinkOrigin } from '@/lib/automation/output-type'
import { LINK_SERVER_ERROR, MCP_REPLY_GUIDE } from '@/lib/mcp/b2c-media-links'
import { createServiceClient } from '@/lib/supabase/server'
import { allowlistEmail } from '@/lib/workspace/allowlist-email'
import { lookupAllowlistedWorkspaceIds } from '@/lib/workspace/allowlist-lookup'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'

export const NAME_THE_WORKSPACE = 'Name the brand workspace.'

export const WORKSPACE_ID_FIELD =
  'The brand workspace. Leave it out when this account has one workspace, or one personal workspace. A passed id must be one this person owns, or any workspace for A47 staff.'

const RETRY_WORKSPACES = 'Could not read workspaces. Try again.'
export const NO_WORKSPACE_YET = 'This account is not on a workspace yet.'
export const STAFF_NO_WORKSPACE = 'This account is not on a workspace yet. Pass workspace_id for the brand, or add one with add_brand.'
const ASK_WHICH = 'This account is on more than one workspace. Which one?'

type ToolText = {
  isError?: true
  content: Array<{ type: 'text'; text: string }>
}

export type ListedWorkspace = {
  id: string
  name: string
  timezone: string
  onboarded: 'yes' | 'no'
  url: string
}

type MemberWorkspace = ListedWorkspace & { isPersonal: boolean }

type MembershipRow = {
  id: string
  name: string
  onboarding_status: string
  is_personal: boolean
}

export type OmittedWorkspace =
  | { ok: true; workspaceId: string; line: string }
  | { ok: false; message: string; isError: boolean }

export type WorkspaceForTool =
  | { ok: true; workspaceId: string; line: string | null; client: SupabaseClient | undefined }
  | { ok: false; message: string; isError: boolean }

export type PickAccountWorkspace = (
  client: SupabaseClient,
  userId: string,
  origin: string,
) => Promise<OmittedWorkspace>

type PassedWorkspaceId =
  | { state: 'omitted' }
  | { state: 'invalid' }
  | { state: 'id'; workspaceId: string }

function text(body: string, isError = false): ToolText {
  return isError
    ? { isError: true, content: [{ type: 'text', text: body }] }
    : { content: [{ type: 'text', text: body }] }
}

export function workspaceUsedLine(name: string, id: string): string {
  return `Using ${name} (${id}).`
}

export function prefixWorkspaceLine(body: string, line: string | null): string {
  if (!line || body.startsWith(line)) return body
  return `${line}\n${body}`
}

export function noteResult<T extends { content: Array<{ type: string; text?: string }> }>(
  result: T,
  line: string | null,
): T {
  if (!line) return result
  const first = result.content[0]
  if (!first || first.type !== 'text' || typeof first.text !== 'string') return result
  return {
    ...result,
    content: [{ ...first, text: prefixWorkspaceLine(first.text, line) }, ...result.content.slice(1)],
  }
}

export function readPassedWorkspaceId(raw: unknown): PassedWorkspaceId {
  if (raw === undefined || raw === null) return { state: 'omitted' }
  if (typeof raw !== 'string' || !z.uuid().safeParse(raw).success) return { state: 'invalid' }
  return { state: 'id', workspaceId: raw }
}

function workspaceUrl(origin: string, id: string): string {
  return `${origin.replace(/\/$/, '')}/w/${id}`
}

function asRows(data: unknown): MembershipRow[] {
  if (!Array.isArray(data)) return []
  const rows: MembershipRow[] = []
  for (const item of data) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    if (typeof row.id !== 'string' || !z.uuid().safeParse(row.id).success) continue
    const name = typeof row.name === 'string' ? row.name.trim() : ''
    rows.push({
      id: row.id,
      name: name || 'Workspace',
      onboarding_status: typeof row.onboarding_status === 'string' ? row.onboarding_status : '',
      is_personal: row.is_personal === true,
    })
  }
  return rows
}

type QueryResult = { data: unknown; error: { message?: string } | null }

async function ownedRows(
  client: SupabaseClient,
  userId: string,
): Promise<MembershipRow[] | { error: string }> {
  const result = await client
    .from('client_workspaces')
    .select('id, name, onboarding_status, is_personal')
    .eq('created_by', userId)
    .eq('workspace_kind', 'standard')
    .is('archived_at', null) as unknown as QueryResult
  if (result.error) return { error: result.error.message ?? 'workspace list failed' }
  return asRows(result.data)
}

async function rowsById(
  client: SupabaseClient,
  ids: string[],
): Promise<MembershipRow[] | { error: string }> {
  if (ids.length === 0) return []
  const result = await client
    .from('client_workspaces')
    .select('id, name, onboarding_status, is_personal')
    .in('id', ids)
    .eq('workspace_kind', 'standard')
    .is('archived_at', null) as unknown as QueryResult
  if (result.error) return { error: result.error.message ?? 'workspace list failed' }
  return asRows(result.data)
}

/**
 * Workspaces this account belongs to.
 * Owner rows use the `created_by` arm of `resolveWorkspaceActor` (standard, not archived).
 * Allowlisted ids use `lookupAllowlistedWorkspaceIds`, then `resolveWorkspaceActor`.
 * The staff arm is not used. A staff key can still pass any workspace id to a tool.
 */
export async function listAccountWorkspaces(
  client: SupabaseClient,
  userId: string,
  origin: string,
): Promise<{ ok: true; members: MemberWorkspace[] } | { ok: false; message: string; isError: true }> {
  const owned = await ownedRows(client, userId)
  if ('error' in owned) {
    console.error('[mcp] owned workspace list failed', owned.error)
    return { ok: false, message: RETRY_WORKSPACES, isError: true }
  }

  const { data: userData, error: userErr } = await client.auth.admin.getUserById(userId)
  if (userErr || !userData?.user) {
    console.error('[mcp] workspace user lookup failed', userErr?.message ?? 'missing user')
    return { ok: false, message: RETRY_WORKSPACES, isError: true }
  }
  const email = allowlistEmail(userData.user)
  let allowlistedIds: string[] = []
  if (email) {
    const allowlist = await lookupAllowlistedWorkspaceIds(client, email)
    if (!allowlist.ok) {
      console.error('[mcp] allowlist workspace list failed', allowlist.error)
      return { ok: false, message: RETRY_WORKSPACES, isError: true }
    }
    allowlistedIds = allowlist.workspaceIds
  }

  const ownedIds = new Set(owned.map((row) => row.id))
  const extraIds = allowlistedIds.filter((id) => !ownedIds.has(id))
  const extras = await rowsById(client, extraIds)
  if ('error' in extras) {
    console.error('[mcp] allowlisted workspace list failed', extras.error)
    return { ok: false, message: RETRY_WORKSPACES, isError: true }
  }

  const admitted: MembershipRow[] = [...owned]
  for (const row of extras) {
    const actor = await resolveWorkspaceActor(row.id, userId, client)
    if (actor.ok) {
      admitted.push(row)
      continue
    }
    if (actor.reason === 'infra_error') {
      console.error('[mcp] workspace access check failed', actor.error)
      return { ok: false, message: RETRY_WORKSPACES, isError: true }
    }
  }

  const members: MemberWorkspace[] = []
  for (const row of admitted) {
    const zone = await resolveAutomationTimezone(client, row.id, undefined)
    members.push({
      id: row.id,
      name: row.name,
      timezone: zone.timezone,
      onboarded: isWorkspaceUnlocked(row.onboarding_status) ? 'yes' : 'no',
      url: workspaceUrl(origin, row.id),
      isPersonal: row.is_personal,
    })
  }
  members.sort((a, b) => {
    if (a.isPersonal !== b.isPersonal) return a.isPersonal ? -1 : 1
    return a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  })
  return { ok: true, members }
}

function askWhichWorkspace(members: MemberWorkspace[]): string {
  const lines = members.map((member) => `- ${member.name} (${member.id})`)
  return [ASK_WHICH, ...lines].join('\n')
}

function defaultMember(members: MemberWorkspace[]): MemberWorkspace | null {
  if (members.length === 1) return members[0] ?? null
  const personal = members.filter((member) => member.isPersonal)
  if (personal.length === 1) return personal[0] ?? null
  return null
}

export async function resolveOmittedWorkspace(
  client: SupabaseClient,
  userId: string,
  origin: string,
): Promise<OmittedWorkspace> {
  const listed = await listAccountWorkspaces(client, userId, origin)
  if (!listed.ok) return listed
  if (listed.members.length === 0) return { ok: false, message: NO_WORKSPACE_YET, isError: false }
  const chosen = defaultMember(listed.members)
  if (!chosen) return { ok: false, message: askWhichWorkspace(listed.members), isError: false }
  return { ok: true, workspaceId: chosen.id, line: workspaceUsedLine(chosen.name, chosen.id) }
}

export async function workspaceForToolCall(input: {
  raw: unknown
  userId: string
  client?: SupabaseClient
  origin?: string
  pickWorkspace?: PickAccountWorkspace
}): Promise<WorkspaceForTool> {
  const passed = readPassedWorkspaceId(input.raw)
  switch (passed.state) {
    case 'invalid':
      return { ok: false, message: NAME_THE_WORKSPACE, isError: false }
    case 'id':
      return { ok: true, workspaceId: passed.workspaceId, line: null, client: input.client }
    case 'omitted':
      break
    default: {
      const _exhaustive: never = passed
      return _exhaustive
    }
  }
  try {
    const client = input.client ?? await createServiceClient()
    const origin = input.origin ?? automationLinkOrigin()
    const picked = await (input.pickWorkspace ?? resolveOmittedWorkspace)(client, input.userId, origin)
    if (!picked.ok) return picked
    return { ok: true, workspaceId: picked.workspaceId, line: picked.line, client }
  } catch (error) {
    console.error('[mcp] workspace lookup failed', error instanceof Error ? error.message : 'unknown')
    return { ok: false, message: RETRY_WORKSPACES, isError: true }
  }
}

export function formatWorkspaceList(members: MemberWorkspace[]): string {
  if (members.length === 0) return NO_WORKSPACE_YET
  const rows: ListedWorkspace[] = members.map((member) => ({
    id: member.id,
    name: member.name,
    timezone: member.timezone,
    onboarded: member.onboarded,
    url: member.url,
  }))
  return JSON.stringify(rows)
}

export async function runListWorkspaces(
  userId: string | null,
  deps: { client?: SupabaseClient; origin?: string } = {},
): Promise<ToolText> {
  if (!userId) return text(LINK_SERVER_ERROR, true)
  try {
    const client = deps.client ?? await createServiceClient()
    const origin = deps.origin ?? automationLinkOrigin()
    const listed = await listAccountWorkspaces(client, userId, origin)
    if (!listed.ok) return text(listed.message, true)
    return text(formatWorkspaceList(listed.members))
  } catch (error) {
    console.error('[api/mcp] list_workspaces failed', error instanceof Error ? error.message : 'unknown')
    return text(LINK_SERVER_ERROR, true)
  }
}

const LIST_DESCRIPTION =
  'Lists the workspaces on this signed-in account. Each row has id, name, timezone, onboarded (yes or no), and url, the link to open that workspace. '
  + 'Free. It lists workspaces this account created or is allowlisted on. It does not list every workspace a staff key can open. '
  + 'Leave workspace_id out of another tool when this account has one workspace, or one personal workspace. That reply names the workspace it used. '
  + MCP_REPLY_GUIDE

export function registerListWorkspaces(
  server: Pick<McpServer, 'registerTool'>,
  auth: { publisherIdFromAuth: (authInfo: AuthInfo | undefined) => string | null },
): void {
  server.registerTool(
    'list_workspaces',
    {
      title: 'List workspaces',
      description: LIST_DESCRIPTION,
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async (_args, ctx) => runListWorkspaces(auth.publisherIdFromAuth(ctx.http?.authInfo)),
  )
}
