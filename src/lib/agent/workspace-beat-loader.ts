/**
 * ENG-482 — the DB half of the workspace beat. Node-only, deliberately kept apart.
 *
 * ⚠ WHY THIS IS ITS OWN FILE. `loadBrandIdentity` reaches `net/safe-fetch`, which uses `undici`,
 * `node:dns` and `node:crypto`. The pure half (`workspace-beat.ts`) is reached from
 * `tool-registrations.ts` — the WORKFLOW-SAFE registry, bundled by the Workflow DevKit for a runtime
 * with no Node.js modules. Keeping the two in one file put that whole chain into the workflow bundle
 * and failed three deployments in a row:
 *
 *   [workflow-node-module-error] You are attempting to use "undici" which depends on Node.js modules
 *
 * Only `agent-tools.ts` imports this, and the workflow reaches THAT through
 * `await import('@/lib/agent/agent-tools')` — a dynamic import, precisely so its Node dependencies
 * stay out of the static graph. Import this from anywhere the registry can reach and the build
 * breaks again, silently as far as `tsc` and vitest are concerned.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { loadBrandIdentity } from '@/lib/brand/brand-identity'

import { beatFromLensPayload, mergeTypedBeats } from './workspace-beat'

/**
 * Load this workspace's beat. Never throws: a workspace with no lens simply has no beat, and the
 * scan then behaves exactly as it did before this existed.
 */
export async function loadWorkspaceBeat(
  workspaceId: string,
  serviceClient: SupabaseClient,
): Promise<string | null> {
  try {
    const [brand, typedBeats] = await Promise.all([
      loadBrandIdentity(workspaceId, serviceClient, {
        withImageBranding: false,
        // A scan is a READ, not a generation. Without this it would raise "generation ran without the
        // approved guideline" every time somebody asked what was trending (ENG-316 KTD1).
        suppressGuidelineApprovalAlert: true,
      }),
      loadTypedBeats(workspaceId, serviceClient),
    ])
    return mergeTypedBeats(typedBeats, beatFromLensPayload(brand.lensPayload))
  } catch (error) {
    console.warn('[scan_trending] could not load workspace beat:', (error as Error).message)
    return null
  }
}

/**
 * ENG-595 — the beat the client TYPED, from `client_workspaces.primary_beats`.
 *
 * Its own read rather than a field on `loadBrandIdentity`: the brand loader assembles a large object
 * from the lens, the guideline and the brand kit, and the beat needs one text column off one row.
 * Running it beside the brand load costs nothing — they are independent — and keeps
 * `loadWorkspaceBeat` the single place that knows the beat has two sources.
 *
 * NEVER THROWS. A workspace whose chips cannot be read still has its lens beat, and losing the whole
 * beat because one column was unavailable would silently widen every scan to generic world news —
 * the exact failure ENG-482 built this module to remove. Chips are an addition to the beat, so their
 * absence degrades to the behaviour that shipped before this unit.
 */
async function loadTypedBeats(
  workspaceId: string,
  serviceClient: SupabaseClient,
): Promise<string[]> {
  const { data, error } = await serviceClient
    .from('client_workspaces')
    .select('primary_beats')
    .eq('id', workspaceId)
    .maybeSingle()

  if (error) {
    console.warn('[scan_trending] could not read primary_beats:', error.message)
    return []
  }

  const raw = (data as { primary_beats?: unknown } | null)?.primary_beats
  return Array.isArray(raw) ? raw.filter((beat): beat is string => typeof beat === 'string') : []
}
