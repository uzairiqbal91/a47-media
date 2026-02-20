'use client'

import { useState, useCallback, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronLeft, Dna, Loader2, Check, FileText, Plus, Sparkles, X } from 'lucide-react'
import { panelSwap } from '@/lib/animations'
import { Button } from '@/components/ui/button'
import { WizardAccordion } from '@/components/ui/wizard-accordion'
import { StructuredLensEditor, type LensData } from './StructuredLensEditor'
import { LensTestFlow } from './LensTestFlow'
import { parseMarkdownToLensData } from '@/lib/lens/lens-parser'

const STEPS = [
  { id: 'naming', title: 'Lens Name', description: 'Name your lens' },
  { id: 'samples', title: 'Content Samples', description: 'Paste your writing' },
  { id: 'review', title: 'Review & Test', description: 'Generate and validate' },
]

export function LensSamplesWizard() {
  const router = useRouter()
  const [currentStepIndex, setCurrentStepIndex] = useState(0)
  const [maxStepReached, setMaxStepReached] = useState(0)
  const [lensName, setLensName] = useState('')
  const [samples, setSamples] = useState<string[]>(['', '', ''])
  const [isGenerating, setIsGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)

  // Lens editing state
  const [lensData, setLensData] = useState<LensData | null>(null)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const [isSaving, setIsSaving] = useState(false)

  const updateSample = (index: number, value: string) => {
    const newSamples = [...samples]
    newSamples[index] = value
    setSamples(newSamples)
  }

  const addSample = () => {
    if (samples.length < 5) {
      setSamples([...samples, ''])
    }
  }

  const removeSample = (index: number) => {
    if (samples.length > 3) {
      setSamples(samples.filter((_, i) => i !== index))
    }
  }

  const validSampleCount = useMemo(() => {
    return samples.filter(s => s.trim().length >= 100).length
  }, [samples])

  const canProceed = useCallback((stepId: string): boolean => {
    switch (stepId) {
      case 'naming':
        return lensName.trim().length > 0
      case 'samples':
        return validSampleCount >= 3
      default:
        return true
    }
  }, [lensName, validSampleCount])

  const nextStep = () => {
    if (currentStepIndex < STEPS.length - 1) {
      const next = currentStepIndex + 1
      setCurrentStepIndex(next)
      setMaxStepReached(prev => Math.max(prev, next))
    }
  }

  const prevStep = () => {
    if (currentStepIndex > 0) {
      setCurrentStepIndex(currentStepIndex - 1)
    }
  }

  const goToStepIndex = (index: number) => {
    if (index >= 0 && index < STEPS.length) {
      setCurrentStepIndex(index)
    }
  }

  const handleGenerate = async () => {
    setIsGenerating(true)
    setError(null)

    try {
      const validSamples = samples.filter(s => s.trim().length >= 100)
      const response = await fetch('/api/lens/generate-from-samples', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lensName, samples: validSamples })
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || 'Failed to generate lens')
      }

      const { lens_content } = await response.json()
      const parsedData = parseMarkdownToLensData(lens_content)
      setLensData(parsedData)
      setHasUnsavedChanges(false)
    } catch (error: any) {
      console.error('Error generating lens:', error)
      setError(error.message || 'Failed to generate lens. Please try again.')
    } finally {
      setIsGenerating(false)
    }
  }

  const handleLensDataChange = (updatedData: LensData) => {
    setLensData(updatedData)
    setHasUnsavedChanges(true)
  }

  const handleSave = async () => {
    if (!lensData) return

    setIsSaving(true)
    setError(null)
    setSuccessMessage(null)

    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()

      if (!user) {
        setError('You must be logged in to save a lens')
        return
      }

      const validSamples = samples.filter(s => s.trim().length >= 100)

      const { data: lens, error: lensError } = await supabase
        .from('lenses')
        .insert({ publisher_id: user.id, name: lensName })
        .select()
        .single()

      if (lensError) throw lensError

      const totalWords = validSamples.reduce((sum, sample) => {
        return sum + sample.trim().split(/\s+/).length
      }, 0)

      const metadata = {
        ...lensData,
        extraction_method: 'samples',
        sample_count: validSamples.length,
        total_words_analyzed: totalWords,
        avg_words_per_sample: Math.round(totalWords / validSamples.length),
        extracted_at: new Date().toISOString(),
        is_definitive: false
      }

      const { error: versionError } = await supabase
        .from('lens_versions')
        .insert({
          lens_id: lens.id,
          version_number: 1,
          json_payload: metadata,
          is_current: true,
          is_definitive: false
        })

      if (versionError) throw versionError

      setHasUnsavedChanges(false)
      setSuccessMessage('Lens saved! Continue testing below or refine further.')
    } catch (error: any) {
      console.error('Error saving lens:', error)
      setError(error.message || 'Failed to save lens. Please try again.')
    } finally {
      setIsSaving(false)
    }
  }

  const handleMarkDefinitive = async () => {
    if (!lensData) return

    setIsSaving(true)
    setError(null)
    setSuccessMessage(null)

    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()

      if (!user) {
        setError('You must be logged in to save a lens')
        setIsSaving(false)
        return
      }

      const validSamples = samples.filter(s => s.trim().length >= 100)

      const { data: lens, error: lensError } = await supabase
        .from('lenses')
        .upsert({ publisher_id: user.id, name: lensName })
        .select()
        .single()

      if (lensError) throw lensError

      await supabase
        .from('lens_versions')
        .update({ is_definitive: false, is_current: false })
        .eq('lens_id', lens.id)

      const totalWords = validSamples.reduce((sum, sample) => {
        return sum + sample.trim().split(/\s+/).length
      }, 0)

      const metadata = {
        ...lensData,
        extraction_method: 'samples',
        sample_count: validSamples.length,
        total_words_analyzed: totalWords,
        avg_words_per_sample: Math.round(totalWords / validSamples.length),
        extracted_at: new Date().toISOString(),
        is_definitive: true
      }

      const { error: versionError } = await supabase
        .from('lens_versions')
        .insert({
          lens_id: lens.id,
          version_number: 1,
          json_payload: metadata,
          is_current: true,
          is_definitive: true
        })

      if (versionError) throw versionError

      router.push('/dashboard/lens')
    } catch (error: any) {
      console.error('Error saving final lens:', error)
      setError(error.message || 'Failed to save lens. Please try again.')
      setIsSaving(false)
    }
  }

  const handleCancel = useCallback(() => {
    router.push('/dashboard/lens')
  }, [router])

  const currentStep = STEPS[currentStepIndex]

  const renderStepContent = useCallback((stepId: string) => {
    const stepIndex = STEPS.findIndex(s => s.id === stepId)
    const isReviewStep = stepId === 'review'

    return (
      <div className="p-6">
        {/* Error */}
        {error && stepId === STEPS[currentStepIndex].id && (
          <div className="mb-4 bg-destructive/5 border border-destructive/20 rounded-xl p-4">
            <p className="text-sm text-destructive">{error}</p>
          </div>
        )}

        {/* Success */}
        {successMessage && isReviewStep && (
          <div className="mb-4 bg-emerald-50 border border-emerald-200 rounded-xl p-4">
            <p className="text-sm text-emerald-700">{successMessage}</p>
          </div>
        )}

        {stepId === 'naming' && (
          <div className="space-y-4">
            <label className="block text-sm font-semibold text-foreground mb-2">
              What would you like to name this lens?
            </label>
            <input
              type="text"
              value={lensName}
              onChange={(e) => setLensName(e.target.value)}
              className="w-full px-4 py-3 bg-background border-2 border rounded-xl focus:border-primary focus:outline-none transition-colors font-['Montserrat',sans-serif]"
              placeholder="e.g., Tech Trends Lens, Climate Action Voice, etc."
            />
            <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
              Choose a descriptive name that reflects this lens's purpose
            </p>
          </div>
        )}

        {stepId === 'samples' && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] mb-2">
              Provide 3-5 examples of your best content. Each sample needs at least 100 characters.
            </p>

            {samples.map((sample, index) => (
              <div key={index} className="rounded-xl border bg-card p-4">
                <div className="flex items-center justify-between mb-2">
                  <label className="text-sm font-semibold text-foreground font-['Montserrat',sans-serif]">
                    Sample {index + 1} {index < 3 && <span className="text-destructive">*</span>}
                  </label>
                  {index >= 3 && (
                    <button
                      onClick={() => removeSample(index)}
                      className="text-destructive hover:text-destructive/80 transition-colors"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <textarea
                  value={sample}
                  onChange={(e) => updateSample(index, e.target.value)}
                  rows={5}
                  className="w-full px-4 py-3 bg-background border-2 border rounded-xl focus:border-primary focus:outline-none transition-colors resize-none font-['Montserrat',sans-serif] text-sm"
                  placeholder="Paste a complete piece of your content here..."
                />
                <div className="mt-1.5 flex items-center justify-between text-xs font-['Montserrat',sans-serif]">
                  <span className={sample.trim().length >= 100 ? 'text-emerald-600' : 'text-muted-foreground'}>
                    {sample.trim().length} / 100 min
                  </span>
                  {sample.trim().length >= 100 && (
                    <span className="text-emerald-600 font-semibold flex items-center gap-1">
                      <Check className="w-3 h-3" /> Valid
                    </span>
                  )}
                </div>
              </div>
            ))}

            {samples.length < 5 && (
              <Button variant="outline" size="sm" onClick={addSample} className="w-full">
                <Plus className="w-4 h-4" />
                Add Another Sample
              </Button>
            )}

            {/* Tips */}
            <div className="bg-primary/5 rounded-xl border border-primary/20 p-4">
              <h4 className="text-sm font-semibold text-foreground mb-2 font-['Montserrat',sans-serif]">Tips for Best Results</h4>
              <ul className="text-xs text-muted-foreground space-y-1 font-['Montserrat',sans-serif]">
                <li>Provide complete, finished pieces (not drafts)</li>
                <li>Choose content that best represents your brand voice</li>
                <li>Longer samples (300+ words) work better</li>
              </ul>
            </div>
          </div>
        )}

        {isReviewStep && (
          <div className="space-y-6">
            {!lensData ? (
              <>
                {/* Summary */}
                <div className="space-y-3">
                  <h4 className="text-sm font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
                    Ready to Generate
                  </h4>
                  <div className="space-y-2">
                    <div className="bg-muted/50 rounded-lg px-4 py-2.5">
                      <span className="text-xs font-semibold text-muted-foreground">Lens Name:</span>
                      <p className="text-sm text-foreground font-['Montserrat',sans-serif]">{lensName}</p>
                    </div>
                    <div className="bg-muted/50 rounded-lg px-4 py-2.5">
                      <span className="text-xs font-semibold text-muted-foreground">Valid Samples:</span>
                      <p className="text-sm text-foreground font-['Montserrat',sans-serif]">
                        {validSampleCount} of {samples.length} samples ready
                      </p>
                    </div>
                  </div>
                </div>

                <Button
                  variant="default"
                  size="lg"
                  onClick={handleGenerate}
                  disabled={isGenerating}
                  className="w-full"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      Analyzing & Generating...
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-5 h-5" />
                      Generate Lens
                    </>
                  )}
                </Button>
              </>
            ) : (
              <>
                <div>
                  <h4 className="text-sm font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif] mb-3">
                    Your Generated Lens
                  </h4>
                  <StructuredLensEditor
                    lensData={lensData}
                    onChange={handleLensDataChange}
                    disabled={isSaving}
                  />
                </div>

                <div className="flex items-center gap-3">
                  <Button
                    variant="outline"
                    size="lg"
                    onClick={handleSave}
                    disabled={!hasUnsavedChanges || isSaving}
                    className="flex-1"
                  >
                    {isSaving ? 'Saving...' : 'Save Draft'}
                  </Button>
                  <Button
                    variant="default"
                    size="lg"
                    onClick={handleMarkDefinitive}
                    disabled={isSaving}
                    className="flex-1"
                  >
                    {isSaving ? 'Saving...' : 'Approve & Finish'}
                  </Button>
                </div>

                <div className="rounded-xl border bg-card p-6">
                  <LensTestFlow
                    lensData={lensData}
                    showActions={false}
                  />
                </div>

                <button
                  onClick={() => { setLensData(null); setError(null); setSuccessMessage(null) }}
                  className="text-sm text-primary hover:text-primary/80 font-semibold transition-colors font-['Montserrat',sans-serif]"
                >
                  Regenerate from scratch
                </button>
              </>
            )}
          </div>
        )}

        {/* Navigation (not for review) */}
        {!isReviewStep && (
          <div className="flex items-center justify-between pt-6 mt-6 border-t border-border">
            <Button
              variant="ghost"
              size="sm"
              onClick={prevStep}
              disabled={stepIndex === 0}
              className="font-['Montserrat',sans-serif]"
            >
              <ChevronLeft className="w-4 h-4" />
              Back
            </Button>
            <Button
              variant="default"
              size="sm"
              onClick={nextStep}
              disabled={!canProceed(stepId)}
              className="font-['Montserrat',sans-serif]"
            >
              Continue
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </Button>
          </div>
        )}
      </div>
    )
  }, [lensName, samples, currentStepIndex, error, successMessage, isGenerating, lensData, hasUnsavedChanges, isSaving, validSampleCount, canProceed, nextStep, prevStep, handleGenerate, handleSave, handleMarkDefinitive])

  return (
    <div className="w-full flex flex-col overflow-hidden bg-background" style={{ height: 'calc(100vh - 4rem)' }}>
      {/* Sub-header */}
      <div className="h-14 border-b border-border flex items-center justify-between px-6 flex-shrink-0 bg-background">
        <button
          onClick={handleCancel}
          className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
          <span className="font-['Montserrat',sans-serif] font-medium">Back</span>
        </button>
        <h1 className="text-lg font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground">
          Create from Samples
        </h1>
        <span className="text-xs font-['Montserrat',sans-serif] font-semibold bg-muted px-3 py-1.5 rounded-full text-muted-foreground">
          Step {currentStepIndex + 1} of {STEPS.length}
        </span>
      </div>

      {/* Two-panel layout */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Panel */}
        <div className="w-full lg:w-[60%] border-r border-border overflow-y-auto">
          <WizardAccordion
            steps={STEPS}
            currentStepIndex={currentStepIndex}
            maxStepReached={maxStepReached}
            onStepClick={goToStepIndex}
            renderContent={renderStepContent}
          />
        </div>

        {/* Right Panel — Navy Preview */}
        <div className="hidden lg:flex lg:w-[40%] bg-secondary overflow-y-auto">
          <SamplesPreviewHub
            currentStepId={currentStep.id}
            lensName={lensName}
            validSampleCount={validSampleCount}
            totalSamples={samples.length}
            lensData={lensData}
            isGenerating={isGenerating}
          />
        </div>
      </div>
    </div>
  )
}

