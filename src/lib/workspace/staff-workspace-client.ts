import { createServiceClient } from '@/lib/supabase/server'

/**
 * Creates a service client scoped for staff access to any workspace.
 *
 * Counterpart to createWorkspaceScopedClient: that helper verifies single-owner
 * (created_by = userId). This one verifies the caller is staff via the
 * is_staff() SQL helper added in U1, allowing cross-staff collaboration on
 * any non-archived client workspace.
 *
 * The staff bypass happens at the API route boundary via this verified service
 * client — RLS on client_workspaces stays single-owner, so direct queries from
 * authenticated role still respect ownership.
 *
 * Returns null if the workspace is missing/archived or the caller is not staff,
 * so callers can map to 403/404 cleanly without try/catch. Diverges from
 * createWorkspaceScopedClient (which throws) on purpose — staff routes branch
 * on the result rather than wrapping every call in try/catch.
 */
export async function createStaffWorkspaceClient(
  workspaceId: string,
  staffUserId: string
) {
  const client = await createServiceClient()

  // Verify staff membership via the is_staff() SQL helper (U1).
  // Parameter name matches the migration signature: is_staff(uid uuid).
  const { data: staffCheck } = await client.rpc('is_staff', { uid: staffUserId })
  if (staffCheck !== true) {
    return null
  }

  // Verify workspace exists and is not archived.
  // Select the full row shape that staff routes need — lens/brand-kit FKs,
  // editorial metadata, optimistic-lock version, audit timestamps.
  const { data: workspace, error } = await client
    .from('client_workspaces')
    .select(
      'id, name, slug, created_by, lens_id, brand_kit_id, agent_config, am_user_id, editorial_owner_name, interview_date, primary_beats, next_refresh_due, updated_by, version, created_at, updated_at, archived_at'
    )
    .eq('id', workspaceId)
    .is('archived_at', null)
    .single()

  if (error || !workspace) {
    return null
  }

  return {
    /** The verified workspace record */
    workspace,
    /** The Supabase service client (RLS bypassed — staff already verified) */
    client,
    /** The verified workspaceId for query filters */
    workspaceId,
  }
}
