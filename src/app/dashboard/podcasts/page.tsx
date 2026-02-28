import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { PodcastPageClient } from '@/components/podcast/PodcastPageClient'

export default async function PodcastsPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/auth')

  // Fetch user's lenses for optional lens selector
  const { data: lenses } = await supabase
    .from('lenses')
    .select(`
      id,
      name,
      lens_versions!inner (
        id,
        version_number,
        is_current,
        is_definitive
      )
    `)
    .eq('publisher_id', user.id)
    .is('archived_at', null)
    .eq('lens_versions.is_current', true)
    .eq('lens_versions.is_definitive', true)

  // Transform lenses to a simpler shape for the client
  const lensOptions = (lenses || []).map((lens) => {
    const version = Array.isArray(lens.lens_versions)
      ? lens.lens_versions[0]
      : lens.lens_versions
    return {
      id: lens.id,
      name: lens.name,
      versionId: version?.id || '',
    }
  }).filter(l => l.versionId)

  return <PodcastPageClient lensOptions={lensOptions} />
}
