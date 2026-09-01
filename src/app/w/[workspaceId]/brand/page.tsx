import { notFound, redirect } from 'next/navigation'

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import { loadBrandBook } from '@/lib/clients/brand-book'
import { resolvePublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { BrandBook } from '@/components/workspace/brand/BrandBook'
import { DesktopOnly } from '@/components/workspace/DesktopOnly'

/**
 * ENG-421 U8 — the Brand Book. `/w/[workspaceId]/brand`.
 *
 * ─── Why this became a SERVER component ───
 *
 * It was a client component fetching one `brand-doc` endpoint. The Book needs the master lens
 * version, the guideline version, the compliance posture, the confirmed writing limits and what
 * the writer is actually using — and widening one JSON endpoint to carry all of it would have made
 * the browser wait on the slowest read before showing any chapter. Reading on the server means
 * every chapter arrives together, from one consistent snapshot, and no chapter can show a version
 * a neighbouring chapter disagrees with.
 *
 * ─── The gate ───
 *
 * The workspace layout already refuses a locked workspace and bounces it to onboarding, so a
 * request that reaches here is for a workspace the caller may see. Staff get the editors; a
 * non-staff owner gets the same document, read-only (`canEdit`) — it is THEIR brand document, and
 * the thing they must not be able to do is change what the writer is held to.
 */

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ workspaceId: string }> }

export default async function WorkspaceBrandPage({ params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const service = await createServiceClient()
  const { data: workspaceRow } = await service
    .from('client_workspaces')
    .select('id, name, created_by, onboarding_status')
    .eq('id', workspaceId)
    .is('archived_at', null)
    .maybeSingle()

  const workspace = workspaceRow as {
    id: string
    name: string
    created_by: string | null
    onboarding_status: string | null
  } | null
  if (!workspace) notFound()

  const { data: publisher } = await supabase
    .from('publishers')
    .select('is_staff')
    .eq('id', user.id)
    .maybeSingle()
  const isStaff = (publisher as { is_staff?: boolean } | null)?.is_staff === true

  // ONE predicate, the one this codebase uses everywhere: the creator, or staff.
  if (!isStaff && workspace.created_by !== user.id) notFound()

  const live = isWorkspaceUnlocked(workspace.onboarding_status)
  const [data, currentUserDisplayName] = await Promise.all([
    loadBrandBook(service, { workspaceId, workspaceName: workspace.name, live }),
    resolvePublisherDisplayName(service, user.id),
  ])

  return (
    <DesktopOnly
      title="Brand Setup needs a bigger screen"
      body="Colours, fonts, logos and the source documents behind them are edited side by side and compared as you go. That works at a desk and badly on a phone, so we do not pretend otherwise."
      resumeHref={`/w/${workspaceId}/brand`}
    >
      <BrandBook
        data={data}
        canEdit={isStaff}
        currentUserDisplayName={currentUserDisplayName ?? 'Staff'}
      />
    </DesktopOnly>
  )
}
