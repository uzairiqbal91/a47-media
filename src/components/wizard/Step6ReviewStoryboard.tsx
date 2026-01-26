'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/Button'
import type { WizardData } from './ContentWizard'

interface Step6Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  nextStep: () => void
  prevStep: () => void
}

export function Step6ReviewStoryboard({
  wizardData,
  updateWizardData,
  nextStep,
  prevStep
}: Step6Props) {
  const [isGenerating, setIsGenerating] = useState(false)
  const [storyboard, setStoryboard] = useState<any | null>(wizardData.storyboard)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!storyboard && !isGenerating && wizardData.runId) {
      generateStoryboard()
    }
  }, [])

  const generateStoryboard = async () => {
    setIsGenerating(true)
    setError(null)

    try {
      const runId = wizardData.runId

      if (!runId) {
        throw new Error('No run ID found. Please go back and try again.')
      }

      // Call the streaming API
      const response = await fetch(`/api/runs/${runId}/storyboard`, {
        method: 'POST'
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || 'Failed to generate storyboard')
      }

      const reader = response.body?.getReader()
      if (!reader) {
        throw new Error('No response stream available')
      }

      const decoder = new TextDecoder()
      let generatedStoryboard: any = null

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
                generatedStoryboard = parsed.data
              }
            } catch (e) {
              console.error('Error parsing SSE data:', e)
            }
          }
        }
      }

      if (!generatedStoryboard) {
        throw new Error('No storyboard generated. Please try again.')
      }

      // Store storyboard as artifact
      const supabase = createClient()
      await supabase
        .from('artifacts')
        .insert({
          run_id: runId,
          artifact_type: 'storyboard',
          content: generatedStoryboard
        })

      setStoryboard(generatedStoryboard)
      updateWizardData({ storyboard: generatedStoryboard })
    } catch (error: any) {
      console.error('Error generating storyboard:', error)
      setError(error.message || 'Failed to generate storyboard. Please try again.')
    } finally {
      setIsGenerating(false)
    }
  }

  const handleContinue = async () => {
    try {
      // Update run with status='complete' and completed_at
      const supabase = createClient()
      await supabase
        .from('runs')
        .update({
          status: 'complete',
          completed_at: new Date().toISOString()
        })
        .eq('id', wizardData.runId)

      nextStep()
    } catch (error) {
      console.error('Error updating run:', error)
      alert('Failed to approve storyboard. Please try again.')
    }
  }

  const handleRegenerate = () => {
    setStoryboard(null)
    setError(null)
    generateStoryboard()
  }

  return (
    <div className="p-8">
      <div className="mb-6">
        <h3 className="text-lg font-bold text-neutral-900 mb-2">
          Review Content Storyboard
        </h3>
        <p className="text-neutral-600">
          Preview the structure and flow of your content before final generation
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
          <svg className="animate-spin h-12 w-12 text-brand mb-4" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
          <p className="text-lg font-semibold text-neutral-900 mb-2">
            Creating Content Storyboard...
          </p>
          <p className="text-sm text-neutral-600">
            AI is structuring your narrative with the selected angle and style
          </p>
        </div>
      )}

      {/* Storyboard Display */}
      {!isGenerating && storyboard && !error && (
        <>
          {/* Summary */}
          <div className="bg-brand/5 rounded-xl p-6 border border-brand/20 mb-6">
            <div className="grid grid-cols-2 gap-6 text-sm">
              <div>
                <p className="text-xs font-semibold text-brand mb-2">Angle:</p>
                <p className="font-bold text-neutral-900">
                  {wizardData.angles?.[wizardData.selectedAngle!]?.angle_title || wizardData.angles?.[wizardData.selectedAngle!]?.title}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-brand mb-2">Style:</p>
                <p className="font-bold text-neutral-900">
                  {wizardData.styles?.[wizardData.selectedStyle!]?.story_style || wizardData.styles?.[wizardData.selectedStyle!]?.name}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-brand mb-2">Format:</p>
                <p className="font-bold text-neutral-900">
                  {wizardData.format?.spec_name}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-brand mb-2">Word Count:</p>
                <p className="font-bold text-neutral-900">
                  {storyboard.generation_meta?.word_count_min || 500}+ words
                </p>
              </div>
            </div>
          </div>

          {/* Storyboard Content */}
          <div className="bg-white/60 rounded-xl p-8 border border-neutral-200 mb-6">
            <h4 className="text-lg font-bold text-neutral-900 mb-4">Storyboard Outline</h4>
            <div className="prose prose-neutral max-w-none">
              <div className="whitespace-pre-wrap text-neutral-700 leading-relaxed">
                {storyboard.storyboard_outline}
              </div>
            </div>
          </div>

          {/* Anchors Used */}
          {storyboard.anchors_used && storyboard.anchors_used.length > 0 && (
            <div className="bg-blue-50 rounded-xl p-6 border border-blue-200 mb-6">
              <h4 className="text-sm font-bold text-neutral-900 mb-3 flex items-center gap-2">
                <svg className="w-5 h-5 text-blue-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                Source References
              </h4>
              <div className="space-y-2">
                {storyboard.anchors_used.slice(0, 5).map((anchor: any, index: number) => (
                  <div key={index} className="text-sm">
                    <p className="font-semibold text-blue-900">"{anchor.anchor}"</p>
                    <p className="text-blue-700 text-xs mt-1">{anchor.used_for}</p>
                  </div>
                ))}
                {storyboard.anchors_used.length > 5 && (
                  <p className="text-xs text-blue-600 mt-2">+ {storyboard.anchors_used.length - 5} more references</p>
                )}
              </div>
            </div>
          )}

          {/* Quality Checks */}
          {storyboard.quality_checks && (
            <div className="bg-neutral-50 rounded-xl p-6 border border-neutral-200 mb-6">
              <h4 className="text-sm font-bold text-neutral-900 mb-3">Quality Checks</h4>
              <div className="grid grid-cols-2 gap-4 text-sm">
                {Object.entries(storyboard.quality_checks).map(([key, value]: [string, any]) => (
                  <div key={key}>
                    <p className="font-semibold text-neutral-600 text-xs mb-1">
                      {key.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}
                    </p>
                    <p className="text-neutral-800">{value}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Regenerate Button */}
          <div className="mb-6 text-center">
            <Button variant="ghost" size="sm" onClick={handleRegenerate}>
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Regenerate Storyboard
            </Button>
          </div>
        </>
      )}

      {/* Navigation Buttons */}
      <div className="flex items-center justify-between pt-6 border-t border-neutral-200">
        <Button variant="ghost" size="lg" onClick={prevStep}>
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back
        </Button>
        <Button
          variant="primary"
          size="lg"
          onClick={handleContinue}
          disabled={!storyboard || isGenerating}
        >
          Approve & Generate Content
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </Button>
      </div>
    </div>
  )
}
