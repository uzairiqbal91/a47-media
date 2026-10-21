/**
 * ENG-1524 — who may use a client's knowledge shelf: the workspace's OWNER and staff. Nobody else.
 *
 * A review-only guest (an allowlisted Mission Control user) may approve and reject on the workspace,
 * but the shelf is the client's private material and what every agent learns from, so they are
 * refused both reading and writing it — by `forbidIfExternal` (their capability), and again by the
 * arm of the workspace predicate that admitted them (`via: 'allowlist'`), so neither check alone
 * decides it. Every shelf route opens with {@link authorizeShelf}.
 */

import { NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
  type WorkspaceActorSession,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { getMcCapabilities } from '@/lib/workspace/mc-capabilities'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ShelfError } from './shelf-store'

export type ShelfAccess =
  | ({ ok: true } & WorkspaceActorSession)
  | { ok: false; response: Response }

export const SHELF_FORBIDDEN_MESSAGE = 'Only the client\'s owner and the A47 team can use the knowledge shelf.'

export async function authorizeShelf(workspaceId: string): Promise<ShelfAccess> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { ok: false, response: workspaceActorErrorResponse(actor) }

  const externalDenial = await forbidIfExternal(actor.client, user.id)
  if (externalDenial) return { ok: false, response: externalDenial }
  if (actor.via === 'allowlist') {
    return { ok: false, response: NextResponse.json({ error: 'Forbidden', message: SHELF_FORBIDDEN_MESSAGE }, { status: 403 }) }
  }
  return actor
}

/**
 * ENG-1525 — {@link authorizeShelf}'s answer for a page that already resolved the actor: the same two
 * refusals (an `external` capability, the allowlist arm), so a card never shows a shelf the routes
 * will refuse. An owner who is also allowlisted on ANOTHER workspace is `external` and refused, as
 * every side-effecting route refuses them (ENG-925). A capability read that fails is a refusal.
 */
export async function canUseShelf(
  client: SupabaseClient,
  userId: string,
  via: WorkspaceActorSession['via'],
): Promise<boolean> {
  if (via === 'allowlist') return false
  const capabilities = await getMcCapabilities(client, userId)
  return capabilities.kind !== 'external' && capabilities.kind !== 'unknown'
}

const SHELF_UNAVAILABLE = 'The shelf could not be updated just now. Try again in a moment.'

/** A {@link ShelfError}'s sentence and status; anything else (or any 5xx) is logged and kept vague. */
export function shelfErrorResponse(e: unknown): NextResponse {
  if (e instanceof ShelfError && e.status < 500) return NextResponse.json({ error: e.message }, { status: e.status })
  console.error('[knowledge-shelf]', (e as Error)?.message)
  return NextResponse.json({ error: SHELF_UNAVAILABLE }, { status: e instanceof ShelfError ? e.status : 500 })
}
