'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/Button'
import { triggerGraphicGenerationWebhook } from '@/lib/webhooks/n8n'
import type { WizardData } from './ContentWizard'

interface Step7Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  prevStep: () => void
}

const REFINEMENT_PRESETS = [
  { label: 'Shorter', instruction: 'Make the content more concise and punchy' },
  { label: 'Longer', instruction: 'Add more depth and detail to the content' },
  { label: 'More Casual', instruction: 'Make the tone more conversational and relaxed' },
  { label: 'More Formal', instruction: 'Increase formality and professionalism' },
  { label: 'Add Data', instruction: 'Include more statistics and evidence' },
  { label: 'More Story', instruction: 'Add more narrative elements and examples' },
]

export function Step7GenerateContent({
  wizardData,
  updateWizardData,
  prevStep
}: Step7Props) {
  const router = useRouter()
  const [isGenerating, setIsGenerating] = useState(false)
  const [content, setContent] = useState<any | null>(wizardData.content)
  const [copied, setCopied] = useState(false)
  const [isRefining, setIsRefining] = useState(false)
  const [refiningPreset, setRefiningPreset] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [currentVersion, setCurrentVersion] = useState(1)
  const [allVersions, setAllVersions] = useState<any[]>([])
  const [showVersionComparison, setShowVersionComparison] = useState(false)

  useEffect(() => {
    if (!content && !isGenerating && wizardData.runId) {
      generateContent()
    }
  }, [])

  const fetchAllVersions = async () => {
    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('content_outputs')
        .select('*')
        .eq('run_id', wizardData.runId)
        .order('version_number', { ascending: true })

      if (error) throw error
      setAllVersions(data || [])
    } catch (error) {
      console.error('Error fetching versions:', error)
    }
  }

  const generateContent = async () => {
    setIsGenerating(true)
    setError(null)

    try {
      const runId = wizardData.runId

      if (!runId) {
        throw new Error('No run ID found. Please go back and try again.')
      }

      // Call the non-streaming API
      const response = await fetch(`/api/runs/${runId}/content`, {
        method: 'POST'
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || 'Failed to generate content')
      }

      const result = await response.json()

      if (!result.success || !result.data) {
        throw new Error('No content generated. Please try again.')
      }

      // API already saved to content_outputs and updated run status
      const contentData = result.data

      // Handle infographic response
      if (contentData.infographic_image) {
        setContent({ infographic_image: contentData.infographic_image })
      } else {
        setContent(contentData)
      }
      setCurrentVersion(1)
      updateWizardData({ content: contentData })

      // Fetch all versions
      await fetchAllVersions()

      // Trigger n8n webhook for image generation (carousel/graphic formats, NOT infographic)
      if (wizardData.storyboard?.graphic_structure && wizardData.format?.spec_name !== 'Infographic') {
        console.log('[Step7] Triggering n8n webhook for runId:', runId)
        const webhookResult = await triggerGraphicGenerationWebhook({
          runId: runId,
          newsId: wizardData.article?.news_id || '',
          newsTitle: wizardData.article?.title || '',
          formatSpecName: wizardData.format?.spec_name || '',
          storyboard: wizardData.storyboard.graphic_structure,
          narrativeStrategy: wizardData.storyboard.narrative_strategy || [],
          triggeredAt: new Date().toISOString()
        })

        if (webhookResult.success && webhookResult.images.length > 0) {
          console.log('[Step7] Received', webhookResult.images.length, 'images from n8n')
          updateWizardData({ generatedImages: webhookResult.images })
        } else if (webhookResult.error) {
          console.error('[Step7] Webhook error:', webhookResult.error)
        }
      }
    } catch (error: any) {
      console.error('Error generating content:', error)
      setError(error.message || 'Failed to generate content. Please try again.')
    } finally {
      setIsGenerating(false)
    }
  }

  const handleRefine = async (preset: typeof REFINEMENT_PRESETS[0]) => {
    setIsRefining(true)
    setRefiningPreset(preset.label)
    setError(null)

    try {
      const runId = wizardData.runId

      if (!runId) {
        throw new Error('No run ID found. Please go back and try again.')
      }

      const response = await fetch(`/api/runs/${runId}/content/refine`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instruction: preset.instruction
        })
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || 'Failed to refine content')
      }

      const result = await response.json()

      if (!result.success || !result.data) {
        throw new Error('No refined content generated. Please try again.')
      }

      const refinedContent = result.data
      const newVersion = result.version

      // Handle infographic refinement response
      if (refinedContent.infographic_image) {
        setContent({ infographic_image: refinedContent.infographic_image })
      } else {
        setContent(refinedContent)
      }
      setCurrentVersion(newVersion)
      updateWizardData({ content: refinedContent })

      // Refresh all versions
      await fetchAllVersions()
    } catch (error: any) {
      console.error('Error refining content:', error)
      setError(error.message || 'Failed to refine content. Please try again.')
    } finally {
      setIsRefining(false)
      setRefiningPreset(null)
    }
  }

  const handleCopy = async () => {
    if (!content) return

    // Handle different content types
    let textToCopy: string
    if (content.infographic_image) {
      textToCopy = content.infographic_image.image_url
    } else if (content.carousel_structure || content.carousel_copy) {
      textToCopy = JSON.stringify({
        carousel_structure: content.carousel_structure,
        carousel_copy: content.carousel_copy
      }, null, 2)
    } else {
      textToCopy = content.body || JSON.stringify(content, null, 2)
    }

    await navigator.clipboard.writeText(textToCopy)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleSaveAndExit = () => {
    router.push('/dashboard/history')
  }

  const handleCreateAnother = () => {
    router.push('/dashboard/create')
    router.refresh()
  }

  const handleRegenerate = () => {
    setContent(null)
    setError(null)
    generateContent()
  }

  const handleDownloadInfographic = () => {
    if (!content?.infographic_image?.image_url) return
    const link = document.createElement('a')
    link.href = content.infographic_image.image_url
    link.download = `infographic-v${currentVersion}.png`
    link.target = '_blank'
    link.click()
  }

  const isInfographicFormat = wizardData.format?.spec_name === 'Infographic'

  const handleVersionSwitch = (versionNumber: number) => {
    const version = allVersions.find(v => v.version_number === versionNumber)
    if (version) {
      // Handle infographic, carousel, and regular content
      if (version.infographic_image) {
        setContent({ infographic_image: version.infographic_image })
      } else if (version.carousel_structure || version.carousel_copy) {
        setContent({
          carousel_structure: version.carousel_structure,
          carousel_copy: version.carousel_copy
        })
      } else {
        setContent(version.content)
      }
      setCurrentVersion(versionNumber)
    }
  }

  const handleMakeCurrentVersion = async (versionNumber: number) => {
    try {
      const supabase = createClient()

      // Mark all as not current
      await supabase
        .from('content_outputs')
        .update({ is_current: false })
        .eq('run_id', wizardData.runId)

      // Mark selected version as current
      const { error } = await supabase
        .from('content_outputs')
        .update({ is_current: true })
        .eq('run_id', wizardData.runId)
        .eq('version_number', versionNumber)

      if (error) throw error

      await fetchAllVersions()
      handleVersionSwitch(versionNumber)
    } catch (error) {
      console.error('Error updating current version:', error)
      alert('Failed to update current version. Please try again.')
    }
  }

  return (
    <div className="p-8">
      <div className="mb-6">
        <h3 className="text-lg font-bold text-neutral-900 mb-2">
          Generated Content
        </h3>
        <p className="text-neutral-600">
          Your final content is ready. Copy it to your clipboard or refine further.
        </p>
      </div>

      {/* Error State */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-6 mb-6">
          <div className="flex items-start gap-3">
            <svg className="w-6 h-6 text-red-600 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div className="flex-1">
              <p className="font-semibold text-red-900 mb-1">Generation Failed</p>
              <p className="text-sm text-red-700">{error}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={handleRegenerate}
                className="mt-3"
              >
                Try Again
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Generating State */}
      {isGenerating && (
        <div className="flex flex-col items-center justify-center py-20">
          <svg className="animate-spin h-16 w-16 text-brand mb-6" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
          <p className="text-xl font-bold text-neutral-900 mb-3">
            {isInfographicFormat ? 'Generating Your Infographic...' : 'Generating Your Content...'}
          </p>
          <p className="text-neutral-600 text-center max-w-md">
            {isInfographicFormat
              ? 'AI is creating your infographic image based on the approved storyboard. This may take 30-90 seconds.'
              : 'AI is crafting your content using your House Lens, selected angle, and narrative style. This may take 30-60 seconds.'}
          </p>
        </div>
      )}

      {/* Content Display */}
      {!isGenerating && content && !error && (
        <>
          {/* Metadata Bar */}
          {content.metadata && (
            <div className="bg-brand/5 rounded-xl p-4 border border-brand/20 mb-6 flex items-center justify-between">
              <div className="flex items-center gap-6 text-sm">
                {content.metadata.word_count && (
                  <div className="flex items-center gap-2">
                    <svg className="w-4 h-4 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                    <span className="font-semibold text-neutral-700">{content.metadata.word_count} words</span>
                  </div>
                )}
                {content.metadata.reading_time && (
                  <div className="flex items-center gap-2">
                    <svg className="w-4 h-4 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span className="font-semibold text-neutral-700">{content.metadata.reading_time} read</span>
                  </div>
                )}
                {content.metadata.format && (
                  <div className="flex items-center gap-2">
                    <svg className="w-4 h-4 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
                    </svg>
                    <span className="font-semibold text-neutral-700">{content.metadata.format}</span>
                  </div>
                )}
              </div>

              <Button
                variant="primary"
                size="sm"
                onClick={handleCopy}
                className="flex-shrink-0"
              >
                {copied ? (
                  <>
                    <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                    </svg>
                    Copied!
                  </>
                ) : (
                  <>
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
                    </svg>
                    Copy to Clipboard
                  </>
                )}
              </Button>
            </div>
          )}

          {/* Infographic Display */}
          {content.infographic_image && (
            <div className="space-y-4 mb-6">
              <div className="bg-gradient-to-br from-purple-50 to-purple-100 rounded-xl p-4 border border-purple-200">
                <div className="flex items-center gap-2 mb-1">
                  <svg className="w-5 h-5 text-purple-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  <h4 className="font-bold text-neutral-900">Infographic</h4>
                  <span className="text-xs bg-purple-200 text-purple-700 px-2 py-0.5 rounded-full font-semibold">
                    1080 x 1920
                  </span>
                </div>
                <p className="text-sm text-neutral-600">
                  AI-generated infographic ready for Instagram Story.
                </p>
              </div>

              <div className="flex justify-center">
                <div className="relative group max-w-sm w-full rounded-xl overflow-hidden border border-neutral-200 bg-white shadow-sm">
                  <img
                    src={content.infographic_image.image_url}
                    alt="Generated infographic"
                    className="w-full h-auto"
                    style={{ aspectRatio: '9/16' }}
                  />
                  <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={handleDownloadInfographic}
                    >
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                      </svg>
                      Download
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => window.open(content.infographic_image.image_url, '_blank')}
                      className="bg-white/90"
                    >
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                      </svg>
                      Full Size
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Carousel Content Display */}
          {(content.carousel_structure || content.carousel_copy) && (
            <div className="space-y-6 mb-6">
              <div className="bg-gradient-to-br from-brand/5 to-brand/10 rounded-xl p-4 border border-brand/20">
                <div className="flex items-center gap-2 mb-3">
                  <svg className="w-5 h-5 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  <h4 className="font-bold text-neutral-900">Carousel Output</h4>
                  <span className="text-xs bg-brand/20 text-brand px-2 py-0.5 rounded-full font-semibold">
                    {content.carousel_structure?.total_slides || content.carousel_copy?.slides?.length || 0} slides
                  </span>
                </div>
                <p className="text-sm text-neutral-600">
                  Structured carousel content ready for image generation via n8n.
                </p>
              </div>

              {content.carousel_structure && (
                <div className="bg-neutral-50 rounded-xl p-4 border border-neutral-200">
                  <div className="flex items-center justify-between mb-3">
                    <h4 className="font-bold text-neutral-900">Carousel Structure</h4>
                    <span className="text-xs text-neutral-500">
                      {content.carousel_structure.news_category} • {content.carousel_structure.tone}
                    </span>
                  </div>
                  <pre className="text-sm text-neutral-700 overflow-x-auto whitespace-pre-wrap bg-white rounded-lg p-4 border border-neutral-100 max-h-96 overflow-y-auto">
                    {JSON.stringify(content.carousel_structure, null, 2)}
                  </pre>
                </div>
              )}

              {content.carousel_copy && (
                <div className="bg-neutral-50 rounded-xl p-4 border border-neutral-200">
                  <div className="flex items-center justify-between mb-3">
                    <h4 className="font-bold text-neutral-900">Slide Copy</h4>
                    {content.carousel_copy.story_summary && (
                      <span className="text-xs text-neutral-500 max-w-xs truncate">
                        {content.carousel_copy.story_summary}
                      </span>
                    )}
                  </div>
                  <pre className="text-sm text-neutral-700 overflow-x-auto whitespace-pre-wrap bg-white rounded-lg p-4 border border-neutral-100 max-h-96 overflow-y-auto">
                    {JSON.stringify(content.carousel_copy, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          )}

          {/* Regular Content Display (non-carousel, non-infographic) */}
          {!content.carousel_structure && !content.carousel_copy && !content.infographic_image && (
            <div className="bg-white/60 rounded-xl p-8 border border-neutral-200 mb-6">
              {content.title && (
                <h2 className="text-2xl font-bold text-neutral-900 mb-6">
                  {content.title}
                </h2>
              )}
              <div className="prose prose-neutral max-w-none">
                <div className="whitespace-pre-wrap text-neutral-700 leading-relaxed">
                  {content.body || JSON.stringify(content, null, 2)}
                </div>
              </div>
            </div>
          )}

          {/* Generated Images Gallery */}
          {wizardData.generatedImages && wizardData.generatedImages.length > 0 && (
            <div className="mb-6">
              <div className="flex items-center justify-between mb-4">
                <h4 className="text-lg font-bold text-neutral-900">
                  Generated Images ({wizardData.generatedImages.length})
                </h4>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    wizardData.generatedImages?.forEach((url, index) => {
                      const link = document.createElement('a')
                      link.href = url
                      link.download = `slide-${index + 1}.png`
                      link.click()
                    })
                  }}
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  Download All
                </Button>
              </div>
              <div className={`grid gap-4 ${
                wizardData.generatedImages.length === 1
                  ? 'grid-cols-1 max-w-md mx-auto'
                  : wizardData.generatedImages.length === 2
                    ? 'grid-cols-2'
                    : 'grid-cols-2 lg:grid-cols-3'
              }`}>
                {wizardData.generatedImages.map((imageUrl, index) => (
                  <div
                    key={index}
                    className="relative group rounded-xl overflow-hidden border border-neutral-200 bg-white shadow-sm"
                  >
                    <img
                      src={imageUrl}
                      alt={`Generated slide ${index + 1}`}
                      className="w-full h-auto"
                    />
                    <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => {
                          const link = document.createElement('a')
                          link.href = imageUrl
                          link.download = `slide-${index + 1}.png`
                          link.click()
                        }}
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                        </svg>
                        Download
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => window.open(imageUrl, '_blank')}
                        className="bg-white/90"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                        </svg>
                        Full Size
                      </Button>
                    </div>
                    <div className="absolute bottom-2 left-2 bg-black/70 text-white text-xs px-2 py-1 rounded">
                      Slide {index + 1}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Version Controls */}
          {allVersions.length > 1 && (
            <div className="mb-6 p-4 bg-neutral-50 rounded-xl border border-neutral-200">
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-sm font-bold text-neutral-900">
                  Version {currentVersion} of {allVersions.length}
                </h4>
                <button
                  onClick={() => setShowVersionComparison(!showVersionComparison)}
                  className="text-xs text-brand hover:text-brand/80 font-semibold"
                >
                  {showVersionComparison ? 'Hide' : 'Compare'} Versions
                </button>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleVersionSwitch(currentVersion - 1)}
                  disabled={currentVersion === 1}
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                  </svg>
                  Previous
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleVersionSwitch(currentVersion + 1)}
                  disabled={currentVersion === allVersions.length}
                >
                  Next
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </Button>
                {!allVersions.find(v => v.version_number === currentVersion)?.is_current && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => handleMakeCurrentVersion(currentVersion)}
                    className="ml-auto"
                  >
                    Make Current
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Refinement Presets */}
          {isInfographicFormat ? (
            <div className="mb-8">
              <h4 className="text-sm font-bold text-neutral-900 mb-4">
                Refine Infographic
                {isRefining && <span className="ml-2 text-brand">(Regenerating...)</span>}
              </h4>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                {[
                  { label: 'Bolder Colors', instruction: 'Use more vibrant, bold colors with higher contrast' },
                  { label: 'Simpler Layout', instruction: 'Simplify the layout with fewer visual elements and more whitespace' },
                  { label: 'More Detail', instruction: 'Add more data points, icons, and visual detail to the infographic' },
                ].map((preset) => {
                  const isThisRefining = refiningPreset === preset.label
                  return (
                    <Button
                      key={preset.label}
                      variant="outline"
                      size="sm"
                      onClick={() => handleRefine(preset)}
                      disabled={isRefining}
                      className="justify-start"
                    >
                      {isThisRefining ? (
                        <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                        </svg>
                      ) : (
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                      )}
                      {preset.label}
                    </Button>
                  )
                })}
              </div>
              <p className="text-xs text-neutral-500 mt-3">
                Each refinement regenerates the infographic as a new version.
              </p>
            </div>
          ) : (
            <div className="mb-8">
              <h4 className="text-sm font-bold text-neutral-900 mb-4">
                Quick Refinements
                {isRefining && <span className="ml-2 text-brand">(Refining...)</span>}
              </h4>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                {REFINEMENT_PRESETS.map((preset) => {
                  const isThisRefining = refiningPreset === preset.label
                  return (
                    <Button
                      key={preset.label}
                      variant="outline"
                      size="sm"
                      onClick={() => handleRefine(preset)}
                      disabled={isRefining}
                      className="justify-start"
                    >
                      {isThisRefining ? (
                        <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                        </svg>
                      ) : (
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                      )}
                      {preset.label}
                    </Button>
                  )
                })}
              </div>
              <p className="text-xs text-neutral-500 mt-3">
                Each refinement creates a new version. You can switch between versions and compare them.
              </p>
            </div>
          )}

          {/* Version Comparison */}
          {showVersionComparison && allVersions.length > 1 && (
            <div className="mb-8 p-6 bg-white/80 rounded-xl border border-neutral-200">
              <h4 className="text-sm font-bold text-neutral-900 mb-4">Version Comparison</h4>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {allVersions.map((version) => (
                  <div
                    key={version.version_number}
                    className={`p-4 rounded-lg border-2 transition-all cursor-pointer ${
                      version.version_number === currentVersion
                        ? 'bg-brand/5 border-brand'
                        : 'bg-neutral-50 border-neutral-200 hover:border-brand/50'
                    }`}
                    onClick={() => handleVersionSwitch(version.version_number)}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-semibold text-neutral-900">
                        Version {version.version_number}
                      </span>
                      {version.is_current && (
                        <span className="px-2 py-0.5 bg-brand text-white rounded text-xs font-semibold">
                          Current
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-neutral-600 mb-3">
                      {new Date(version.created_at).toLocaleString()}
                    </div>
                    <div className="text-sm text-neutral-700 line-clamp-3">
                      {version.infographic_image ? (
                        <img
                          src={version.infographic_image.image_url}
                          alt={`Infographic V${version.version_number}`}
                          className="w-full max-w-[120px] h-auto rounded border border-neutral-200"
                        />
                      ) : (
                        <>
                          {version.carousel_copy?.story_summary ||
                           version.content?.body?.substring(0, 150) ||
                           (version.carousel_structure ? `Carousel with ${version.carousel_structure.total_slides} slides` : 'No preview available')}
                          {!version.carousel_copy?.story_summary && version.content?.body && '...'}
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Regenerate Button */}
          <div className="mb-8 text-center">
            <Button variant="ghost" size="sm" onClick={handleRegenerate}>
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Regenerate Content
            </Button>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-4">
            <Button
              variant="primary"
              size="lg"
              onClick={handleSaveAndExit}
              className="flex-1"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
              Save & View in History
            </Button>
            <Button
              variant="outline"
              size="lg"
              onClick={handleCreateAnother}
              className="flex-1"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
              </svg>
              Create Another
            </Button>
            <Button
              variant="ghost"
              size="lg"
              onClick={prevStep}
            >
              Back
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
