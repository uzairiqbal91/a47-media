import type { SupabaseClient } from '@supabase/supabase-js'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import type { LensData } from '@/components/lens/StructuredLensEditor'
import type { LensType } from '@/lib/clients/lens-persistence'

/**
 * Shared server-side helper for the three print routes
 * (`/dashboard/clients/[workspaceId]/{sample|qa|master}-lens/print`).
 *
 * Given a verified staff service client, a workspaceId, a lens type, and an
 * optional version_number (from `?version=N`), resolves:
 *   - the lens row for (workspace, type)
 *   - the requested version (or the current version)
 *   - the renderable markdown payload (preferring `<type>_lens_md`, falling
 *     back to `lensDataToMarkdown(payload)` for legacy sample/qa rows)
 *   - the creator's display name (for the printed footer)
 *
 * Returns `null` when the lens or version is missing — the caller is expected
 * to translate that into `notFound()`. Also returns `null` when `versionRaw`
 * is a non-numeric string so the caller can `notFound()` on garbage input
 * (e.g. `?version=abc`).
 *
 * Caller MUST have already staff-gated. We accept a service client because
 * the verification has been done at the page boundary.
 */
export async function fetchLensForPrint(
  service: SupabaseClient,
  params: {
    workspaceId: string
    lensType: LensType
    versionRaw: string | undefined
  }
): Promise<{
  versionNumber: number
  markdown: string
  isDefinitive: boolean
  creatorName: string | null
} | null> {
  const { workspaceId, lensType, versionRaw } = params

  // Parse the requested version number up front so we can bail on garbage.
  let requestedVersion: number | null = null
  if (versionRaw !== undefined) {
    const n = parseInt(versionRaw, 10)
    if (!Number.isFinite(n) || n <= 0) return null
    requestedVersion = n
  }

  // Look up the lens row for (workspace, type). Soft-delete filter so the
  // print routes don't render an archived lens.
  const { data: lens } = await service
    .from('lenses')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .eq('lens_type', lensType)
    .is('archived_at', null)
    .maybeSingle()
  if (!lens?.id) return null

  // Fetch the requested version (by number) OR the current version.
  let versionQuery = service
    .from('lens_versions')
    .select('id, version_number, json_payload, is_definitive, created_by')
    .eq('lens_id', lens.id as string)

  if (requestedVersion !== null) {
    versionQuery = versionQuery.eq('version_number', requestedVersion)
  } else {
    versionQuery = versionQuery.eq('is_current', true)
  }

  const { data: lensVersion } = await versionQuery.maybeSingle()
  if (!lensVersion) return null

  const row = lensVersion as {
    id: string
    version_number: number
    json_payload: Record<string, unknown> | null
    is_definitive: boolean
    created_by: string | null
  }

  // Extract the markdown to render. Prefer the typed `<type>_lens_md` field,
  // then fall back to `lensDataToMarkdown(payload)` for legacy sample/qa rows
  // that only stored the 6 LensData sections. Master always uses
  // `master_lens_md` — there is no LensData fallback for master.
  const payload = (row.json_payload ?? {}) as Record<string, unknown>
  const primaryKey = `${lensType}_lens_md` as const
  const primary = payload[primaryKey]
  let markdown: string | null =
    typeof primary === 'string' && primary.length > 0 ? primary : null

  if (markdown === null && (lensType === 'sample' || lensType === 'qa')) {
    // Defensive duck-type — only call `lensDataToMarkdown` when the payload
    // looks like a `LensData` record. The reconstructor handles missing
    // fields by emitting "(Not yet defined)" placeholders, which is fine
    // for a download artifact.
    const looksLikeLensData =
      typeof payload.brand_voice === 'string' ||
      typeof payload.target_audience === 'string' ||
      typeof payload.topics_covered === 'string' ||
      typeof payload.tone_style === 'string' ||
      typeof payload.editorial_perspective === 'string' ||
      typeof payload.content_goals === 'string'
    if (looksLikeLensData) {
      markdown = lensDataToMarkdown(payload as unknown as LensData)
    }
  }

  if (!markdown) return null

  // Resolve creator display name for the printed footer (best-effort).
  let creatorName: string | null = null
  if (row.created_by) {
    const { data: creator } = await service
      .from('publishers')
      .select('name, display_name')
      .eq('id', row.created_by)
      .maybeSingle()
    if (creator) {
      const c = creator as { name: string | null; display_name: string | null }
      creatorName = c.display_name ?? c.name ?? null
    }
  }

  return {
    versionNumber: row.version_number,
    markdown,
    isDefinitive: row.is_definitive === true,
    creatorName,
  }
}