/* ─── Right Panel Preview Hub ─── */

function SamplesPreviewHub({
  currentStepId,
  lensName,
  validSampleCount,
  totalSamples,
  lensData,
  isGenerating,
}: {
  currentStepId: string
  lensName: string
  validSampleCount: number
  totalSamples: number
  lensData: LensData | null
  isGenerating: boolean
}) {
  return (
    <div className="h-full flex items-center justify-center p-8 relative">
      <Dna className="absolute -right-8 -bottom-8 h-64 w-64 text-white opacity-[0.03]" />

      <AnimatePresence mode="wait">
        <motion.div
          key={currentStepId + (lensData ? 'generated' : 'building') + (isGenerating ? 'gen' : '')}
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -20 }}
          transition={panelSwap}
          className="w-full max-w-sm relative z-10"
        >
          {isGenerating ? (
            <div className="rounded-[32px] bg-white/5 backdrop-blur-sm border border-white/10 p-8 text-center">
              <div className="w-16 h-16 rounded-2xl bg-primary/20 flex items-center justify-center mx-auto mb-6">
                <Loader2 className="w-8 h-8 text-primary animate-spin" />
              </div>
              <h3 className="text-lg font-bold font-['Saira_Semi_Condensed',sans-serif] text-white mb-2">
                Analyzing Samples
              </h3>
              <p className="text-sm text-[#DDE0E3] font-['Montserrat',sans-serif]">
                AI is extracting your unique voice patterns from {validSampleCount} samples...
              </p>
            </div>
          ) : lensData ? (
            <div className="rounded-[32px] bg-white/5 backdrop-blur-sm border border-white/10 p-8 text-center">
              <div className="w-16 h-16 rounded-2xl bg-emerald-500/20 flex items-center justify-center mx-auto mb-6">
                <Check className="w-8 h-8 text-emerald-400" />
              </div>
              <h3 className="text-lg font-bold font-['Saira_Semi_Condensed',sans-serif] text-white mb-2">
                {lensName || 'Your Lens'}
              </h3>
              <p className="text-sm text-[#DDE0E3] font-['Montserrat',sans-serif] mb-4">
                Lens generated from {validSampleCount} content samples. Review and test on the left.
              </p>
              <div className="flex items-center gap-2 justify-center">
                <div className="w-2 h-2 rounded-full bg-emerald-400" />
                <span className="text-xs font-semibold text-emerald-400 font-['Montserrat',sans-serif]">
                  Ready for Review
                </span>
              </div>
            </div>
          ) : (
            <div className="rounded-[32px] bg-white/5 backdrop-blur-sm border border-white/10 p-8">
              <div className="w-14 h-14 rounded-2xl bg-primary/10 flex items-center justify-center mb-6">
                <FileText className="w-6 h-6 text-primary" />
              </div>

              <h3 className="text-lg font-bold font-['Saira_Semi_Condensed',sans-serif] text-white mb-1">
                {lensName || 'Create from Samples'}
              </h3>
              <p className="text-sm text-[#DDE0E3] font-['Montserrat',sans-serif] mb-6">
                Paste your best writing and we'll extract your unique voice
              </p>

              {/* Sample progress */}
              <div className="space-y-3">
                {Array.from({ length: totalSamples }).map((_, i) => (
                  <div key={i} className="flex items-center gap-3 px-3 py-2 rounded-lg">
                    <div className={`w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 ${
                      i < validSampleCount ? 'bg-emerald-500' : 'bg-white/10'
                    }`}>
                      {i < validSampleCount && <Check className="w-3 h-3 text-white" />}
                    </div>
                    <span className={`text-sm font-['Montserrat',sans-serif] ${
                      i < validSampleCount ? 'text-white' : 'text-white/40'
                    }`}>
                      Sample {i + 1}
                    </span>
                  </div>
                ))}
              </div>

              <div className="mt-6 pt-4 border-t border-white/10">
                <p className="text-xs text-white/40 font-['Montserrat',sans-serif]">
                  {validSampleCount >= 3
                    ? `${validSampleCount} samples ready — you can proceed`
                    : `${3 - validSampleCount} more sample${3 - validSampleCount === 1 ? '' : 's'} needed`
                  }
                </p>
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
