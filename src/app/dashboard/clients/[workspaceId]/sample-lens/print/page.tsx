import { redirect, notFound } from 'next/navigation'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { fetchLensForPrint } from '@/lib/clients/fetch-lens-for-print'
import { PrintableLensView } from '@/components/clients/PrintableLensView'

/**
 * `/dashboard/clients/[workspaceId]/sample-lens/print` (U12).
 *
 * Per-version printable view of the Sample Lens that the browser can save as
 * a PDF via `window.print()`. The Download links in U10's history accordion
 * point here with `?version=N&print=1`.
 *
 * Defence in depth mirrors the other Clients pages:
 *   1. `auth.getUser()` → no session → redirect to `/auth/login`
 *   2. `publishers.is_staff` row check → non-staff → redirect to `/dashboard`
 *   3. Workspace exists and not archived → otherwise `notFound()`
 *   4. Lens / version exists → otherwise `notFound()`
 *
 * Falls back to `lensDataToMarkdown(payload)` for legacy sample rows that
 * only stored the 6 `LensData` sections instead of `sample_lens_md`.
 */
type Params = { params: Promise<{ workspaceId: string }> }
type Search = {
  searchParams: Promise<{ version?: string; print?: string }>
}

export default async function SampleLensPrintPage({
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
    lensType: 'sample',
    versionRaw: version,
  })
  if (!lens) {
    notFound()
  }

  return (
    <PrintableLensView
      publicationName={(workspace as { name: string }).name}
      lensTypeLabel="Sample Lens"
      versionNumber={lens.versionNumber}
      creatorName={lens.creatorName}
      generatedAt={new Date().toISOString()}
      markdown={lens.markdown}
      isDefinitive={lens.isDefinitive}
      autoPrint={print === '1'}
    />
  )
}
