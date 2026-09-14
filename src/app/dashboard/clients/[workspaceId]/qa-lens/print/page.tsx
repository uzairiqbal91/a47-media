import { redirect, notFound } from 'next/navigation'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { fetchLensForPrint } from '@/lib/clients/fetch-lens-for-print'
import { PrintableLensView } from '@/components/clients/PrintableLensView'

/**
 * `/dashboard/clients/[workspaceId]/qa-lens/print` (U12).
 *
 * Per-version printable view of the Q&A Lens. The plan only calls out
 * `sample-lens/print` and `master-lens/print`, but U10's
 * `LensVersionHistoryList` emits Download links for all three lens types —
 * building this route avoids 404s on the Q&A history accordion.
 */
type Params = { params: Promise<{ workspaceId: string }> }
type Search = {
  searchParams: Promise<{ version?: string; print?: string }>
}

export default async function QaLensPrintPage({
  params,
  searchParams,
}: Params & Search) {
  const { workspaceId } = await params
  const { version, print } = await searchParams

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    redirect('/auth/login')
  }

  const { data: publisher } = await supabase
    .from('publishers')
    .select('is_staff')
    .eq('id', user.id)
    .single()
  if (publisher?.is_staff !== true) {
    redirect('/dashboard')
  }

  const service = await createServiceClient()
  const { data: workspace } = await service
    .from('client_workspaces')
    .select('id, name')
    .eq('id', workspaceId)
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)
    .single()
  if (!workspace) {
    notFound()
  }

  const lens = await fetchLensForPrint(service, {
    workspaceId,
    lensType: 'qa',
    versionRaw: version,
  })
  if (!lens) {
    notFound()
  }

  return (
    <PrintableLensView
      publicationName={(workspace as { name: string }).name}
      lensTypeLabel="Q&A Lens"
      versionNumber={lens.versionNumber}
      creatorName={lens.creatorName}
      generatedAt={new Date().toISOString()}
      markdown={lens.markdown}
      isDefinitive={lens.isDefinitive}
      autoPrint={print === '1'}
    />
  )
}
