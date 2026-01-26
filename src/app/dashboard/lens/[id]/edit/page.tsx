import { createClient } from '@/lib/supabase/server'
import { notFound } from 'next/navigation'
import { LensEditor } from '@/components/lens/LensEditor'

interface LensEditPageProps {
  params: {
    id: string
  }
}

export default async function LensEditPage({ params }: LensEditPageProps) {
  const supabase = await createClient()

  // Get current user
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
      lens_versions!inner (
        id,
        version_number,
        is_current,
        markdown_content,
        json_payload
      )
    `)
    .eq('id', params.id)
    .eq('publisher_id', user?.id || '')
    .eq('lens_versions.is_current', true)
    .single()

  if (error || !lens) {
    notFound()
  }

  const currentVersion = lens.lens_versions[0]

  return (
    <div className="max-w-6xl mx-auto">
      <LensEditor
        lensId={lens.id}
        lensName={lens.name}
        currentVersionId={currentVersion.id}
        currentVersionNumber={currentVersion.version_number}
        initialMarkdown={currentVersion.markdown_content || ''}
        initialJson={currentVersion.json_payload}
      />
    </div>
  )
}
