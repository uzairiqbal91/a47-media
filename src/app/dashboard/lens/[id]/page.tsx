import { createClient } from '@/lib/supabase/server'
import { notFound, redirect } from 'next/navigation'
import { LensDetailView } from '@/components/lens/LensDetailView'
import { getCardSummary } from '@/lib/lens/types'
import type { LensData } from '@/components/lens/StructuredLensEditor'

interface LensDetailPageProps {
  params: Promise<{
    id: string
  }>
}

export default async function LensDetailPage({ params }: LensDetailPageProps) {
  const { id } = await params
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  // Fetch lens with current version
  const { data: lens, error } = await supabase
    .from('lenses')
    .select(`
      id,
      name,
      publisher_id,
      archived_at,
      lens_versions!inner (
        id,
        version_number,
        is_current,
        is_definitive,
        json_payload
      )
    `)
    .eq('id', id)
    .eq('publisher_id', user?.id || '')
    .eq('lens_versions.is_current', true)
    .single()

  if (error || !lens) {
    notFound()
  }

  // Archived lenses cannot be edited — redirect to lens list
  if (lens.archived_at) {
    redirect('/dashboard/lens')
  }

  const currentVersion = lens.lens_versions[0]
  const lensData = currentVersion?.json_payload as LensData | null
  const cardSummary = getCardSummary(currentVersion?.json_payload)

  return (
    <div className="-m-6 h-[calc(100vh-3.5rem)]">
      <LensDetailView
        lensId={lens.id}
        lensName={lens.name}
        currentVersionNumber={currentVersion?.version_number || 1}
        initialData={lensData}
        cardSummary={cardSummary}
        isDefinitive={currentVersion?.is_definitive ?? false}
      />
    </div>
  )
}
