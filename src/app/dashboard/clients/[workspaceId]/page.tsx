import { redirect, notFound } from 'next/navigation'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getCurrentLensVersion } from '@/lib/clients/lens-persistence'
import { getCurrentInterview } from '@/lib/clients/interview-persistence'
import { loadCurrentEditorialGuideline } from '@/lib/clients/client-crud'
import { ClientDetailLayout } from '@/components/clients/ClientDetailLayout'
import type { WorkspaceRow } from '@/lib/workspace/workspace-types'

/**
 * `/dashboard/clients/[workspaceId]` — staff-only per-client detail page (U9).
 *
 * Defence in depth (mirrors `/dashboard/clients/page.tsx`):
 *   1. `auth.getUser()` → unauthenticated → redirect to `/auth/login`
 *   2. `publishers.is_staff` row check → non-staff → redirect to `/dashboard`
 *   3. Workspace row exists and is not archived → otherwise `notFound()`
 *
 * The Server Component fans out four data fetches in parallel (sample lens,
 * Q&A lens, master lens, current interview) plus a publisher-name resolver
 * batch and the staff list for the AM dropdown. All hits the service client
 * after staff is verified — the data is read-only and scoped to a single
 * workspace.
 */

type Params = { params: Promise<{ workspaceId: string }> }

export default async function ClientDetailPage({ params }: Params) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    redirect('/auth/login')
  }

  // Staff gate — reads `publishers.is_staff` (RLS allows self-read).
  const { data: publisher } = await supabase
    .from('publishers')
    .select('is_staff')
    .eq('id', user.id)
    .single()
  if (publisher?.is_staff !== true) {
    redirect('/dashboard')
  }

  // Staff verified — service client is safe for the rest of the page.
  const service = await createServiceClient()
  const { data: workspaceData } = await service
    .from('client_workspaces')
    .select('*')
    .eq('id', workspaceId)
    .is('archived_at', null)
    .single()
  if (!workspaceData) {
    notFound()
  }
  const workspace = workspaceData as WorkspaceRow

  // Parallel fetch the four pipeline reads plus the editorial guideline
  // state for Step 5. Each helper is independent.
  const [sampleLens, qaLens, masterLens, interview, editorialGuidelineState] =
    await Promise.all([
      getCurrentLensVersion(service, { workspaceId, lensType: 'sample' }),
      getCurrentLensVersion(service, { workspaceId, lensType: 'qa' }),
      getCurrentLensVersion(service, { workspaceId, lensType: 'master' }),
      getCurrentInterview(service, workspaceId),
      loadCurrentEditorialGuideline(workspaceId, service),
    ])

  // Master Lens Definitive lookup — Step 5 gate (R1) + stale-badge timestamp.
  // The fetch above only returns the current version's id/payload, not the
  // is_definitive flag or row created_at. Read the raw lens_versions row for
  // both. Returns null when no Master Lens has ever been promoted.
  let masterLensDefinitiveSet = false
  let masterLensDefinitiveAt: string | null = null
  if (workspace.lens_id) {
    const { data: definitiveRow } = await service
      .from('lens_versions')
      .select('created_at')
      .eq('lens_id', workspace.lens_id)
      .eq('lens_type', 'master')
      .eq('is_current', true)
      .eq('is_definitive', true)
      .maybeSingle()
    if (definitiveRow) {
      masterLensDefinitiveSet = true
      const row = definitiveRow as { created_at?: string }
      masterLensDefinitiveAt = row.created_at ?? null
    }
  }

  // Sample-inputs timestamp — used for the stale badge. We fall back to the
  // workspace's `updated_at` because we don't track a dedicated
  // sample_inputs_updated_at column in v1. Good-enough heuristic: a
  // sample_inputs change is one of the few things that triggers an
  // updated_at bump on the workspace row.
  const sampleInputsUpdatedAt =
    (workspace.sample_inputs?.length ?? 0) > 0 ? workspace.updated_at : null

  // Resolve display names for AM + last editor (single .in() batch).
  const publisherIds = [workspace.am_user_id, workspace.updated_by].filter(
    (id): id is string => !!id
  )
  let publisherMap = new Map<string, string>()
  if (publisherIds.length > 0) {
    const { data: publishers } = await service
      .from('publishers')
      .select('id, name, display_name')
      .in('id', publisherIds)
    publisherMap = new Map(
      (publishers ?? []).map(p => {
        const row = p as { id: string; name: string | null; display_name: string | null }
        return [row.id, row.display_name || row.name || 'Unknown']
      })
    )
  }

  // Staff list for the AM-assignment dropdown.
  const { data: staffPublishers } = await service
    .from('publishers')
    .select('id, name, display_name')
    .eq('is_staff', true)
    .order('display_name', { ascending: true })

  const amName = workspace.am_user_id
    ? publisherMap.get(workspace.am_user_id) ?? null
    : null
  const lastEditedByName = workspace.updated_by
    ? publisherMap.get(workspace.updated_by) ?? null
    : null

  // Display name for the current user — surfaces in the Approve dialog +
  // the Approve badge after re-approval.
  const { data: currentUserPublisher } = await service
    .from('publishers')
    .select('name, display_name')
    .eq('id', user.id)
    .maybeSingle()
  const currentUserDisplayName =
    (currentUserPublisher as
      | { name: string | null; display_name: string | null }
      | null)?.display_name ||
    (currentUserPublisher as { name: string | null } | null)?.name ||
    'Unknown'

  return (
    <ClientDetailLayout
      workspace={workspace}
      amName={amName}
      lastEditedByName={lastEditedByName}
      sampleLens={sampleLens}
      qaLens={qaLens}
      masterLens={masterLens}
      interview={interview}
      staffPublishers={(staffPublishers ?? []).map(p => {
        const row = p as { id: string; name: string | null; display_name: string | null }
        return { id: row.id, name: row.display_name || row.name || 'Unknown' }
      })}
      currentGuidelineVersion={editorialGuidelineState?.currentVersion ?? null}
      guidelineVersions={editorialGuidelineState?.versionHistory ?? []}
      masterLensDefinitiveSet={masterLensDefinitiveSet}
      masterLensDefinitiveAt={masterLensDefinitiveAt}
      sampleInputsUpdatedAt={sampleInputsUpdatedAt}
      currentUserId={user.id}
      currentUserDisplayName={currentUserDisplayName}
    />
  )
}
