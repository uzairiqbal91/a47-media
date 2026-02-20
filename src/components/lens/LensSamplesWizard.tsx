'use client'

import { useState, useCallback, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronLeft, Dna, Loader2, Check, FileText, Plus, Sparkles, X, MessageSquare, Users, Target, Compass } from 'lucide-react'
import { sectionCardStagger, sectionCardItem } from '@/lib/animations'
import { Button } from '@/components/ui/button'
import { WizardAccordion } from '@/components/ui/wizard-accordion'
import { StructuredLensEditor, type LensData } from './StructuredLensEditor'
import { LensTestFlow } from './LensTestFlow'
import { parseMarkdownToLensData } from '@/lib/lens/lens-parser'
import { LensSectionCard } from './LensSectionCard'
import { extractAllSectionTags, type SectionTags } from '@/lib/lens/extract-tags'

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

      // Generate AI-polished tags (synchronous — 1-2s overhead)
      let aiTags: SectionTags | null = null
      try {
        const tagResponse = await fetch('/api/lens/generate-tags', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            brand_voice: lensData.brand_voice,
            target_audience: lensData.target_audience,
            topics_covered: lensData.topics_covered,
            tone_style: lensData.tone_style,
            editorial_perspective: lensData.editorial_perspective,
            content_goals: lensData.content_goals,
          }),
        })
        if (tagResponse.ok) {
          const { section_tags } = await tagResponse.json()
          aiTags = section_tags
        }
      } catch {
        // Tag generation failed — save proceeds without tags
      }

      const metadata = {
        ...lensData,
        extraction_method: 'samples',
        sample_count: validSamples.length,
        total_words_analyzed: totalWords,
        avg_words_per_sample: Math.round(totalWords / validSamples.length),
        extracted_at: new Date().toISOString(),
        is_definitive: true,
        ...(aiTags ? { section_tags: aiTags } : {}),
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
            samples={samples}
            validSampleCount={validSampleCount}
            lensData={lensData}
            isGenerating={isGenerating}
          />
        </div>
      </div>
    </div>
  )
}

/* ─── Right Panel Preview Hub ─── */

const LENS_SECTION_CARDS = [
  { key: 'brand_voice' as const, title: 'Brand Voice', icon: <MessageSquare className="w-4 h-4 text-primary" /> },
  { key: 'target_audience' as const, title: 'Target Audience', icon: <Users className="w-4 h-4 text-primary" /> },
  { key: 'topics_covered' as const, title: 'Topics Covered', icon: <Target className="w-4 h-4 text-primary" /> },
  { key: 'tone_style' as const, title: 'Tone & Style', icon: <Sparkles className="w-4 h-4 text-primary" /> },
  { key: 'editorial_perspective' as const, title: 'Editorial Perspective', icon: <Compass className="w-4 h-4 text-primary" /> },
  { key: 'content_goals' as const, title: 'Content Goals', icon: <FileText className="w-4 h-4 text-primary" /> },
]

