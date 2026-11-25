/**
 * ENG-2365 (with ENG-2323) — a review-only guest acting on their OWN account.
 *
 * A guest is an external Mission Control user (`getMcCapabilities().kind === 'external'`). ENG-925 refuses
 * them every side effect, on their own account too. With `GUEST_OWN_ACCOUNT_ENABLED=true` (Andre, 25 Nov)
 * they may buy and create like any customer, on their own account only. The one switch turns on both.
 *
 * The switch changes nothing by itself: a route opens only when it passes the scope `'own_account'` to its
 * ENG-925 gate (`forbidExternalUser`, `forbidIfExternal`, `forbidIfLimited`). Every other caller keeps
 * refusing a guest, so a new route stays blocked until someone opens it and lists it in
 * `__tests__/security/guest-own-account-inventory.test.ts`.
 *
 * The checks below are the second half: they refuse a switched-on guest an object that is not theirs.
 *
 * PURE: no `next/server` import (the MCP and image-edit code import it).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { isOwnAiImageReferenceUrl } from '@/lib/ai/upload-url-guard'
import { getMcCapabilities } from './mc-capabilities'

/** The scope a gate takes to let a switched-on guest through. Only for a route that acts on the caller's own account. */
export type GuestScope = 'own_account'

/** Off unless the variable is exactly `true`. Read per call. */
export function guestOwnAccountEnabled(): boolean {
  return process.env.GUEST_OWN_ACCOUNT_ENABLED === 'true'
}

/**
 * `clear`: no extra limit (not a guest, or the switch is off and the caller's ENG-925 gate already refuses
 * every guest). `unknown`: it could not be checked, so the caller must refuse and say "try again".
 */
export type GuestCheck = 'clear' | 'refused' | 'unknown'

/** What a caller is told when access could not be checked (a database blip). Retryable: answer it with a 503. */
export const ACCESS_CHECK_UNAVAILABLE_MESSAGE = 'We could not check your access just now. Please try again in a moment.'

type GuestLookup =
  | { kind: 'not_guest' }
  | { kind: 'unknown' }
  | { kind: 'guest'; reviewedWorkspaceIds: readonly string[] }

async function lookUpGuest(client: SupabaseClient, userId: string): Promise<GuestLookup> {
  if (!guestOwnAccountEnabled()) return { kind: 'not_guest' }
  const capabilities = await getMcCapabilities(client, userId)
  if (capabilities.kind === 'unknown') return { kind: 'unknown' }
  if (capabilities.kind !== 'external') return { kind: 'not_guest' }
  return { kind: 'guest', reviewedWorkspaceIds: capabilities.workspaceIds }
}

/**
 * A guest's own workspace: they created it, they pay for it, and they do not review it.
 *
 * "Pays" is stricter than `created_by`: a workspace with another payer picked, or with none at all (A47
 * pays), is not their own account (`decideWorkspaceBilling`). Only a brand made in chat or their personal
 * workspace is always paid by its creator.
 */
function isOwnWorkspace(
  row: {
    id: string
    created_by?: string | null
    workspace_kind?: string | null
    archived_at?: string | null
    is_personal?: boolean | null
    origin?: string | null
    billing_publisher_id?: string | null
  } | null,
  userId: string,
  reviewedWorkspaceIds: readonly string[],
): boolean {
  if (!row || row.created_by !== userId) return false
  if (row.archived_at || (row.workspace_kind ?? 'standard') !== 'standard') return false
  // The row's own id, never the caller's text: Postgres reads `ABCD…` and `abcd…` as the same id.
  if (reviewedWorkspaceIds.some((reviewed) => reviewed.toLowerCase() === row.id.toLowerCase())) return false
  if (row.billing_publisher_id && row.billing_publisher_id !== userId) return false
  return row.is_personal === true || row.origin === 'chat'
}

