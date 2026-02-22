'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import type { WizardData } from './ContentWizard'

interface Step4Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  userId: string
  nextStep: () => void
  prevStep: () => void
  onRightPanelUpdate: (content: React.ReactNode, key: string) => void
}

export function Step4GenerateAngles({
  wizardData,
  updateWizardData,
  userId,
  nextStep,
  prevStep
}: Step4Props) {
  const [isGenerating, setIsGenerating] = useState(false)
  const [loadingStep, setLoadingStep] = useState(1)
  const [angles, setAngles] = useState<any[] | null>(wizardData.angles)
  const [selectedAngleIndex, setSelectedAngleIndex] = useState<number | null>(
    wizardData.selectedAngle
  )
  const [error, setError] = useState<string | null>(null)

  // Version navigation state
  const [currentVersionNumber, setCurrentVersionNumber] = useState(1)
  const [totalVersions, setTotalVersions] = useState(1)
  const [allVersions, setAllVersions] = useState<any[]>([])
  const [isLoadingVersions, setIsLoadingVersions] = useState(false)
  const [showSwitchWarning, setShowSwitchWarning] = useState(false)
  const [pendingVersionSwitch, setPendingVersionSwitch] = useState<number | null>(null)

  useEffect(() => {
    // If we don't have angles yet, trigger generation
    if (!angles && !isGenerating && wizardData.runId) {
      generateAngles()
    }
    // Auto-select the recommended angle if present
    if (angles && selectedAngleIndex === null) {
      const recommendedIndex = angles.findIndex(a => a.is_recommended)
      if (recommendedIndex !== -1) {
        setSelectedAngleIndex(recommendedIndex)
      } else {
        // Default to first angle if no recommendation
        setSelectedAngleIndex(0)
      }
    }
  }, [angles])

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
        .eq('artifact_type', 'angles')
        .order('version_number', { ascending: true })

      if (error) throw error

      if (data && data.length > 0) {
        setAllVersions(data)
        setTotalVersions(data.length)

        // Find active version
        const activeVersion = data.find(v => v.is_active)
        if (activeVersion) {
          setCurrentVersionNumber(activeVersion.version_number)
          // Load active version's angles
          const angleMenu = activeVersion.content.angle_menu || []
          setAngles(angleMenu)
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
      const angleMenu = version.content.angle_menu || []
      setAngles(angleMenu)
      setCurrentVersionNumber(versionNumber)
      // Reset selection for new version
      setSelectedAngleIndex(null)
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

  const checkDownstreamArtifacts = async (): Promise<boolean> => {
    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('artifacts')
        .select('artifact_type')
        .eq('run_id', wizardData.runId)
        .in('artifact_type', ['storyboard'])
        .eq('is_active', true)

      if (error) throw error
      return data && data.length > 0
    } catch (error) {
      console.error('Error checking downstream artifacts:', error)
      return false
    }
  }

  const handleSwitchVersion = async () => {
    const hasDownstream = await checkDownstreamArtifacts()

    if (hasDownstream) {
      setPendingVersionSwitch(currentVersionNumber)
      setShowSwitchWarning(true)
      return
    }

    await confirmSwitchVersion(currentVersionNumber)
  }

  const confirmSwitchVersion = async (versionNumber: number) => {
    try {
      const supabase = createClient()

      // Mark all versions as inactive
      await supabase
        .from('artifacts')
        .update({ is_active: false, superseded_at: new Date().toISOString() })
        .eq('run_id', wizardData.runId)
        .eq('artifact_type', 'angles')

      // Mark selected version as active
      await supabase
        .from('artifacts')
        .update({ is_active: true, superseded_at: null })
        .eq('run_id', wizardData.runId)
        .eq('artifact_type', 'angles')
        .eq('version_number', versionNumber)

      // Refresh versions
      await fetchAllVersions()

      setShowSwitchWarning(false)
      setPendingVersionSwitch(null)
    } catch (error) {
      console.error('Error switching version:', error)
      alert('Failed to switch version. Please try again.')
    }
  }

  const cancelSwitchVersion = () => {
    setShowSwitchWarning(false)
    setPendingVersionSwitch(null)
  }

  const generateAngles = async () => {
    setIsGenerating(true)
    setError(null)
    setLoadingStep(1)

    try {
      const runId = wizardData.runId

      if (!runId) {
        throw new Error('No run ID found. Please go back and try again.')
      }

      // Simulate progress steps for better UX
      const progressTimer = setInterval(() => {
        setLoadingStep(prev => (prev < 4 ? prev + 1 : 4))
      }, 8000) // Advance every 8 seconds

      // Call the non-streaming API
      const response = await fetch(`/api/runs/${runId}/angles`, {
        method: 'POST'
      })

      clearInterval(progressTimer)
      setLoadingStep(4) // Final step

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || 'Failed to generate angles')
      }

      const result = await response.json()

      if (!result.success || !result.data) {
        throw new Error('No angles generated. Please try again.')
      }

      // Extract the angle_menu array from the response
      const angleMenu = result.data.angle_menu || []

      if (angleMenu.length === 0) {
        throw new Error('No angles were generated. Please try again.')
      }

      // API already saved the artifact to database, just update local state
      setAngles(angleMenu)
      updateWizardData({ angles: angleMenu })

      // Refresh versions to show new version
      await fetchAllVersions()
    } catch (error: any) {
      console.error('Error generating angles:', error)
      setError(error.message || 'Failed to generate angles. Please try again.')
    } finally {
      setIsGenerating(false)
    }
  }

  const handleSelectAngle = (index: number) => {
    setSelectedAngleIndex(index)
  }

  const handleContinue = async () => {
    if (selectedAngleIndex === null) return

    try {
      // Update run with selected angle and status='angles_generated'
      const supabase = createClient()
      await supabase
        .from('runs')
        .update({
          selected_angle_index: selectedAngleIndex,
          status: 'angles_generated'
        })
        .eq('id', wizardData.runId)

      updateWizardData({
        selectedAngle: selectedAngleIndex,
        angles: angles
      })
      nextStep()
    } catch (error) {
      console.error('Error updating run:', error)
      alert('Failed to save selection. Please try again.')
    }
  }

  const handleRegenerate = () => {
    setAngles(null)
    setSelectedAngleIndex(null)
    setError(null)
    generateAngles()
  }

  return (
    <div className="p-8">
      <div className="mb-6">
        <h3 className="text-lg font-bold text-foreground mb-2">
          Select Story Angle
        </h3>
        <p className="text-muted-foreground">
          Choose the perspective and narrative approach for your content
        </p>
      </div>

      {/* Error State */}
      {error && (
        <div className="bg-destructive/5 border border-destructive/20 rounded-xl p-6 mb-6">
          <div className="flex items-start gap-3">
            <svg className="w-6 h-6 text-destructive flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div className="flex-1">
              <p className="font-semibold text-destructive mb-1">Generation Failed</p>
              <p className="text-sm text-destructive/80">{error}</p>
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

      {/* Generating State with Progress Steps */}
      {isGenerating && (
        <div className="flex flex-col items-center justify-center py-20">
          <svg className="animate-spin h-12 w-12 text-primary mb-6" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>

          {/* Progress Steps */}
          <div className="space-y-3 mb-4">
            <div className={`flex items-center gap-3 ${loadingStep >= 1 ? 'opacity-100' : 'opacity-30'}`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${loadingStep > 1 ? 'bg-green-500 text-white' : 'bg-primary text-white'}`}>
                {loadingStep > 1 ? '✓' : '1'}
              </div>
              <p className="text-sm font-medium text-foreground">Analyzing article & creator lens</p>
            </div>
            <div className={`flex items-center gap-3 ${loadingStep >= 2 ? 'opacity-100' : 'opacity-30'}`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${loadingStep > 2 ? 'bg-green-500 text-white' : loadingStep === 2 ? 'bg-primary text-white' : 'bg-muted text-muted-foreground'}`}>
                {loadingStep > 2 ? '✓' : '2'}
              </div>
              <p className="text-sm font-medium text-foreground">Generating angle options</p>
            </div>
            <div className={`flex items-center gap-3 ${loadingStep >= 3 ? 'opacity-100' : 'opacity-30'}`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${loadingStep > 3 ? 'bg-green-500 text-white' : loadingStep === 3 ? 'bg-primary text-white' : 'bg-muted text-muted-foreground'}`}>
                {loadingStep > 3 ? '✓' : '3'}
              </div>
              <p className="text-sm font-medium text-foreground">Scoring engagement potential</p>
            </div>
            <div className={`flex items-center gap-3 ${loadingStep >= 4 ? 'opacity-100' : 'opacity-30'}`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${loadingStep === 4 ? 'bg-primary text-white' : 'bg-muted text-muted-foreground'}`}>
                4
              </div>
              <p className="text-sm font-medium text-foreground">Finalizing recommendations</p>
            </div>
          </div>

          <p className="text-sm text-muted-foreground mt-4">
            This usually takes 20-40 seconds
          </p>
        </div>
      )}

      {/* Angles List */}
      {!isGenerating && angles && angles.length > 0 && !error && (
        <>
          <div className="space-y-4 mb-8">
            {angles.map((angle, index) => {
              const isSelected = selectedAngleIndex === index

              return (
                <button
                  key={index}
                  onClick={() => handleSelectAngle(index)}
                  className={`
                    w-full text-left p-6 rounded-xl border-2 transition-all
                    ${isSelected
                      ? 'border-primary bg-primary/5 shadow-lg'
                      : 'border hover:border-muted-foreground/30 bg-muted/50'
                    }
                  `}
                >
                  <div className="flex items-start gap-4">
                    {/* Selection Indicator */}
                    <div className="flex-shrink-0 mt-1">
                      {isSelected ? (
                        <div className="w-6 h-6 rounded-full bg-primary flex items-center justify-center">
                          <svg className="w-4 h-4 text-white" fill="currentColor" viewBox="0 0 20 20">
                            <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                          </svg>
                        </div>
                      ) : (
                        <div className="w-6 h-6 rounded-full border-2 border" />
                      )}
                    </div>

                    {/* Content */}
                    <div className="flex-1">
                      <div className="flex items-start justify-between gap-3 mb-3">
                        <h4 className="text-lg font-bold text-foreground flex-1">
                          {angle.angle_title || angle.title}
                        </h4>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          {angle.is_recommended && (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-gradient-to-r from-primary to-teal-600 text-white">
                              ⭐ Recommended
                            </span>
                          )}
                          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-600">
                            {angle.angle_type || `Angle ${index + 1}`}
                          </span>
                        </div>
                      </div>

                      <p className="text-foreground mb-3 leading-relaxed">
                        {angle.one_sentence_thesis || angle.description}
                      </p>

                      {/* Engagement & Lens Alignment Indicators */}
                      <div className="flex flex-wrap gap-2 mb-3">
                        {/* Engagement Potential */}
                        {angle.engagement_potential && (
                          <div className={`
                            inline-flex items-start gap-2 px-3 py-2 rounded-lg border text-sm
                            ${angle.engagement_potential.level === 'high'
                              ? 'bg-green-50 border-green-200 text-green-900'
                              : angle.engagement_potential.level === 'medium'
                              ? 'bg-yellow-50 border-yellow-200 text-yellow-900'
                              : 'bg-muted/50 border text-foreground'
                            }
                          `}>
                            <span className="font-bold mt-0.5">
                              {angle.engagement_potential.level === 'high' ? '🟢' :
                               angle.engagement_potential.level === 'medium' ? '🟡' : '⚪'}
                            </span>
                            <div className="flex-1">
                              <div className="font-semibold capitalize">{angle.engagement_potential.level} engagement</div>
                              <div className="text-xs opacity-90 mt-0.5">{angle.engagement_potential.reason}</div>
                            </div>
                          </div>
                        )}

                        {/* Lens Alignment */}
                        {angle.lens_alignment && (
                          <div className={`
                            inline-flex items-start gap-2 px-3 py-2 rounded-lg border text-sm
                            ${angle.lens_alignment.score === 'strong'
                              ? 'bg-teal-50 border-teal-200 text-teal-900'
                              : angle.lens_alignment.score === 'moderate'
                              ? 'bg-blue-50 border-blue-200 text-blue-900'
                              : 'bg-muted/50 border text-foreground'
                            }
                          `}>
                            <span className="font-bold mt-0.5">
                              {angle.lens_alignment.score === 'strong' ? '✅' :
                               angle.lens_alignment.score === 'moderate' ? '⚠️' : '❓'}
                            </span>
                            <div className="flex-1">
                              <div className="font-semibold capitalize">{angle.lens_alignment.score} brand fit</div>
                              <div className="text-xs opacity-90 mt-0.5">{angle.lens_alignment.note}</div>
                            </div>
                          </div>
                        )}
                      </div>

                      {angle.key_focus && angle.key_focus.length > 0 && (
                        <div className="bg-muted/50 rounded-lg p-3 border mb-3">
                          <p className="text-xs font-semibold text-muted-foreground mb-2">
                            Key Focus Areas:
                          </p>
                          <ul className="space-y-1">
                            {angle.key_focus.map((focus: string, i: number) => (
                              <li key={i} className="text-sm text-muted-foreground flex items-start gap-2">
                                <span className="text-primary mt-1">•</span>
                                <span>{focus}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {(angle.rationale || angle.creator_voice_frame) && (
                        <div className="bg-muted/50 rounded-lg p-3 border">
                          <p className="text-xs font-semibold text-muted-foreground mb-1">
                            Why this works:
                          </p>
                          <p className="text-sm text-muted-foreground">
                            {angle.rationale || angle.creator_voice_frame?.stance_flavor}
                          </p>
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
              {totalVersions >= 5 ? 'Max Versions Reached (5)' : 'Generate Different Angles'}
            </Button>
          </div>
        </>
      )}

      {/* Version Navigation - at bottom */}
      {!isGenerating && angles && totalVersions > 1 && (
        <div className="flex items-center justify-center gap-4 py-4 mb-4">
          <button
            onClick={handlePreviousVersion}
            disabled={currentVersionNumber === 1}
            className="flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-medium text-muted-foreground hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Previous
          </button>
          <span className="text-sm font-semibold text-foreground">
            Version {currentVersionNumber} of {totalVersions}
          </span>
          <button
            onClick={handleNextVersion}
            disabled={currentVersionNumber === totalVersions}
            className="flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-medium text-muted-foreground hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          >
            Next
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      )}

      {/* Navigation Buttons */}
      <div className="flex items-center justify-between pt-6 border-t">
        <Button variant="ghost" size="lg" onClick={prevStep}>
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back
        </Button>
        <Button
          variant="default"
          size="lg"
          onClick={handleContinue}
          disabled={selectedAngleIndex === null || isGenerating}
        >
          Continue
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </Button>
      </div>

      {/* Switch Version Warning Dialog */}
      {showSwitchWarning && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6">
            <div className="flex items-start gap-4 mb-4">
              <div className="w-12 h-12 rounded-full bg-yellow-100 flex items-center justify-center flex-shrink-0">
                <svg className="w-6 h-6 text-yellow-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              </div>
              <div className="flex-1">
                <h3 className="text-lg font-bold text-foreground mb-2">
                  Switch to Version {pendingVersionSwitch}?
                </h3>
                <p className="text-sm text-muted-foreground mb-4">
                  You have already generated styles or storyboard based on the current active version.
                  Switching versions will require you to regenerate those steps.
                </p>
                <p className="text-sm font-semibold text-foreground">
                  Are you sure you want to continue?
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 justify-end">
              <Button
                variant="ghost"
                size="default"
                onClick={cancelSwitchVersion}
              >
                Cancel
              </Button>
              <Button
                variant="default"
                size="default"
                onClick={() => confirmSwitchVersion(pendingVersionSwitch!)}
              >
                Yes, Switch Version
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
