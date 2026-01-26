import { createClient } from '@/lib/supabase/server'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/Button'
import { LensVersionHistory } from '@/components/lens/LensVersionHistory'
import { DeleteLensButton } from '@/components/lens/DeleteLensButton'

interface LensDetailPageProps {
  params: {
    id: string
  }
}

export default async function LensDetailPage({ params }: LensDetailPageProps) {
  const supabase = await createClient()

  // Fetch lens with all versions
  const { data: lens, error } = await supabase
    .from('lenses')
    .select(`
      id,
      name,
      created_at,
      lens_versions (
        id,
        version_number,
        is_current,
        markdown_content,
        json_payload,
        created_at
      )
    `)
    .eq('id', params.id)
    .single()

  if (error || !lens) {
    notFound()
  }

  // Sort versions by version number descending
  const sortedVersions = lens.lens_versions.sort(
    (a, b) => b.version_number - a.version_number
  )

  const currentVersion = sortedVersions.find(v => v.is_current) || sortedVersions[0]

  return (
    <div className="max-w-5xl mx-auto">
      {/* Back Button */}
      <Link
        href="/dashboard/lens"
        className="inline-flex items-center gap-2 text-neutral-600 hover:text-brand mb-6 transition-colors"
      >
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
        </svg>
        Back to House Lenses
      </Link>

      {/* Header */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 p-8 shadow-lg shadow-black/5 mb-6">
        <div className="flex items-start justify-between mb-6">
          <div className="flex-1">
            <h1 className="text-3xl font-bold text-neutral-900 mb-2">
              {lens.name}
            </h1>
            <div className="flex items-center gap-4 text-sm text-neutral-600">
              <span className="flex items-center gap-1">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                Created {new Date(lens.created_at).toLocaleDateString('en-US', {
                  month: 'long',
                  day: 'numeric',
                  year: 'numeric'
                })}
              </span>
              <span className="flex items-center gap-1">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
                </svg>
                Version {currentVersion?.version_number || 1}
              </span>
              <span className="flex items-center gap-1">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                {sortedVersions.length} version{sortedVersions.length !== 1 ? 's' : ''}
              </span>
            </div>
          </div>

          <span className="inline-flex items-center px-4 py-2 rounded-full text-sm font-semibold bg-emerald-50 text-emerald-600">
            <svg className="w-4 h-4 mr-2" fill="currentColor" viewBox="0 0 20 20">
              <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
            </svg>
            Active
          </span>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-3">
          <Link href={`/dashboard/lens/${lens.id}/edit`} className="flex-1">
            <Button variant="primary" size="lg" className="w-full">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
              </svg>
              Edit Lens
            </Button>
          </Link>
          <Link href={`/dashboard/create?lens=${lens.id}`}>
            <Button variant="outline" size="lg">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
              </svg>
              Use This Lens
            </Button>
          </Link>
          <DeleteLensButton lensId={lens.id} lensName={lens.name} />
        </div>
      </div>

      {/* Lens Content */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 overflow-hidden mb-6">
        <div className="bg-white/60 border-b border-neutral-200 px-6 py-4">
          <h2 className="text-lg font-bold text-neutral-900">Lens Content</h2>
        </div>
        <div className="p-8">
          <div className="prose prose-neutral max-w-none">
            {currentVersion?.markdown_content ? (
              <div className="whitespace-pre-wrap font-mono text-sm bg-neutral-50 rounded-xl p-6 border border-neutral-200">
                {currentVersion.markdown_content}
              </div>
            ) : (
              <div className="text-center py-12">
                <div className="w-16 h-16 bg-neutral-100 rounded-full flex items-center justify-center mx-auto mb-4">
                  <svg className="w-8 h-8 text-neutral-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                </div>
                <p className="text-neutral-600">No content available for this lens</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Version History */}
      <LensVersionHistory versions={sortedVersions} lensId={lens.id} />
    </div>
  )
}
