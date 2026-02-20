import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { ContentWizard } from '@/components/wizard/ContentWizard'
import { ErrorBoundary } from '@/components/ErrorBoundary'

interface CreatePageProps {
  searchParams: {
    article?: string
    lens?: string
    search?: string
  }
}

export default async function CreatePage({ searchParams }: CreatePageProps) {
  const supabase = await createClient()

  // Get current user
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  // Fetch user's lenses with full content
  const { data: lenses } = await supabase
    .from('lenses')
    .select(`
      id,
      name,
      lens_versions!inner (
        id,
        version_number,
        is_current,
        is_definitive,
        json_payload
      )
    `)
    .eq('publisher_id', user.id)
    .eq('lens_versions.is_current', true)
    .eq('lens_versions.is_definitive', true)

  // Check if user has any lenses
  if (!lenses || lenses.length === 0) {
    redirect('/dashboard/lens')
  }

  // Fetch format specs
  const { data: formats } = await supabase
    .from('format_specs')
    .select('*')
    .eq('is_active', true)
    .order('format', { ascending: true })

  // If article ID is provided, fetch the article
  let preselectedArticle = null
  if (searchParams.article) {
    const { data: article } = await supabase
      .from('news')
      .select('*')
      .eq('news_id', searchParams.article)
      .single()

    preselectedArticle = article
  }

  // If lens ID is provided, fetch the lens
  let preselectedLens = null
  if (searchParams.lens) {
    const lens = lenses?.find(l => l.id === searchParams.lens)
    preselectedLens = lens || null
  }

  return (
    <div className="-mx-4 lg:-mx-8 -my-8">
      <ErrorBoundary context="CreatePage">
        <ContentWizard
          userId={user.id}
          lenses={lenses || []}
          formats={formats || []}
          preselectedArticle={preselectedArticle}
          preselectedLens={preselectedLens}
          autoOpenSearch={searchParams.search === 'true'}
        />
      </ErrorBoundary>
    </div>
  )
}
