import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { ContentWizard } from '@/components/wizard/ContentWizard'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import type { WizardArticle, WizardLens, WizardFormatSpec } from '@/types/wizard'

interface CreatePageProps {
  searchParams: Promise<{
    article?: string
    lens?: string
    search?: string
  }>
}

export default async function CreatePage({ searchParams }: CreatePageProps) {
  const resolvedSearchParams = await searchParams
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
    .is('archived_at', null)
    .eq('lens_versions.is_current', true)
    .eq('lens_versions.is_definitive', true)

  // Check if user has any lenses
  if (!lenses || lenses.length === 0) {
    redirect('/dashboard/lens')
  }

  // Fetch format specs
  const { data: formats } = await supabase
    .from('format_specs')
    .select('id, format, spec_name, is_active, spec_details')
    .eq('is_active', true)
    .order('format', { ascending: true })

  // Fetch video types (table may not exist yet — gracefully fallback to empty)
  let videoTypes: any[] = []
  try {
    const { data, error } = await supabase
      .from('video_types')
      .select('*')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
    if (!error && data) videoTypes = data
  } catch {
    // video_types table may not exist — continue without video types
  }

  // If article ID is provided, fetch the article
  let preselectedArticle: WizardArticle | undefined
  if (resolvedSearchParams.article) {
    const { data: article } = await supabase
      .from('news')
      .select('news_id, title, summary, category, date, created_at, trending_velocity, image_scrape_url, "Geo region", sonar_vs_grok, news_origin, original_url, deep_research_article, source_type, publisher_id')
      .eq('news_id', resolvedSearchParams.article)
      .single()

    if (article) preselectedArticle = article as WizardArticle
  }

  // If lens ID is provided, fetch the lens
  let preselectedLens: WizardLens | undefined
  if (resolvedSearchParams.lens) {
    const lens = lenses?.find(l => l.id === resolvedSearchParams.lens)
    if (lens) preselectedLens = lens as WizardLens
  }

  return (
    <div className="-mx-4 lg:-mx-8 -my-8">
      <ErrorBoundary context="CreatePage">
        <ContentWizard
          userId={user.id}
          lenses={(lenses || []) as WizardLens[]}
          formats={(formats || []) as WizardFormatSpec[]}
          preselectedArticle={preselectedArticle}
          preselectedLens={preselectedLens}
          autoOpenSearch={resolvedSearchParams.search === 'true'}
          videoTypes={videoTypes || []}
        />
      </ErrorBoundary>
    </div>
  )
}
