'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/Button'
import type { WizardData } from './ContentWizard'

interface Step5Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  nextStep: () => void
  prevStep: () => void
}

export function Step5SelectStyle({
  wizardData,
  updateWizardData,
  nextStep,
  prevStep
}: Step5Props) {
  const [isGenerating, setIsGenerating] = useState(false)
  const [styles, setStyles] = useState<any[] | null>(wizardData.styles)
  const [selectedStyleIndex, setSelectedStyleIndex] = useState<number | null>(
    wizardData.selectedStyle
  )
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!styles && !isGenerating && wizardData.runId) {
      generateStyles()
    }
  }, [])

  const generateStyles = async () => {
    setIsGenerating(true)
    setError(null)

    try {
      const runId = wizardData.runId

      if (!runId) {
        throw new Error('No run ID found. Please go back and try again.')
      }

      // Call the streaming API
      const response = await fetch(`/api/runs/${runId}/styles`, {
        method: 'POST'
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || 'Failed to generate styles')
      }

      const reader = response.body?.getReader()
      if (!reader) {
        throw new Error('No response stream available')
      }

      const decoder = new TextDecoder()
      let generatedStyles: any = null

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
                generatedStyles = parsed.data
              }
            } catch (e) {
              console.error('Error parsing SSE data:', e)
            }
          }
        }
      }

      if (!generatedStyles) {
        throw new Error('No styles generated. Please try again.')
      }

      // Extract the story_style_options array from the response
      const styleOptions = generatedStyles.story_style_options || []

      if (styleOptions.length === 0) {
        throw new Error('No styles were generated. Please try again.')
      }

      // Store styles as artifact in database
      const supabase = createClient()
      await supabase
        .from('artifacts')
        .insert({
          run_id: runId,
          artifact_type: 'styles',
          content: generatedStyles
        })

      setStyles(styleOptions)
      updateWizardData({ styles: styleOptions })

      // Auto-select the recommended style if present
      const recommendedIndex = styleOptions.findIndex((style: any) => style.is_recommended)
      if (recommendedIndex !== -1) {
        setSelectedStyleIndex(recommendedIndex)
      }
    } catch (error: any) {
      console.error('Error generating styles:', error)
      setError(error.message || 'Failed to generate styles. Please try again.')
    } finally {
      setIsGenerating(false)
    }
  }

  const handleSelectStyle = (index: number) => {
    setSelectedStyleIndex(index)
  }

  const handleContinue = async () => {
    if (selectedStyleIndex === null) return

    try {
      // Update run with selected style
      const supabase = createClient()
      await supabase
        .from('runs')
        .update({ selected_style_index: selectedStyleIndex })
        .eq('id', wizardData.runId)

      updateWizardData({
        selectedStyle: selectedStyleIndex,
        styles: styles
      })
      nextStep()
    } catch (error) {
      console.error('Error updating run:', error)
      alert('Failed to save selection. Please try again.')
    }
  }

  const handleRegenerate = () => {
    setStyles(null)
    setSelectedStyleIndex(null)
    setError(null)
    generateStyles()
  }

  return (
    <div className="p-8">
      <div className="mb-6">
        <h3 className="text-lg font-bold text-neutral-900 mb-2">
          Select Narrative Style
        </h3>
        <p className="text-neutral-600">
          Choose how you want to tell this story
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
            Generating Style Recommendations...
          </p>
          <p className="text-sm text-neutral-600">
            AI is tailoring narrative approaches to your selected angle
          </p>
        </div>
      )}

      {/* Styles List */}
      {!isGenerating && styles && styles.length > 0 && !error && (
        <>
          <div className="space-y-4 mb-8">
            {styles.map((style, index) => {
              const isSelected = selectedStyleIndex === index
              const isRecommended = style.is_recommended

              return (
                <button
                  key={index}
                  onClick={() => handleSelectStyle(index)}
                  className={`
                    w-full text-left p-6 rounded-xl border-2 transition-all
                    ${isSelected
                      ? 'border-brand bg-brand/5 shadow-lg'
                      : 'border-neutral-200 hover:border-neutral-300 bg-white/60'
                    }
                  `}
                >
                  <div className="flex items-start gap-4">
                    {/* Selection Indicator */}
                    <div className="flex-shrink-0 mt-1">
                      {isSelected ? (
                        <div className="w-6 h-6 rounded-full bg-brand flex items-center justify-center">
                          <svg className="w-4 h-4 text-white" fill="currentColor" viewBox="0 0 20 20">
                            <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                          </svg>
                        </div>
                      ) : (
                        <div className="w-6 h-6 rounded-full border-2 border-neutral-300" />
                      )}
                    </div>

                    {/* Content */}
                    <div className="flex-1">
                      <div className="flex items-start justify-between mb-2">
                        <h4 className="text-lg font-bold text-neutral-900">
                          {style.story_style || style.name}
                        </h4>
                        <div className="flex items-center gap-2">
                          {isRecommended && (
                            <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-semibold bg-green-50 text-green-600">
                              Recommended
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Optimizes For */}
                      {style.optimizes_for && style.optimizes_for.length > 0 && (
                        <div className="flex items-center gap-2 mb-3">
                          <span className="text-xs font-semibold text-neutral-500">Optimizes for:</span>
                          {style.optimizes_for.map((opt: string, i: number) => (
                            <span key={i} className="inline-flex items-center px-2 py-1 rounded text-xs font-semibold bg-purple-50 text-purple-600">
                              {opt}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Why This Fits */}
                      {style.why_this_fits && (
                        <div className="mb-3">
                          <p className="text-xs font-semibold text-neutral-500 mb-2">Why this fits:</p>
                          <div className="space-y-1 text-sm text-neutral-700">
                            {style.why_this_fits.angle_fit && (
                              <p><span className="font-semibold">Angle:</span> {style.why_this_fits.angle_fit}</p>
                            )}
                            {style.why_this_fits.creator_fit && (
                              <p><span className="font-semibold">Creator:</span> {style.why_this_fits.creator_fit}</p>
                            )}
                            {style.why_this_fits.format_fit && (
                              <p><span className="font-semibold">Format:</span> {style.why_this_fits.format_fit}</p>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Opening Line */}
                      {style.micro_opening_line && (
                        <div className="bg-neutral-50 rounded-lg p-3 border border-neutral-200 mb-3">
                          <p className="text-xs font-semibold text-neutral-500 mb-1">
                            Opening line:
                          </p>
                          <p className="text-sm text-neutral-700 italic">
                            "{style.micro_opening_line}"
                          </p>
                        </div>
                      )}

                      {/* Execution Notes */}
                      {style.execution_notes && style.execution_notes.length > 0 && (
                        <div className="bg-neutral-50 rounded-lg p-3 border border-neutral-200">
                          <p className="text-xs font-semibold text-neutral-500 mb-2">
                            Execution notes:
                          </p>
                          <ul className="space-y-1">
                            {style.execution_notes.map((note: string, i: number) => (
                              <li key={i} className="text-sm text-neutral-600 flex items-start gap-2">
                                <span className="text-brand mt-1">•</span>
                                <span>{note}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>

          {/* Regenerate Button */}
          <div className="mb-6 text-center">
            <Button variant="ghost" size="sm" onClick={handleRegenerate}>
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Generate Different Styles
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
          disabled={selectedStyleIndex === null || isGenerating}
        >
          Continue
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </Button>
      </div>
    </div>
  )
}
