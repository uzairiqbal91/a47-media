/**
 * ENG-2037: Reel mode (`mode: "reel"` on plan_ad and make_ad) is staff only until the Reel check
 * is in and proven on a Reel test set. A customer asking for it is refused before anything is
 * read, quoted or charged. A failed staff lookup counts as a customer, so the gate fails closed.
 */
import type { AdMode } from '@/lib/ads/ad-templates'
import { mcpToolActorForPublisher, type McpToolActor } from '@/lib/mcp/tool-access'

export const REEL_MODE_STAFF_ONLY = 'Reel mode is staff only for now. Leave mode out to make an ad.'

export type ActorLookup = (publisherId: string) => Promise<McpToolActor>

/** The refusal text when this caller may not use the mode, or null when they may. */
export async function reelModeRefusal(
  publisherId: string,
  mode: AdMode | undefined,
  lookup: ActorLookup = mcpToolActorForPublisher,
): Promise<string | null> {
  if (mode !== 'reel') return null
  const actor = await lookup(publisherId)
  return actor.role === 'staff' ? null : REEL_MODE_STAFF_ONLY
}
