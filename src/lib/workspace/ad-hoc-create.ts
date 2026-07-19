/**
 * Phase 1.5 (D2) — the ad-hoc "Create" destination for a user.
 *
 * STAFF get their PERSONAL workspace's `/w/` agentic chat (research_topic + generate_full_pipeline +
 * generate_video are already workspace-scoped there) — the workspace is provisioned lazily on first
 * touch. NON-STAFF get `null`, and every caller falls back to `/dashboard` (the step-by-step create
 * wizard was retired in #370). Non-staff cannot reach `/w/` at all (its layout user-JWT fast-path is
 * is_staff-gated), so routing them there would 404 — hence the hard split.
 *
 * Never throws: a resolution/provision failure yields null → the `/dashboard` fallback (staff simply
 * land on the dashboard until provisioning succeeds).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/server'
import { provisionPersonalWorkspace } from './provision-personal-workspace'

/** Core: caller already knows `isStaff` (e.g. the dashboard layout fetched it). */
export async function resolveAgenticCreateHref(
  userId: string,
  isStaff: boolean,
  injectedClient?: SupabaseClient,
): Promise<string | null> {
  if (!isStaff) return null
  try {
    const service = injectedClient ?? (await createServiceClient())
    const prov = await provisionPersonalWorkspace(userId, service)
    return prov.ok ? `/w/${prov.workspaceId}` : null
  } catch {
    return null
  }
}

/** Self-contained variant for callers that don't already hold `isStaff` (server pages). */
export async function resolveAgenticCreateHrefForUser(userId: string): Promise<string | null> {
  let service: SupabaseClient
  try {
    service = await createServiceClient()
  } catch {
    return null
  }
  // `.rpc()` resolves `{ data, error }` — it does NOT throw on a Postgres error (rpc-trycatch guard),
  // so check `error` explicitly instead of relying on a swallowing catch. Any error, or a non-`true`
  // result, is treated as non-staff → null → the wizard fallback (the never-throw contract holds:
  // resolveAgenticCreateHref has its own catch).
  const { data: isStaff, error } = await service.rpc('is_staff', { uid: userId })
  if (error) return null
  return resolveAgenticCreateHref(userId, isStaff === true, service)
}
