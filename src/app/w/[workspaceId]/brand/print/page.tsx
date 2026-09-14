import { notFound, redirect } from 'next/navigation'

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import { loadBrandBook } from '@/lib/clients/brand-book'
import { PrintableBrandBook } from '@/components/workspace/brand/PrintableBrandBook'

/**
 * `/w/[workspaceId]/brand/print` — ENG-421 U9 (R25 · KD8, KTD8).
 *
 * The Brand Book as a designed, paginated document. `?print=1` opens the browser dialog on load,
 * which is what the Book's "Download PDF" button does.
 *
 * ─── Gated exactly like the tab it prints ───
 *
 * Staff, or the workspace's own creator. A print route is a data-export route wearing different
 * clothes, and giving it a laxer gate than the surface it mirrors is how an export becomes the way
 * around a permission.
 *
 * ─── It inherits the workspace layout's liveness redirect, and that is not an oversight ───
 *
 * This route sits under `/w/[workspaceId]`, whose layout bounces any workspace that fails
 * `isWorkspaceUnlocked` to onboarding. So a client mid-onboarding cannot reach it. An earlier
 * revision of this docblock claimed the opposite; it was describing an intention, not the code.
 *
 * That is the right behaviour for now: a Brand Book printed before the receipt has been read would
 * be a document about a client nobody has signed off, handed to that client. If printing a partial
 * book becomes a real need, it needs a route outside this layout — not a weaker gate on this one.
 *
 * `live` is still computed and passed, because the Book's own copy differs by it and the print
 * edition should read the same as the screen it mirrors.
 */

export const dynamic = 'force-dynamic'

type Props = {
  params: Promise<{ workspaceId: string }>
  searchParams: Promise<{ print?: string }>
}

export default async function BrandBookPrintPage({ params, searchParams }: Props) {
  const { workspaceId } = await params
  const { print } = await searchParams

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
    .eq('workspace_kind', 'standard')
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
  if (!isStaff && workspace.created_by !== user.id) notFound()

  const data = await loadBrandBook(service, {
    workspaceId,
    workspaceName: workspace.name,
    live: isWorkspaceUnlocked(workspace.onboarding_status),
  })

  return (
    <PrintableBrandBook
      data={data}
      autoPrint={print === '1'}
      generatedAt={new Date().toISOString()}
    />
  )
}
