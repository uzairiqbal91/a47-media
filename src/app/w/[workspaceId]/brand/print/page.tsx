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
 * Unlike the tab, this does NOT require the workspace to be live. A client mid-onboarding has a
 * partial book, and printing it — chapters, empty-state lines and all — is a legitimate thing for
 * an operator to want to take into a meeting.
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
