import type { SupabaseClient } from '@supabase/supabase-js'

import { findWorkspaceMasterLensId, resolveApprovedLensVersion } from '@/lib/lens/approved-lens'

/**
 * ENG-2131 — a workspace's voice in one read: the House Lens, its approved (definitive) version, which the
 * writer and ads use, and its current version, which is newer when a draft is waiting. `my_brand` and
 * `set_up_brand_voice` both read it here, so they never disagree about which version is which.
 */
export type VoiceVersion = { versionId: string; versionNumber: number; jsonPayload: Record<string, unknown> }
export type VoiceVersions = { lensId: string; approved: VoiceVersion | null; current: VoiceVersion | null }

/** Null when the workspace has no House Lens; 'error' when a read failed (never "no lens"). */
export async function readVoiceVersions(service: SupabaseClient, workspaceId: string): Promise<VoiceVersions | null | 'error'> {
  const lens = await findWorkspaceMasterLensId(service, workspaceId)
  if (!lens.ok) return 'error'
  if (!lens.lensId) return null
  const [approved, current] = await Promise.all([
    resolveApprovedLensVersion(service, lens.lensId),
    service.from('lens_versions').select('id, version_number, json_payload').eq('lens_id', lens.lensId).eq('is_current', true).maybeSingle(),
  ])
  if (approved.outcome === 'error' || current.error) return 'error'
  const row = current.data as { id?: string; version_number?: number; json_payload?: Record<string, unknown> | null } | null
  return {
    lensId: lens.lensId,
    approved: approved.outcome === 'definitive'
      ? { versionId: approved.version.id, versionNumber: approved.version.version_number, jsonPayload: approved.version.json_payload ?? {} }
      : null,
    current: row?.id && typeof row.version_number === 'number'
      ? { versionId: row.id, versionNumber: row.version_number, jsonPayload: row.json_payload ?? {} }
      : null,
  }
}

/** Whether the current version is a draft the writer does not read yet. */
export function draftIsWaiting(versions: VoiceVersions): boolean {
  return versions.current !== null && versions.current.versionId !== versions.approved?.versionId
}
