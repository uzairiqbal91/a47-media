import { redirect, notFound } from 'next/navigation'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getCurrentLensVersion } from '@/lib/clients/lens-persistence'
import { getCurrentInterview } from '@/lib/clients/interview-persistence'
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

  // Parallel fetch the four pipeline reads. Each helper is independent.
  const [sampleLens, qaLens, masterLens, interview] = await Promise.all([
    getCurrentLensVersion(service, { workspaceId, lensType: 'sample' }),
    getCurrentLensVersion(service, { workspaceId, lensType: 'qa' }),
    getCurrentLensVersion(service, { workspaceId, lensType: 'master' }),
    getCurrentInterview(service, workspaceId),
  ])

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
    />
  )
}
