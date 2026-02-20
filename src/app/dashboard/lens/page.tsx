import { createClient } from '@/lib/supabase/server'
import Link from 'next/link'
import { Button } from '@/components/ui/button'

export default async function LensPage() {
  const supabase = await createClient()

  // Get current user
  const {
    data: { user },
  } = await supabase.auth.getUser()

  // Fetch all lenses with their current version (only definitive ones)
  const { data: lenses, error } = await supabase
    .from('lenses')
    .select(`
      id,
      name,
      created_at,
      lens_versions!inner (
        id,
        version_number,
        is_current,
        is_definitive,
        json_payload,
        created_at
      )
    `)
    .eq('publisher_id', user?.id || '')
    .eq('lens_versions.is_current', true)
    .eq('lens_versions.is_definitive', true)
    .order('created_at', { ascending: false })

  const lensesWithVersions = lenses?.map(lens => ({
    ...lens,
    currentVersion: lens.lens_versions[0]
  })) || []

  // Extract preview from JSON lens data (first section with content)
  const getPreview = (jsonPayload: any): string => {
    if (!jsonPayload) return 'No content available'

    // Try to get content from the first populated section
    const sections = [
      jsonPayload.brand_voice,
      jsonPayload.target_audience,
      jsonPayload.topics_covered,
      jsonPayload.tone_style,
      jsonPayload.editorial_perspective,
      jsonPayload.content_goals
    ]

    for (const section of sections) {
      if (section && section.trim().length > 0) {
        return section.length > 200
          ? section.substring(0, 200) + '...'
          : section
      }
    }

    return 'No content available'
  }

  return (
    <div className="max-w-7xl mx-auto">
      {/* Header */}
      <div className="mb-8 flex items-start justify-between">
        <div>
          <h1 className="text-3xl font-bold text-neutral-900 mb-2">
            House Lenses
          </h1>
          <p className="text-neutral-600">
            Define your unique voice and editorial perspective
          </p>
        </div>

        {/* Create New Lens Dropdown */}
        <div className="flex gap-3">
          <Link href="/dashboard/lens/create/qa">
            <Button variant="default" size="lg">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
              </svg>
              Create via Q&A
            </Button>
          </Link>
          <Link href="/dashboard/lens/create/samples">
            <Button variant="outline" size="lg">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
              Create from Samples
            </Button>
          </Link>
        </div>
      </div>

      {/* Lenses Grid */}
      {lensesWithVersions.length === 0 ? (
        <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 p-12 shadow-lg shadow-black/5 text-center">
          <div className="max-w-md mx-auto">
            <div className="w-20 h-20 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-6">
              <svg className="w-10 h-10 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
              </svg>
            </div>
            <h3 className="text-xl font-bold text-neutral-900 mb-3">
              Create Your First House Lens
            </h3>
            <p className="text-neutral-600 mb-8">
              A House Lens captures your unique voice, editorial perspective, and content style.
              Choose to create one through our guided Q&A wizard or by providing content samples.
            </p>
            <div className="flex gap-3 justify-center">
              <Link href="/dashboard/lens/create/qa">
                <Button variant="default" size="lg">
                  Start Q&A Wizard
                </Button>
              </Link>
              <Link href="/dashboard/lens/create/samples">
                <Button variant="outline" size="lg">
                  Upload Samples
                </Button>
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {lensesWithVersions.map((lens) => (
            <div
              key={lens.id}
              className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 p-6 shadow-lg shadow-black/5 hover:shadow-xl transition-all duration-300 flex flex-col"
            >
              {/* Header */}
              <div className="flex items-start justify-between mb-4">
                <div className="flex-1">
                  <h3 className="text-xl font-bold text-neutral-900 mb-1">
                    {lens.name}
                  </h3>
                  <div className="flex items-center gap-3 text-sm text-neutral-500">
                    <span className="flex items-center gap-1">
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      {new Date(lens.created_at).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric'
                      })}
                    </span>
                    <span className="flex items-center gap-1">
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
                      </svg>
                      v{lens.currentVersion?.version_number || 1}
                    </span>
                  </div>
                </div>

                {/* Status Badge */}
                {lens.currentVersion?.is_definitive ? (
                  <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-600">
                    <svg className="w-3 h-3 mr-1" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                    </svg>
                    Definitive
                  </span>
                ) : (
                  <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-600">
                    <svg className="w-3 h-3 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    Draft
                  </span>
                )}
              </div>

              {/* Preview */}
              <div className="flex-1 mb-4">
                <p className="text-sm text-neutral-600 line-clamp-3">
                  {getPreview(lens.currentVersion?.json_payload || null)}
                </p>
              </div>

              {/* Actions */}
              <div className="flex items-center gap-3 pt-4 border-t border-neutral-200">
                <Link href={`/dashboard/lens/${lens.id}`} className="flex-1">
                  <Button variant="outline" size="sm" className="w-full">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                    </svg>
                    View Details
                  </Button>
                </Link>
                <Link href={`/dashboard/lens/${lens.id}/edit`} className="flex-1">
                  <Button variant="default" size="sm" className="w-full">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                    </svg>
                    Edit
                  </Button>
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Help Section */}
      <div className="mt-12 bg-gradient-to-r from-brand/5 to-brand/10 rounded-2xl border border-primary/20 p-6">
        <div className="flex items-start gap-4">
          <div className="w-10 h-10 bg-primary rounded-xl flex items-center justify-center flex-shrink-0">
            <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <div className="flex-1">
            <h3 className="text-lg font-bold text-neutral-900 mb-2">
              What is a House Lens?
            </h3>
            <p className="text-neutral-700 text-sm leading-relaxed mb-4">
              A House Lens is your brand's DNA—capturing your unique voice, editorial perspective,
              audience understanding, and content patterns. It guides the AI in transforming news
              articles into content that sounds authentically like you, maintaining consistency
              across all formats and topics.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-white/60 rounded-xl p-4">
                <h4 className="font-semibold text-neutral-900 text-sm mb-1">Q&A Method</h4>
                <p className="text-xs text-neutral-600">
                  Answer questions about your brand, audience, and style preferences
                </p>
              </div>
              <div className="bg-white/60 rounded-xl p-4">
                <h4 className="font-semibold text-neutral-900 text-sm mb-1">Samples Method</h4>
                <p className="text-xs text-neutral-600">
                  Provide 3-5 examples of your best content for AI analysis
                </p>
              </div>
              <div className="bg-white/60 rounded-xl p-4">
                <h4 className="font-semibold text-neutral-900 text-sm mb-1">Versioning</h4>
                <p className="text-xs text-neutral-600">
                  Edit and refine your lens over time with full version history
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
