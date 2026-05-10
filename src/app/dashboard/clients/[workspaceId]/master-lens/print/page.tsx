import { redirect, notFound } from 'next/navigation'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { fetchLensForPrint } from '@/lib/clients/fetch-lens-for-print'
import { PrintableLensView } from '@/components/clients/PrintableLensView'

/**
 * `/dashboard/clients/[workspaceId]/master-lens/print` (U12).
 *
 * Per-version printable view of the Master Lens. AE6 cares specifically
 * about this route — the Master Lens has Card Summary + 6 sections +
 * Fidelity Sample blockquote + Metadata table, all of which must be
 * recoverable in the download. `<GuideRenderer>` + `remark-gfm` handle
 * tables and blockquotes correctly, and `print.css` keeps them from
 * breaking across pages.
 */
type Params = { params: Promise<{ workspaceId: string }> }
type Search = {
  searchParams: Promise<{ version?: string; print?: string }>
}

export default async function MasterLensPrintPage({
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
    .is('archived_at', null)
    .single()
  if (!workspace) {
    notFound()
  }

  const lens = await fetchLensForPrint(service, {
    workspaceId,
    lensType: 'master',
    versionRaw: version,
  })
  if (!lens) {
    notFound()
  }

  return (
    <PrintableLensView
      publicationName={(workspace as { name: string }).name}
      lensTypeLabel="Master Lens"
      versionNumber={lens.versionNumber}
      creatorName={lens.creatorName}
      generatedAt={new Date().toISOString()}
      markdown={lens.markdown}
      isDefinitive={lens.isDefinitive}
      autoPrint={print === '1'}
    />
  )
}
