'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/Button'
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
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!content && !isGenerating && wizardData.runId) {
      generateContent()
    }
  }, [])

  const generateContent = async () => {
    setIsGenerating(true)
    setError(null)

    try {
      const runId = wizardData.runId

      if (!runId) {
        throw new Error('No run ID found. Please go back and try again.')
      }

      // Call the streaming API
      const response = await fetch(`/api/runs/${runId}/content`, {
        method: 'POST'
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || 'Failed to generate content')
      }

      const reader = response.body?.getReader()
      if (!reader) {
        throw new Error('No response stream available')
      }

      const decoder = new TextDecoder()
      let generatedContent: any = null

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        const chunk = decoder.decode(value)
        const lines = chunk.split('\n')

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const data = line.slice(6)

            if (data === '[DONE]') {
              continue
            }

            try {
              const parsed = JSON.parse(data)

              if (parsed.type === 'error') {
                throw new Error(parsed.error)
              }

              if (parsed.type === 'complete') {
                generatedContent = parsed.data
              }
            } catch (e) {
              console.error('Error parsing SSE data:', e)
            }
          }
        }
      }

      if (!generatedContent) {
        throw new Error('No content generated. Please try again.')
      }

      const contentData = generatedContent.content || generatedContent

      // Save as content output
      const supabase = createClient()
      const { data: contentOutput } = await supabase
        .from('content_outputs')
        .insert({
          run_id: runId,
          content: contentData,
          version_number: 1,
          is_current: true,
          status: 'completed'
        })
        .select()
        .single()

      setContent(contentData)
      updateWizardData({ content: contentData })
    } catch (error: any) {
      console.error('Error generating content:', error)
      setError(error.message || 'Failed to generate content. Please try again.')
    } finally {
      setIsGenerating(false)
    }
  }

  const handleRefine = async (preset: typeof REFINEMENT_PRESETS[0]) => {
    setIsRefining(true)

    try {
      // TODO: Call AI API to refine content based on preset
      alert(`Refinement with "${preset.label}" will be implemented in the next phase`)
    } catch (error) {
      console.error('Error refining content:', error)
    } finally {
      setIsRefining(false)
    }
  }

  const handleCopy = async () => {
    if (!content) return

    const textToCopy = content.body || JSON.stringify(content, null, 2)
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
            Generating Your Content...
          </p>
          <p className="text-neutral-600 text-center max-w-md">
            AI is crafting your content using your House Lens, selected angle, and narrative style.
            This may take 30-60 seconds.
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

          {/* Content Display */}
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

          {/* Refinement Presets */}
          <div className="mb-8">
            <h4 className="text-sm font-bold text-neutral-900 mb-4">Quick Refinements (Coming Soon)</h4>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {REFINEMENT_PRESETS.map((preset) => (
                <Button
                  key={preset.label}
                  variant="outline"
                  size="sm"
                  onClick={() => handleRefine(preset)}
                  disabled={isRefining}
                  className="justify-start"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                  {preset.label}
                </Button>
              ))}
            </div>
          </div>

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
