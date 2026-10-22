/**
 * ENG-1525 / ENG-1528 — who may use a client's knowledge shelf, as one rule both the routes
 * (`shelf-access.ts`) and the agent's server code (`decideClientIdea`) apply. A leaf with no Next.js
 * import: the agent turn workflow's bundle must not reach `next/server`.
 *
 * Owner or staff only: never the allowlist arm (a review-only guest), and never anyone whose capability
 * is `external` — an owner who is also allowlisted on ANOTHER workspace is `external` and refused, as
 * every side-effecting route refuses them (ENG-925). A capability read that fails is a refusal.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { getMcCapabilities } from '@/lib/workspace/mc-capabilities'
import type { WorkspaceActorSession } from '@/lib/workspace/resolve-workspace-actor'

export async function canUseShelf(
  client: SupabaseClient,
  userId: string,
  via: WorkspaceActorSession['via'],
): Promise<boolean> {
  if (via === 'allowlist') return false
  const capabilities = await getMcCapabilities(client, userId)
  return capabilities.kind !== 'external' && capabilities.kind !== 'unknown'
}
