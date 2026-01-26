import { createClient } from '@/lib/supabase/server'
import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { CopyButton } from '@/components/ui/CopyButton'

interface PageProps {
  params: Promise<{ id: string }>
}

export default async function HistoryDetailPage({ params }: PageProps) {
  const { id: runId } = await params
  const supabase = await createClient()

  // Check authentication
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  // Fetch run with all related data
  const { data: run, error: runError } = await supabase
    .from('runs')
    .select(`
      *,
      news!runs_news_id_fkey (
        news_id,
        title,
        summary,
        category,
        date
      ),
      lens_versions!runs_lens_version_id_fkey (
        id,
        markdown_content,
        lenses!lens_versions_lens_id_fkey (
          id,
          name
        )
      ),
      format_specs!runs_format_spec_id_fkey (
        id,
        spec_name,
        format,
        spec_details
      )
    `)
    .eq('id', runId)
    .eq('publisher_id', user.id)
    .single()

  if (runError || !run) {
    notFound()
  }

  // Fetch artifacts (angles, styles, storyboard)
  const { data: artifacts } = await supabase
    .from('artifacts')
    .select('*')
    .eq('run_id', runId)
    .order('created_at', { ascending: true })

  // Fetch final content
  const { data: contentOutputs } = await supabase
    .from('content_outputs')
    .select('*')
    .eq('run_id', runId)
    .eq('is_current', true)
    .single()

  // Extract artifacts by type
  const anglesArtifact = artifacts?.find(a => a.artifact_type === 'angles')
  const stylesArtifact = artifacts?.find(a => a.artifact_type === 'styles')
  const storyboardArtifact = artifacts?.find(a => a.artifact_type === 'storyboard')

  const angles = anglesArtifact?.content?.angles || []
  const styles = stylesArtifact?.content?.styles || []
  const storyboard = storyboardArtifact?.content

  const article = run.news as any
  const lensVersion = run.lens_versions as any
  const lens = lensVersion?.lenses
  const format = run.format_specs as any

  // Extract final content text
  const finalContent = contentOutputs?.content?.content || contentOutputs?.content?.text || 'No content available'

  return (
    <div className="max-w-5xl mx-auto">
      {/* Header */}
      <div className="mb-8">
        <Link
          href="/dashboard/history"
          className="inline-flex items-center gap-2 text-neutral-600 hover:text-brand transition-colors mb-4"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to History
        </Link>
        <h1 className="text-3xl font-bold text-neutral-900 mb-2">
          Content Details
        </h1>
        <p className="text-neutral-600">
          {new Date(run.completed_at || run.created_at).toLocaleDateString('en-US', {
            month: 'long',
            day: 'numeric',
            year: 'numeric',
            hour: 'numeric',
            minute: 'numeric',
          })}
        </p>
      </div>

      {/* Article Information */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-6 mb-6">
        <div className="flex items-start justify-between mb-4">
          <h2 className="text-xl font-bold text-neutral-900">Article</h2>
          {article?.category && (
            <span className="px-3 py-1 bg-neutral-100 text-neutral-700 rounded-lg text-sm font-medium">
              {article.category}
            </span>
          )}
        </div>
        <h3 className="text-lg font-semibold text-neutral-800 mb-2">
          {article?.title || 'Untitled Article'}
        </h3>
        {article?.summary && (
          <p className="text-neutral-600">{article.summary}</p>
        )}
      </div>

      {/* Configuration */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
        {/* Lens */}
        <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-6">
          <div className="flex items-center gap-2 mb-3">
            <svg className="w-5 h-5 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
            </svg>
            <h2 className="text-lg font-bold text-neutral-900">House Lens</h2>
          </div>
          <p className="text-neutral-800 font-semibold">{lens?.name || 'Unknown Lens'}</p>
        </div>

        {/* Format */}
        <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-6">
          <div className="flex items-center gap-2 mb-3">
            <svg className="w-5 h-5 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 4v16M17 4v16M3 8h4m10 0h4M3 12h18M3 16h4m10 0h4M4 20h16a1 1 0 001-1V5a1 1 0 00-1-1H4a1 1 0 00-1 1v14a1 1 0 001 1z" />
            </svg>
            <h2 className="text-lg font-bold text-neutral-900">Format</h2>
          </div>
          <p className="text-neutral-800 font-semibold">{format?.spec_name || 'Unknown Format'}</p>
          <p className="text-sm text-neutral-600 mt-1">{format?.format}</p>
        </div>
      </div>

      {/* Angles */}
      {angles.length > 0 && (
        <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-6 mb-6">
          <h2 className="text-xl font-bold text-neutral-900 mb-4">Generated Angles</h2>
          <div className="space-y-4">
            {angles.map((angle: any, index: number) => (
              <div
                key={index}
                className={`p-4 rounded-xl border-2 transition-all ${
                  index === run.selected_angle_index
                    ? 'bg-brand/5 border-brand'
                    : 'bg-neutral-50 border-neutral-200'
                }`}
              >
                <div className="flex items-start justify-between mb-2">
                  <h3 className="font-semibold text-neutral-900">{angle.title}</h3>
                  {index === run.selected_angle_index && (
                    <span className="px-2 py-1 bg-brand text-white rounded-lg text-xs font-semibold">
                      Selected
                    </span>
                  )}
                </div>
                <p className="text-neutral-700">{angle.thesis || angle.description}</p>
                {angle.angle_type && (
                  <div className="mt-2">
                    <span className="px-2 py-1 bg-neutral-200 text-neutral-700 rounded text-xs font-medium">
                      {angle.angle_type}
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Styles */}
      {styles.length > 0 && (
        <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-6 mb-6">
          <h2 className="text-xl font-bold text-neutral-900 mb-4">Narrative Styles</h2>
          <div className="space-y-4">
            {styles.map((style: any, index: number) => (
              <div
                key={index}
                className={`p-4 rounded-xl border-2 transition-all ${
                  index === run.selected_style_index
                    ? 'bg-brand/5 border-brand'
                    : 'bg-neutral-50 border-neutral-200'
                }`}
              >
                <div className="flex items-start justify-between mb-2">
                  <h3 className="font-semibold text-neutral-900">{style.name || style.style_name}</h3>
                  {index === run.selected_style_index && (
                    <span className="px-2 py-1 bg-brand text-white rounded-lg text-xs font-semibold">
                      Selected
                    </span>
                  )}
                </div>
                <p className="text-neutral-700">{style.description}</p>
                {style.fit_score && (
                  <div className="mt-2 text-sm text-neutral-600">
                    Fit Score: {style.fit_score}%
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Storyboard */}
      {storyboard && (
        <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-6 mb-6">
          <h2 className="text-xl font-bold text-neutral-900 mb-4">Storyboard</h2>

          {/* Strategy Summary */}
          {storyboard.strategy && (
            <div className="mb-6 p-4 bg-brand/5 rounded-xl">
              <h3 className="font-semibold text-neutral-900 mb-2">Strategy</h3>
              <p className="text-neutral-700">{storyboard.strategy}</p>
            </div>
          )}

          {/* Beats */}
          {storyboard.beats && storyboard.beats.length > 0 && (
            <div className="space-y-3">
              <h3 className="font-semibold text-neutral-900 mb-3">Content Beats</h3>
              {storyboard.beats.map((beat: any, index: number) => (
                <div key={index} className="flex gap-3">
                  <div className="flex-shrink-0 w-8 h-8 rounded-full bg-brand text-white flex items-center justify-center font-semibold text-sm">
                    {index + 1}
                  </div>
                  <div className="flex-1">
                    <h4 className="font-semibold text-neutral-800">{beat.title || beat.beat_title}</h4>
                    <p className="text-neutral-700 text-sm mt-1">{beat.description || beat.content}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Final Content */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-6 mb-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-bold text-neutral-900">Final Content</h2>
          <CopyButton text={finalContent} />
        </div>
        <div className="bg-neutral-50 rounded-xl p-6 border border-neutral-200">
          <pre className="whitespace-pre-wrap font-sans text-neutral-800 leading-relaxed">
            {finalContent}
          </pre>
        </div>
      </div>

      {/* Actions */}
      <div className="flex items-center justify-between">
        <Link
          href="/dashboard/history"
          className="inline-flex items-center gap-2 px-6 py-3 bg-white border-2 border-neutral-200 text-neutral-700 rounded-xl font-semibold hover:border-brand hover:text-brand transition-all"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to History
        </Link>

        <Link
          href="/dashboard/create"
          className="inline-flex items-center gap-2 px-6 py-3 bg-brand text-white rounded-xl font-semibold hover:bg-brand/90 transition-all"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
          </svg>
          Create New Content
        </Link>
      </div>
    </div>
  )
}
