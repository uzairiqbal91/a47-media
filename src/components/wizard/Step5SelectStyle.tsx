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
  const [loadingStep, setLoadingStep] = useState(0)
  const [styles, setStyles] = useState<any[] | null>(wizardData.styles)
  const [selectedStyleIndex, setSelectedStyleIndex] = useState<number | null>(
    wizardData.selectedStyle
  )
  const [error, setError] = useState<string | null>(null)

  // Version navigation state
  const [currentVersionNumber, setCurrentVersionNumber] = useState(1)
  const [totalVersions, setTotalVersions] = useState(1)
  const [allVersions, setAllVersions] = useState<any[]>([])
  const [isLoadingVersions, setIsLoadingVersions] = useState(false)

  useEffect(() => {
    if (!styles && !isGenerating && wizardData.runId) {
      generateStyles()
    }
  }, [])

  // Fetch all versions when runId is available
  useEffect(() => {
    if (wizardData.runId && !isGenerating) {
      fetchAllVersions()
    }
  }, [wizardData.runId, isGenerating])

  const fetchAllVersions = async () => {
    if (!wizardData.runId) return

    setIsLoadingVersions(true)
    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('artifacts')
        .select('id, version_number, content, is_active, created_at')
        .eq('run_id', wizardData.runId)
        .eq('artifact_type', 'styles')
        .order('version_number', { ascending: true })

      if (error) throw error

      if (data && data.length > 0) {
        setAllVersions(data)
        setTotalVersions(data.length)

        // Find active version
        const activeVersion = data.find(v => v.is_active)
        if (activeVersion) {
          setCurrentVersionNumber(activeVersion.version_number)
          // Load active version's styles
          const styleOptions = activeVersion.content.story_style_options || []
          setStyles(styleOptions)
        }
      }
    } catch (error) {
      console.error('Error fetching versions:', error)
    } finally {
      setIsLoadingVersions(false)
    }
  }

  const loadVersion = (versionNumber: number) => {
    const version = allVersions.find(v => v.version_number === versionNumber)
    if (version) {
      const styleOptions = version.content.story_style_options || []
      setStyles(styleOptions)
      setCurrentVersionNumber(versionNumber)
      // Reset selection for new version
      setSelectedStyleIndex(null)
    }
  }

  const handlePreviousVersion = () => {
    if (currentVersionNumber > 1) {
      loadVersion(currentVersionNumber - 1)
    }
  }

  const handleNextVersion = () => {
    if (currentVersionNumber < totalVersions) {
      loadVersion(currentVersionNumber + 1)
    }
  }

  const handleSwitchVersion = async () => {
    try {
      const supabase = createClient()

      // Mark all versions as inactive
      await supabase
        .from('artifacts')
        .update({ is_active: false, superseded_at: new Date().toISOString() })
        .eq('run_id', wizardData.runId)
        .eq('artifact_type', 'styles')

      // Mark selected version as active
      await supabase
        .from('artifacts')
        .update({ is_active: true, superseded_at: null })
        .eq('run_id', wizardData.runId)
        .eq('artifact_type', 'styles')
        .eq('version_number', currentVersionNumber)

      // Refresh versions
      await fetchAllVersions()
    } catch (error) {
      console.error('Error switching version:', error)
      alert('Failed to switch version. Please try again.')
    }
  }

  const generateStyles = async () => {
    setIsGenerating(true)
    setError(null)
    setLoadingStep(0)

    // Simulated progress steps for better UX
    const progressInterval = setInterval(() => {
      setLoadingStep(prev => {
        if (prev >= 4) {
          clearInterval(progressInterval)
          return 4
        }
        return prev + 1
      })
    }, 2500) // Update every 2.5 seconds

    try {
      const runId = wizardData.runId

      if (!runId) {
        throw new Error('No run ID found. Please go back and try again.')
      }

      // Call the non-streaming API
      const response = await fetch(`/api/runs/${runId}/styles`, {
        method: 'POST'
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || 'Failed to generate styles')
      }

      const result = await response.json()

      if (!result.success || !result.data) {
        throw new Error('No styles generated. Please try again.')
      }

      // Extract the story_style_options array from the response
      const styleOptions = result.data.story_style_options || []

      if (styleOptions.length === 0) {
        throw new Error('No styles were generated. Please try again.')
      }

      // API already saved the artifact to database, just update local state
      setStyles(styleOptions)
      updateWizardData({ styles: styleOptions })

      // Auto-select the recommended style if present
      const recommendedIndex = styleOptions.findIndex((style: any) => style.is_recommended)
      if (recommendedIndex !== -1) {
        setSelectedStyleIndex(recommendedIndex)
      }

      // Refresh versions to show new version
      await fetchAllVersions()
    } catch (error: any) {
      console.error('Error generating styles:', error)
      setError(error.message || 'Failed to generate styles. Please try again.')
    } finally {
      clearInterval(progressInterval)
      setLoadingStep(0)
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
    generateStyles()
  }

  // Helper function to get fit score level
  const getFitLevel = (score: number): 'high' | 'medium' | 'low' => {
    if (score >= 85) return 'high'
    if (score >= 70) return 'medium'
    return 'low'
  }

  // Helper function to get fit level color
  const getFitColorClasses = (level: string) => {
    switch (level) {
      case 'high':
        return 'bg-green-50 border-green-200 text-green-900'
      case 'medium':
        return 'bg-yellow-50 border-yellow-200 text-yellow-900'
      default:
        return 'bg-neutral-50 border-neutral-200 text-neutral-700'
    }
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
          <svg className="animate-spin h-12 w-12 text-brand mb-6" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>

          {/* Progress Steps */}
          <div className="space-y-3 mb-4">
            <div className={`flex items-center gap-3 ${loadingStep >= 1 ? 'opacity-100' : 'opacity-30'}`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${loadingStep > 1 ? 'bg-green-500 text-white' : 'bg-brand text-white'}`}>
                {loadingStep > 1 ? '✓' : '1'}
              </div>
              <p className="text-sm font-medium text-neutral-800">Analyzing selected angle</p>
            </div>
            <div className={`flex items-center gap-3 ${loadingStep >= 2 ? 'opacity-100' : 'opacity-30'}`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${loadingStep > 2 ? 'bg-green-500 text-white' : loadingStep === 2 ? 'bg-brand text-white' : 'bg-neutral-300 text-neutral-600'}`}>
                {loadingStep > 2 ? '✓' : '2'}
              </div>
              <p className="text-sm font-medium text-neutral-800">Evaluating narrative styles</p>
            </div>
            <div className={`flex items-center gap-3 ${loadingStep >= 3 ? 'opacity-100' : 'opacity-30'}`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${loadingStep > 3 ? 'bg-green-500 text-white' : loadingStep === 3 ? 'bg-brand text-white' : 'bg-neutral-300 text-neutral-600'}`}>
                {loadingStep > 3 ? '✓' : '3'}
              </div>
              <p className="text-sm font-medium text-neutral-800">Scoring fit metrics</p>
            </div>
            <div className={`flex items-center gap-3 ${loadingStep >= 4 ? 'opacity-100' : 'opacity-30'}`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${loadingStep === 4 ? 'bg-brand text-white' : 'bg-neutral-300 text-neutral-600'}`}>
                4
              </div>
              <p className="text-sm font-medium text-neutral-800">Finalizing recommendations</p>
            </div>
          </div>

          <p className="text-sm text-neutral-500 mt-4">
            This usually takes 10-20 seconds
          </p>
        </div>
      )}

      {/* Styles List */}
      {!isGenerating && styles && styles.length > 0 && !error && (
        <>
          {/* Version Navigation Controls */}
          {totalVersions > 1 && (
            <div className="mb-6 flex items-center justify-between bg-neutral-50 border border-neutral-200 rounded-xl p-4">
              <button
                onClick={handlePreviousVersion}
                disabled={currentVersionNumber === 1}
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-neutral-700 hover:bg-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
                Previous
              </button>

              <div className="flex items-center gap-3">
                <div className="text-center">
                  <p className="text-sm font-semibold text-neutral-900">
                    Version {currentVersionNumber} of {totalVersions}
                  </p>
                  {allVersions.find(v => v.version_number === currentVersionNumber)?.is_active && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-green-50 text-green-700 border border-green-200 mt-1">
                      ✓ Active
                    </span>
                  )}
                </div>

                {!allVersions.find(v => v.version_number === currentVersionNumber)?.is_active && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleSwitchVersion}
                  >
                    Use This Version
                  </Button>
                )}
              </div>

              <button
                onClick={handleNextVersion}
                disabled={currentVersionNumber === totalVersions}
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-neutral-700 hover:bg-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                Next
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </div>
          )}

          <div className="space-y-4 mb-8">
            {styles.map((style, index) => {
              const isSelected = selectedStyleIndex === index
              const isRecommended = style.is_recommended

              // Get fit scores with fallback
              const fitScores = style.fit_scores || {}
              const angleFit = fitScores.angle_fit || 0
              const creatorFit = fitScores.creator_fit || 0
              const formatFit = fitScores.format_fit || 0

              const angleFitLevel = getFitLevel(angleFit)
              const creatorFitLevel = getFitLevel(creatorFit)
              const formatFitLevel = getFitLevel(formatFit)

              return (
                <button
                  key={index}
                  onClick={() => handleSelectStyle(index)}
                  className={`
                    w-full text-left rounded-xl transition-all
                    ${isSelected
                      ? 'p-6 border-3 border-brand bg-brand/5 shadow-lg'
                      : 'p-6 border-2 border-neutral-200 hover:border-neutral-300 bg-white/60'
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
                      {/* Header */}
                      <div className="flex items-start justify-between gap-3 mb-3">
                        <h4 className="text-lg font-bold text-neutral-900 flex-1">
                          {style.story_style || style.name}
                        </h4>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          {isRecommended && (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-gradient-to-r from-brand to-teal-600 text-white">
                              ⭐ Recommended
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Description */}
                      {style.description && (
                        <div className="mb-3">
                          {Array.isArray(style.description) ? (
                            <ul className="space-y-1">
                              {style.description.map((point: string, i: number) => (
                                <li key={i} className="text-sm text-neutral-700 flex items-start gap-2">
                                  <span className="text-brand mt-1 flex-shrink-0">•</span>
                                  <span>{point}</span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-neutral-700 leading-relaxed text-sm">
                              {style.description}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Fit Score Badges */}
                      {fitScores.angle_fit && (
                        <div className="flex flex-wrap gap-2 mb-3">
                          {/* Angle Fit */}
                          <div className={`
                            inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs
                            ${getFitColorClasses(angleFitLevel)}
                          `}>
                            <span className="font-bold">
                              {angleFitLevel === 'high' ? '🟢' :
                               angleFitLevel === 'medium' ? '🟡' : '⚪'}
                            </span>
                            <div>
                              <span className="font-semibold">Angle Fit: </span>
                              <span className="capitalize">{angleFitLevel}</span>
                            </div>
                          </div>

                          {/* Creator Fit */}
                          <div className={`
                            inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs
                            ${getFitColorClasses(creatorFitLevel)}
                          `}>
                            <span className="font-bold">
                              {creatorFitLevel === 'high' ? '✅' :
                               creatorFitLevel === 'medium' ? '⚠️' : '❓'}
                            </span>
                            <div>
                              <span className="font-semibold">Creator Fit: </span>
                              <span className="capitalize">{creatorFitLevel}</span>
                            </div>
                          </div>

                          {/* Format Fit */}
                          <div className={`
                            inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs
                            ${getFitColorClasses(formatFitLevel)}
                          `}>
                            <span className="font-bold">
                              {formatFitLevel === 'high' ? '🎯' :
                               formatFitLevel === 'medium' ? '👍' : '👎'}
                            </span>
                            <div>
                              <span className="font-semibold">Format Fit: </span>
                              <span className="capitalize">{formatFitLevel}</span>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Why This Works */}
                      {style.why_this_works && (
                        <div className="bg-neutral-50 rounded-lg p-3 border border-neutral-200 mb-3">
                          <p className="text-xs font-semibold text-neutral-500 mb-2">
                            Why this works:
                          </p>
                          {Array.isArray(style.why_this_works) ? (
                            <ul className="space-y-1">
                              {style.why_this_works.map((point: string, i: number) => (
                                <li key={i} className="text-sm text-neutral-700 flex items-start gap-2">
                                  <span className="text-brand mt-0.5 flex-shrink-0">•</span>
                                  <span>{point}</span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-sm text-neutral-700">
                              {style.why_this_works}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Why Choose This (for alternatives) */}
                      {!isRecommended && style.why_choose_this && (
                        <div className="bg-blue-50 rounded-lg p-3 border border-blue-200 mb-3">
                          <p className="text-xs font-semibold text-blue-600 mb-2">
                            Why choose this alternative:
                          </p>
                          {Array.isArray(style.why_choose_this) ? (
                            <ul className="space-y-1">
                              {style.why_choose_this.map((point: string, i: number) => (
                                <li key={i} className="text-sm text-blue-900 flex items-start gap-2">
                                  <span className="text-blue-600 mt-0.5 flex-shrink-0">•</span>
                                  <span>{point}</span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-sm text-blue-900">
                              {style.why_choose_this}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Optimizes For Tags */}
                      {style.optimizes_for && style.optimizes_for.length > 0 && (
                        <div className="flex items-center gap-2 mt-3">
                          <span className="text-xs font-semibold text-neutral-500">Optimizes for:</span>
                          {style.optimizes_for.map((opt: string, i: number) => (
                            <span key={i} className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-purple-50 text-purple-600 border border-purple-200">
                              {opt.replace(/_/g, ' ')}
                            </span>
                          ))}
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
            <Button
              variant="ghost"
              size="sm"
              onClick={handleRegenerate}
              disabled={totalVersions >= 5}
              title={totalVersions >= 5 ? 'Maximum 5 versions reached' : undefined}
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              {totalVersions >= 5 ? 'Max Versions Reached (5)' : 'Generate Different Styles'}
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