function SamplesPreviewHub({
  currentStepId,
  lensName,
  samples,
  validSampleCount,
  lensData,
  isGenerating,
}: {
  currentStepId: string
  lensName: string
  samples: string[]
  validSampleCount: number
  lensData: LensData | null
  isGenerating: boolean
}) {
  // Extract tags from generated lens data for the reveal
  const sectionTags = useMemo(() => {
    if (!lensData) return null
    return extractAllSectionTags(lensData)
  }, [lensData])

  return (
    <div className="w-full p-6 relative">
      {/* Background DNA decoration */}
      <Dna className="absolute -right-8 -bottom-8 h-64 w-64 text-white opacity-[0.03]" />

      <div className="relative z-10 space-y-4">
        {/* Lens name header */}
        {lensName.trim() && (
          <div className="flex items-center gap-3 mb-2">
            <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
              <Dna className="w-4 h-4 text-primary" />
            </div>
            <div>
              <h3 className="text-base font-bold font-['Saira_Semi_Condensed',sans-serif] text-white leading-tight">
                {lensName}
              </h3>
              <p className="text-[11px] text-white/40 font-['Montserrat',sans-serif]">
                {lensData ? 'Lens generated' : `${validSampleCount} of ${samples.length} samples valid`}
              </p>
            </div>
          </div>
        )}

        {/* Pre-generation: Sample progress cards */}
        {!lensData && !isGenerating && (
          <motion.div
            variants={sectionCardStagger}
            initial="hidden"
            animate="visible"
            className="space-y-2"
          >
            {samples.map((sample, i) => {
              const wordCount = sample.trim() ? sample.trim().split(/\s+/).length : 0
              const isValid = sample.trim().length >= 100
              return (
                <motion.div
                  key={i}
                  variants={sectionCardItem}
                  className="rounded-xl bg-white/5 border border-white/10 px-4 py-3 flex items-center gap-3"
                >
                  <div className={`w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 ${
                    isValid ? 'bg-emerald-500' : 'bg-white/10'
                  }`}>
                    {isValid ? <Check className="w-3 h-3 text-white" /> : <span className="text-[10px] text-white/40">{i + 1}</span>}
                  </div>
                  <div className="flex-1 min-w-0">
                    <span className="text-xs font-semibold text-white/60 uppercase tracking-wider font-['Montserrat',sans-serif]">
                      Sample {i + 1}
                    </span>
                    {wordCount > 0 && (
                      <div className="flex gap-1.5 mt-1">
                        <span className={`inline-block px-2 py-0.5 text-[11px] font-medium rounded-full font-['Montserrat',sans-serif] ${
                          isValid ? 'text-emerald-400 bg-emerald-500/10 border border-emerald-500/20' : 'text-white/50 bg-white/10 border border-white/5'
                        }`}>
                          {wordCount} words
                        </span>
                        {isValid && (
                          <span className="inline-block px-2 py-0.5 text-[11px] font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-full font-['Montserrat',sans-serif]">
                            Valid
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </motion.div>
              )
            })}

            {/* Status text */}
            <div className="pt-2">
              <p className="text-xs text-white/40 font-['Montserrat',sans-serif]">
                {validSampleCount >= 3
                  ? `${validSampleCount} samples ready — you can proceed`
                  : `${3 - validSampleCount} more sample${3 - validSampleCount === 1 ? '' : 's'} needed`
                }
              </p>
            </div>
          </motion.div>
        )}

        {/* Post-generation: Section tag cards — the "reveal" */}
        {lensData && sectionTags && !isGenerating && (
          <motion.div
            variants={sectionCardStagger}
            initial="hidden"
            animate="visible"
            className="space-y-2.5"
          >
            {LENS_SECTION_CARDS.map((section) => {
              const tags = sectionTags[section.key]
              const content = lensData[section.key]
              return (
                <motion.div key={section.key} variants={sectionCardItem}>
                  <LensSectionCard
                    icon={section.icon}
                    title={section.title}
                    tags={tags.slice(0, 3)}
                    content={content}
                  />
                </motion.div>
              )
            })}
          </motion.div>
        )}

        {/* Progress bar */}
        {!lensData && (
          <div className="pt-2">
            <div className="h-1 bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-primary rounded-full transition-all duration-500"
                style={{ width: `${(validSampleCount / Math.max(samples.length, 3)) * 100}%` }}
              />
            </div>
          </div>
        )}

        {/* Status cards — generating or complete */}
        <AnimatePresence mode="wait">
          {isGenerating && (
            <motion.div
              key="generating"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1] }}
              className="rounded-xl bg-white/5 border border-white/10 p-5 text-center"
            >
              <Loader2 className="w-6 h-6 text-primary animate-spin mx-auto mb-3" />
              <h4 className="text-sm font-bold font-['Saira_Semi_Condensed',sans-serif] text-white mb-1">
                Analyzing Samples
              </h4>
              <p className="text-xs text-white/50 font-['Montserrat',sans-serif]">
                Extracting voice patterns from {validSampleCount} samples...
              </p>
            </motion.div>
          )}
          {!isGenerating && lensData && currentStepId === 'review' && (
            <motion.div
              key="complete"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1] }}
              className="rounded-xl bg-emerald-500/10 border border-emerald-500/20 p-5 text-center"
            >
              <div className="w-8 h-8 rounded-lg bg-emerald-500/20 flex items-center justify-center mx-auto mb-3">
                <Check className="w-4 h-4 text-emerald-400" />
              </div>
              <h4 className="text-sm font-bold font-['Saira_Semi_Condensed',sans-serif] text-white mb-1">
                Lens Ready
              </h4>
              <p className="text-xs text-white/50 font-['Montserrat',sans-serif]">
                Review on the left, then approve when satisfied.
              </p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}