async function checkWorkspaceFor(
  client: SupabaseClient,
  guest: Extract<GuestLookup, { kind: 'guest' }>,
  userId: string,
  workspaceId: string,
): Promise<GuestCheck> {
  const { data, error } = await client
    .from('client_workspaces')
    .select('id, created_by, workspace_kind, archived_at, is_personal, origin, billing_publisher_id')
    .eq('id', workspaceId)
    .maybeSingle()
  if (error) {
    console.error('[guest-own-account] workspace lookup failed', { workspaceId, error: error.message })
    return 'unknown'
  }
  return isOwnWorkspace(data, userId, guest.reviewedWorkspaceIds) ? 'clear' : 'refused'
}

/** May this person act in `workspaceId`, as far as the guest rule goes? Every guest is refused a workspace they only review. */
export async function checkGuestWorkspace(
  client: SupabaseClient,
  userId: string,
  workspaceId: string,
): Promise<GuestCheck> {
  const guest = await lookUpGuest(client, userId)
  if (guest.kind === 'not_guest') return 'clear'
  if (guest.kind === 'unknown') return 'unknown'
  return checkWorkspaceFor(client, guest, userId, workspaceId)
}

export type GuestOwnedTable = 'ai_image_generations' | 'ai_video_generations' | 'cloned_voices'

/**
 * A picture, video or voice of the guest's own that is filed under a brand they only review (they made it as that
 * brand's owner or staff, before) belongs to that brand now. A missing row is `clear`: the route's own
 * ownership lookup answers that with its 404.
 *
 * What this does and does not hold: it reads `client_workspace_id` from the guest's own row, which they can
 * clear, or delete the row, straight through Supabase. So it keeps an honest guest's tools off a brand's files;
 * it does not stop one who untags their own row first. ENG-2374 moves the tag to columns only the server writes.
 */
export async function checkGuestGeneration(
  client: SupabaseClient,
  userId: string,
  table: GuestOwnedTable,
  ids: string | readonly string[],
): Promise<GuestCheck> {
  const wanted = typeof ids === 'string' ? [ids] : [...new Set(ids)]
  if (wanted.length === 0) return 'clear'
  const guest = await lookUpGuest(client, userId)
  if (guest.kind === 'not_guest') return 'clear'
  if (guest.kind === 'unknown') return 'unknown'
  const { data, error } = await client
    .from(table)
    .select('client_workspace_id')
    .in('id', wanted)
    .eq('publisher_id', userId)
  if (error) {
    console.error('[guest-own-account] generation lookup failed', { table, error: error.message })
    return 'unknown'
  }
  const rows = (data ?? []) as Array<{ client_workspace_id?: string | null }>
  const workspaceIds = new Set(rows.flatMap((row) => row.client_workspace_id ?? []))
  for (const workspaceId of workspaceIds) {
    const check = await checkWorkspaceFor(client, guest, userId, workspaceId)
    if (check !== 'clear') return check
  }
  return 'clear'
}

/**
 * A cloned voice: a guest may use or manage only one they recorded, and not one filed under a brand they
 * only review. (For everyone else the route's own owner-or-workspace rule decides.)
 */
export async function checkGuestVoice(
  client: SupabaseClient,
  userId: string,
  voice: { publisher_id?: string | null; client_workspace_id?: string | null },
): Promise<GuestCheck> {
  const guest = await lookUpGuest(client, userId)
  if (guest.kind === 'not_guest') return 'clear'
  if (guest.kind === 'unknown') return 'unknown'
  if (voice.publisher_id !== userId) return 'refused'
  return voice.client_workspace_id
    ? checkWorkspaceFor(client, guest, userId, voice.client_workspace_id)
    : 'clear'
}

/**
 * The picture a paid edit or layer split is made from. `ai_image_generations.image_url` is writable by the
 * row's owner through Supabase, and the server signs whatever it names (`studioUrlForVendorFetch`), so for a
 * guest it must be a file in their own folder: never a private picture of a brand they review.
 */
export async function checkGuestPictureSource(
  client: SupabaseClient,
  userId: string,
  imageUrl: string,
): Promise<GuestCheck> {
  const guest = await lookUpGuest(client, userId)
  if (guest.kind === 'not_guest') return 'clear'
  if (guest.kind === 'unknown') return 'unknown'
  return isOwnAiImageReferenceUrl(imageUrl, userId) ? 'clear' : 'refused'
}
