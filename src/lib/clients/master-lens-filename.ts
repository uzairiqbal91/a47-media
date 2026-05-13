/**
 * Filename helper for Master Lens download surfaces.
 *
 * Shared by the API route (`/api/clients/[workspaceId]/master-lens.md`) and
 * the dashboard's `<MasterLensStep>` markdown download button so both paths
 * produce identical filenames.
 *
 * Slug-prefer logic, explicit:
 *   1. If the workspace has an explicit `slug` from `client_workspaces`, use it.
 *   2. Otherwise derive a slug from the workspace `name` (lowercased,
 *      non-alphanumeric runs collapsed to hyphens, trimmed).
 *   3. If both are empty (newly created client with a blank/edge-case name),
 *      fall back to `client-<first-8-chars-of-workspace-id>` so the file
 *      stays recognizable in a downloads folder.
 *
 * Final shape: `<slug>-master-lens-v<versionNumber>.md`
 */
export function buildMasterLensFilename(
  workspace: { id?: string; slug?: string | null; name: string },
  versionNumber: number,
): string {
  const fromSlug = (workspace.slug ?? '').trim()
  const fromName = workspace.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const usable =
    fromSlug.length > 0
      ? fromSlug
      : fromName.length > 0
        ? fromName
        : `client-${(workspace.id ?? '').slice(0, 8)}`
  return `${usable}-master-lens-v${versionNumber}.md`
}
