/**
 * ENG-2365 — a chat tool call that names a workspace, made by a review-only guest with their own key.
 *
 * Every MCP tool takes the person from the token, and a guest's key carries the guest's limits, read again on
 * each call. The tools that take a workspace check it themselves, most through `resolveWorkspaceActor`, which
 * also admits a guest to the workspaces they review. So before any tool runs, a guest's call may only name a
 * workspace that is their own account (`checkGuestWorkspace`). `POST /api/v1/tools/{name}` runs through the
 * same route, so it is covered too. Off (the switch, or the caller is not a guest): nothing here changes.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { checkGuestWorkspace } from '@/lib/workspace/guest-own-account'

export const GUEST_WORKSPACE_REFUSAL =
  'This account can only view, approve and reject on that brand. Nothing was started, changed or charged. Leave workspaceId out to work in your own account.'
export const GUEST_WORKSPACE_RETRY = 'Your access could not be checked just now. Try again. Nothing was started, changed or charged.'

const WORKSPACE_KEY = /^(client_?)?workspace_?ids?$/i

/** Every workspace id named anywhere in a tool call's arguments. */
export function workspaceIdsIn(value: unknown, depth = 0): string[] {
  if (!value || typeof value !== 'object' || depth > 6) return []
  if (Array.isArray(value)) return value.flatMap((entry) => workspaceIdsIn(entry, depth + 1))
  return Object.entries(value).flatMap(([key, entry]) => {
    if (WORKSPACE_KEY.test(key)) {
      const named = Array.isArray(entry) ? entry : [entry]
      return named.flatMap((id) => (typeof id === 'string' && id.trim() ? [id.trim()] : []))
    }
    return workspaceIdsIn(entry, depth + 1)
  })
}

export type GuestToolCall = { id: unknown; name: string; workspaceIds: string[] }

/** The tool calls in a JSON-RPC body (one message or a batch) that name a workspace. */
export function toolCallsNamingAWorkspace(body: unknown): GuestToolCall[] {
  const messages = Array.isArray(body) ? body : [body]
  return messages.flatMap((message) => {
    const rpc = message as { id?: unknown; method?: unknown; params?: { name?: unknown; arguments?: unknown } } | null
    if (!rpc || typeof rpc !== 'object' || rpc.method !== 'tools/call' || typeof rpc.params?.name !== 'string') return []
    const workspaceIds = [...new Set(workspaceIdsIn(rpc.params.arguments))]
    return workspaceIds.length > 0 ? [{ id: rpc.id, name: rpc.params.name, workspaceIds }] : []
  })
}

/** The first call this person may not make, with the text to answer, or null. */
export async function refusedGuestCall(
  client: SupabaseClient,
  publisherId: string,
  calls: readonly GuestToolCall[],
): Promise<{ call: GuestToolCall; text: string } | null> {
  for (const call of calls) {
    for (const workspaceId of call.workspaceIds) {
      const check = await checkGuestWorkspace(client, publisherId, workspaceId)
      if (check === 'refused') return { call, text: GUEST_WORKSPACE_REFUSAL }
      if (check === 'unknown') return { call, text: GUEST_WORKSPACE_RETRY }
    }
  }
  return null
}
