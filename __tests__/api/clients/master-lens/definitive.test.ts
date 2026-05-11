/**
 * Route-boundary scaffolding for `POST /api/clients/[workspaceId]/master-lens/[lensId]/definitive` (U7).
 *
 * Helper behaviour is covered in
 * `__tests__/lib/clients/master-lens-definitive.test.ts`.
 *
 * AE5 verbatim (Definitive on March 1 by Sarah; re-gen on April 15 creates
 * new draft, prior Definitive preserved, lens_id pointer updated) requires
 * the Supabase test DB — tracked in `schema.test.ts` under the
 * `requires Supabase test DB` describe blocks.
 */
import { describe, it } from 'vitest'

describe('POST /api/clients/[workspaceId]/master-lens/[lensId]/definitive', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('400 when body confirmed !== true')
  it.todo('400 when target_version_id missing')
  it.todo('400 when the workspace has am_user_id IS NULL (U6 AM-required gate)')
  it.todo('404 when the target version does not exist')
  it.todo('409 when the target version is not the current draft (stale)')
  it.todo('200 with already_definitive flag when target is already promoted')
  it.todo('200 with definitive_version_id + definitive_at + am_name on success')
  it.todo('writes one client_workspace_audit_log row with field=definitive_transition')
  it.todo('updates client_workspaces.lens_id to point at this lens row')
})
