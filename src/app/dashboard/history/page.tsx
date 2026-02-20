import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'

export default async function HistoryPage() {
  const supabase = await createClient()

  // Check authentication
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  // Fetch completed runs with related data
  const { data: runs, error } = await supabase
    .from('runs')
    .select(`
      id,
      status,
      created_at,
      completed_at,
      news!runs_news_id_fkey (
        news_id,
        title,
        category
      ),
      lens_versions!runs_lens_version_id_fkey (
        id,
        lenses!lens_versions_lens_id_fkey (
          id,
          name
        )
      ),
      format_specs!runs_format_spec_id_fkey (
        id,
        spec_name,
        format
      ),
      automation_id,
      content_outputs!content_outputs_run_id_fkey (
        id,
        status
      )
    `)
    .eq('publisher_id', user.id)
    .eq('status', 'completed')
    .not('content_outputs', 'is', null)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Error fetching history:', error)
  }

  const completedRuns = runs || []

  return (
    <div className="max-w-6xl mx-auto">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-neutral-900 mb-2">
          History
        </h1>
        <p className="text-neutral-600">
          View all your completed content generations
        </p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
        <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-6">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
              <svg className="w-6 h-6 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
            </div>
            <div>
              <p className="text-sm text-neutral-600">Total Completed</p>
              <p className="text-2xl font-bold text-neutral-900">{completedRuns.length}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Runs List */}
      {completedRuns.length === 0 ? (
        <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-12 text-center">
          <svg className="w-16 h-16 text-neutral-300 mx-auto mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <h3 className="text-xl font-semibold text-neutral-900 mb-2">
            No completed runs yet
          </h3>
          <p className="text-neutral-600 mb-6">
            Start creating content to see your history here
          </p>
          <Link
            href="/dashboard/create"
            className="inline-flex items-center gap-2 px-6 py-3 bg-primary text-white rounded-xl font-semibold hover:bg-primary/90 transition-colors"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
            </svg>
            Create Content
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {completedRuns.map((run) => {
            const article = run.news as any
            const lensVersion = run.lens_versions as any
            const lens = lensVersion?.lenses
            const format = run.format_specs as any

            return (
              <Link
                key={run.id}
                href={`/dashboard/history/${run.id}`}
                className="block bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 hover:shadow-xl hover:border-primary/30 transition-all p-6 group"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    {/* Article Title */}
                    <h3 className="text-lg font-semibold text-neutral-900 mb-2 group-hover:text-primary transition-colors line-clamp-2">
                      {article?.title || 'Untitled Article'}
                    </h3>

                    {/* Metadata */}
                    <div className="flex flex-wrap items-center gap-3 text-sm text-neutral-600">
                      {/* Lens */}
                      <div className="flex items-center gap-1.5">
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                        </svg>
                        <span>{lens?.name || 'Unknown Lens'}</span>
                      </div>

                      {/* Format */}
                      <div className="flex items-center gap-1.5">
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 4v16M17 4v16M3 8h4m10 0h4M3 12h18M3 16h4m10 0h4M4 20h16a1 1 0 001-1V5a1 1 0 00-1-1H4a1 1 0 00-1 1v14a1 1 0 001 1z" />
                        </svg>
                        <span>{format?.spec_name || 'Unknown Format'}</span>
                      </div>

                      {/* Category */}
                      {article?.category && (
                        <span className="px-2 py-1 bg-neutral-100 text-neutral-700 rounded-lg text-xs font-medium">
                          {article.category}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Date & Status */}
                  <div className="flex flex-col items-end gap-2 flex-shrink-0">
                    <div className="flex items-center gap-2">
                      {(run as any).automation_id && (
                        <span className="px-2 py-0.5 bg-violet-100 text-violet-700 rounded-lg text-xs font-medium">
                          Automated
                        </span>
                      )}
                      <span className="px-3 py-1 bg-emerald-100 text-emerald-700 rounded-full text-xs font-semibold">
                        Completed
                      </span>
                    </div>
                    <span className="text-sm text-neutral-500">
                      {new Date(run.completed_at || run.created_at).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </span>
                  </div>
                </div>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}
