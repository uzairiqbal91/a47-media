'use client'

import { useState, useCallback, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronLeft, Dna, Loader2, Check, Eye, Target, MessageSquare, Users, Compass, Sparkles } from 'lucide-react'
import { panelSwap } from '@/lib/animations'
import { Button } from '@/components/ui/button'
import { WizardAccordion } from '@/components/ui/wizard-accordion'
import { StructuredLensEditor, type LensData } from './StructuredLensEditor'
import { LensTestFlow } from './LensTestFlow'
import { parseMarkdownToLensData } from '@/lib/lens/lens-parser'

interface QAFormData {
  lensName: string
  brandVoice: string
  audience: string
  topics: string
  tone: string
  perspective: string
  contentGoals: string
}

const STEPS = [
  { id: 'identity', title: 'Identity & Naming', description: 'Name your lens' },
  { id: 'brand-voice', title: 'Brand Voice', description: 'Define your personality' },
  { id: 'audience', title: 'Target Audience', description: 'Who you speak to' },
  { id: 'topics-tone', title: 'Topics & Tone', description: 'Subject areas and style' },
  { id: 'perspective', title: 'Editorial Perspective', description: 'Your unique angle and goals' },
  { id: 'review', title: 'Review & Test', description: 'Generate and validate' },
]

export function LensQAWizard() {
  const router = useRouter()
  const [currentStepIndex, setCurrentStepIndex] = useState(0)
  const [maxStepReached, setMaxStepReached] = useState(0)
  const [formData, setFormData] = useState<QAFormData>({
    lensName: '',
    brandVoice: '',
    audience: '',
    topics: '',
    tone: '',
    perspective: '',
    contentGoals: ''
  })
  const [isGenerating, setIsGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)

  // Lens editing state
  const [lensData, setLensData] = useState<LensData | null>(null)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const [isSaving, setIsSaving] = useState(false)

  const updateFormData = (field: keyof QAFormData, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const canProceed = useCallback((stepId: string): boolean => {
    switch (stepId) {
      case 'identity':
        return formData.lensName.trim().length > 0
      case 'brand-voice':
        return formData.brandVoice.trim().length > 20
      case 'audience':
        return formData.audience.trim().length > 20
      case 'topics-tone':
        return formData.topics.trim().length > 10 && formData.tone.trim().length > 0
      case 'perspective':
        return formData.perspective.trim().length > 20 && formData.contentGoals.trim().length > 20
      default:
        return true
    }
  }, [formData])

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
      const response = await fetch('/api/lens/generate-from-qa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData)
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

      const { data: lens, error: lensError } = await supabase
        .from('lenses')
        .insert({
          publisher_id: user.id,
          name: formData.lensName
        })
        .select()
        .single()

      if (lensError) throw lensError

      const metadata = {
        ...lensData,
        extraction_method: 'qa',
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

      const { data: lens, error: lensError } = await supabase
        .from('lenses')
        .upsert({
          publisher_id: user.id,
          name: formData.lensName
        })
        .select()
        .single()

      if (lensError) throw lensError

      await supabase
        .from('lens_versions')
        .update({ is_definitive: false, is_current: false })
        .eq('lens_id', lens.id)

      const metadata = {
        ...lensData,
        extraction_method: 'qa',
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

  // Filled sections count for preview
  const filledSections = useMemo(() => {
    let count = 0
    if (formData.lensName.trim()) count++
    if (formData.brandVoice.trim().length > 20) count++
    if (formData.audience.trim().length > 20) count++
    if (formData.topics.trim().length > 10) count++
    if (formData.perspective.trim().length > 20) count++
    if (formData.contentGoals.trim().length > 20) count++
    return count
  }, [formData])

  const renderStepContent = useCallback((stepId: string) => {
    const currentStep = STEPS.find(s => s.id === stepId)
    if (!currentStep) return null

    const stepIndex = STEPS.findIndex(s => s.id === stepId)
    const isLastInputStep = stepId === 'perspective'
    const isReviewStep = stepId === 'review'

    return (
      <div className="p-6">
        {/* Error Message */}
        {error && stepId === STEPS[currentStepIndex].id && (
          <div className="mb-4 bg-destructive/5 border border-destructive/20 rounded-xl p-4">
            <p className="text-sm text-destructive">{error}</p>
          </div>
        )}

        {/* Success Message */}
        {successMessage && isReviewStep && (
          <div className="mb-4 bg-emerald-50 border border-emerald-200 rounded-xl p-4">
            <p className="text-sm text-emerald-700">{successMessage}</p>
          </div>
        )}

        {/* Step-specific content */}
        {stepId === 'identity' && (
          <div className="space-y-4">
            <label className="block text-sm font-semibold text-foreground mb-2">
              What would you like to name this lens?
            </label>
            <input
              type="text"
              value={formData.lensName}
              onChange={(e) => updateFormData('lensName', e.target.value)}
              className="w-full px-4 py-3 bg-background border-2 border rounded-xl focus:border-primary focus:outline-none transition-colors font-['Montserrat',sans-serif]"
              placeholder="e.g., Tech Trends Lens, Climate Action Voice, etc."
            />
            <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
              Choose a descriptive name that reflects this lens's purpose
            </p>
          </div>
        )}

        {stepId === 'brand-voice' && (
          <div className="space-y-4">
            <label className="block text-sm font-semibold text-foreground mb-2">
              How would you describe your brand voice and personality?
            </label>
            <textarea
              value={formData.brandVoice}
              onChange={(e) => updateFormData('brandVoice', e.target.value)}
              rows={5}
              className="w-full px-4 py-3 bg-background border-2 border rounded-xl focus:border-primary focus:outline-none transition-colors resize-none font-['Montserrat',sans-serif]"
              placeholder="Describe your brand's personality, values, and how you want to sound. Are you authoritative, playful, analytical, empathetic?"
            />
            <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
              Be specific about tone, personality traits, and core values (min. 20 characters)
            </p>
          </div>
        )}

        {stepId === 'audience' && (
          <div className="space-y-4">
            <label className="block text-sm font-semibold text-foreground mb-2">
              Who is your target audience?
            </label>
            <textarea
              value={formData.audience}
              onChange={(e) => updateFormData('audience', e.target.value)}
              rows={5}
              className="w-full px-4 py-3 bg-background border-2 border rounded-xl focus:border-primary focus:outline-none transition-colors resize-none font-['Montserrat',sans-serif]"
              placeholder="Describe your ideal readers. What are their interests, demographics, knowledge level, and pain points?"
            />
            <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
              Help us understand who you're writing for (min. 20 characters)
            </p>
          </div>
        )}

        {stepId === 'topics-tone' && (
          <div className="space-y-5">
            <div>
              <label className="block text-sm font-semibold text-foreground mb-2">
                What topics do you typically cover?
              </label>
              <textarea
                value={formData.topics}
                onChange={(e) => updateFormData('topics', e.target.value)}
                rows={3}
                className="w-full px-4 py-3 bg-background border-2 border rounded-xl focus:border-primary focus:outline-none transition-colors resize-none font-['Montserrat',sans-serif]"
                placeholder="e.g., Technology trends, startup ecosystems, AI developments..."
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-foreground mb-2">
                What's your preferred tone?
              </label>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { value: 'professional', label: 'Professional & Authoritative' },
                  { value: 'conversational', label: 'Conversational & Friendly' },
                  { value: 'analytical', label: 'Analytical & Data-Driven' },
                  { value: 'inspiring', label: 'Inspiring & Motivational' },
                  { value: 'educational', label: 'Educational & Informative' },
                  { value: 'witty', label: 'Witty & Engaging' },
                ].map(({ value, label }) => (
                  <button
                    key={value}
                    onClick={() => updateFormData('tone', value)}
                    className={`text-left px-4 py-3 rounded-xl border-2 transition-all text-sm font-['Montserrat',sans-serif] ${
                      formData.tone === value
                        ? 'border-primary bg-primary/5 font-semibold text-foreground'
                        : 'border hover:border-muted-foreground/30 text-muted-foreground'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {stepId === 'perspective' && (
          <div className="space-y-5">
            <div>
              <label className="block text-sm font-semibold text-foreground mb-2">
                What's your editorial perspective or angle?
              </label>
              <textarea
                value={formData.perspective}
                onChange={(e) => updateFormData('perspective', e.target.value)}
                rows={4}
                className="w-full px-4 py-3 bg-background border-2 border rounded-xl focus:border-primary focus:outline-none transition-colors resize-none font-['Montserrat',sans-serif]"
                placeholder="How do you approach stories? Do you focus on human impact, business implications, technical deep-dives?"
              />
              <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                Explain your unique take on news and stories (min. 20 characters)
              </p>
            </div>
            <div>
              <label className="block text-sm font-semibold text-foreground mb-2">
                What are your content goals?
              </label>
              <textarea
                value={formData.contentGoals}
                onChange={(e) => updateFormData('contentGoals', e.target.value)}
                rows={4}
                className="w-full px-4 py-3 bg-background border-2 border rounded-xl focus:border-primary focus:outline-none transition-colors resize-none font-['Montserrat',sans-serif]"
                placeholder="What do you want your content to achieve? Educate, inspire action, drive decisions?"
              />
              <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                Define what you want readers to think, feel, or do (min. 20 characters)
              </p>
            </div>
          </div>
        )}

        {isReviewStep && (
          <div className="space-y-6">
            {!lensData ? (
              <>
                {/* Summary of answers */}
                <div className="space-y-3">
                  <h4 className="text-sm font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
                    Your Answers Summary
                  </h4>
                  <div className="space-y-2">
                    {[
                      { label: 'Lens Name', value: formData.lensName },
                      { label: 'Brand Voice', value: formData.brandVoice },
                      { label: 'Audience', value: formData.audience },
                      { label: 'Topics', value: formData.topics },
                      { label: 'Tone', value: formData.tone },
                      { label: 'Perspective', value: formData.perspective },
                      { label: 'Goals', value: formData.contentGoals },
                    ].map(({ label, value }) => (
                      <div key={label} className="bg-muted/50 rounded-lg px-4 py-2.5">
                        <span className="text-xs font-semibold text-muted-foreground">{label}:</span>
                        <p className="text-sm text-foreground line-clamp-2 font-['Montserrat',sans-serif]">
                          {value || <span className="text-muted-foreground italic">Not provided</span>}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Generate Button */}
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
                      Generating Your Lens...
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
                {/* Lens Editor */}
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

                {/* Save Buttons */}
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

                {/* Test Section */}
                <div className="rounded-xl border bg-card p-6">
                  <LensTestFlow
                    lensData={lensData}
                    showActions={false}
                  />
                </div>

                {/* Regenerate */}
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

        {/* Navigation Buttons (not for review step) */}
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
  }, [formData, currentStepIndex, error, successMessage, isGenerating, lensData, hasUnsavedChanges, isSaving, canProceed, nextStep, prevStep, handleGenerate, handleSave, handleMarkDefinitive])

  const currentStep = STEPS[currentStepIndex]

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
          Create House Lens
        </h1>
        <span className="text-xs font-['Montserrat',sans-serif] font-semibold bg-muted px-3 py-1.5 rounded-full text-muted-foreground">
          Step {currentStepIndex + 1} of {STEPS.length}
        </span>
      </div>

      {/* Two-panel layout */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Panel — Accordion */}
        <div className="w-full lg:w-[60%] border-r border-border overflow-y-auto">
          <WizardAccordion
            steps={STEPS}
            currentStepIndex={currentStepIndex}
            maxStepReached={maxStepReached}
            onStepClick={goToStepIndex}
            renderContent={renderStepContent}
          />
        </div>

        {/* Right Panel — Navy Preview Hub */}
        <div className="hidden lg:flex lg:w-[40%] bg-secondary overflow-y-auto">
          <LensPreviewHub
            currentStepId={currentStep.id}
            formData={formData}
            filledSections={filledSections}
            lensData={lensData}
            isGenerating={isGenerating}
          />
        </div>
      </div>
    </div>
  )
}

/* ─── Right Panel Preview Hub ─── */

function LensPreviewHub({
  currentStepId,
  formData,
  filledSections,
  lensData,
  isGenerating,
}: {
  currentStepId: string
  formData: QAFormData
  filledSections: number
  lensData: LensData | null
  isGenerating: boolean
}) {
  return (
    <div className="h-full flex items-center justify-center p-8 relative">
      {/* Background DNA decoration */}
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
            <GeneratingCard />
          ) : lensData && currentStepId === 'review' ? (
            <LensCompleteCard formData={formData} />
          ) : (
            <LensBuildingCard
              currentStepId={currentStepId}
              formData={formData}
              filledSections={filledSections}
            />
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}

function GeneratingCard() {
  return (
    <div className="rounded-[32px] bg-white/5 backdrop-blur-sm border border-white/10 p-8 text-center">
      <div className="w-16 h-16 rounded-2xl bg-primary/20 flex items-center justify-center mx-auto mb-6">
        <Loader2 className="w-8 h-8 text-primary animate-spin" />
      </div>
      <h3 className="text-lg font-bold font-['Saira_Semi_Condensed',sans-serif] text-white mb-2">
        Generating Your Lens
      </h3>
      <p className="text-sm text-[#DDE0E3] font-['Montserrat',sans-serif]">
        AI is analyzing your answers and crafting a unique brand voice profile...
      </p>
    </div>
  )
}

function LensCompleteCard({ formData }: { formData: QAFormData }) {
  return (
    <div className="rounded-[32px] bg-white/5 backdrop-blur-sm border border-white/10 p-8 text-center">
      <div className="w-16 h-16 rounded-2xl bg-emerald-500/20 flex items-center justify-center mx-auto mb-6">
        <Check className="w-8 h-8 text-emerald-400" />
      </div>
      <h3 className="text-lg font-bold font-['Saira_Semi_Condensed',sans-serif] text-white mb-2">
        {formData.lensName || 'Your Lens'}
      </h3>
      <p className="text-sm text-[#DDE0E3] font-['Montserrat',sans-serif] mb-4">
        Lens generated successfully. Review the results on the left, test it with sample articles, then approve when satisfied.
      </p>
      <div className="flex items-center gap-2 justify-center">
        <div className="w-2 h-2 rounded-full bg-emerald-400" />
        <span className="text-xs font-semibold text-emerald-400 font-['Montserrat',sans-serif]">
          Ready for Review
        </span>
      </div>
    </div>
  )
}

function LensBuildingCard({
  currentStepId,
  formData,
  filledSections,
}: {
  currentStepId: string
  formData: QAFormData
  filledSections: number
}) {
  const stepIcons: Record<string, React.ReactNode> = {
    'identity': <Dna className="w-6 h-6 text-primary" />,
    'brand-voice': <MessageSquare className="w-6 h-6 text-primary" />,
    'audience': <Users className="w-6 h-6 text-primary" />,
    'topics-tone': <Target className="w-6 h-6 text-primary" />,
    'perspective': <Compass className="w-6 h-6 text-primary" />,
    'review': <Eye className="w-6 h-6 text-primary" />,
  }

  const sections = [
    { label: 'Lens Name', filled: formData.lensName.trim().length > 0 },
    { label: 'Brand Voice', filled: formData.brandVoice.trim().length > 20 },
    { label: 'Audience', filled: formData.audience.trim().length > 20 },
    { label: 'Topics', filled: formData.topics.trim().length > 10 },
    { label: 'Perspective', filled: formData.perspective.trim().length > 20 },
    { label: 'Goals', filled: formData.contentGoals.trim().length > 20 },
  ]

  return (
    <div className="rounded-[32px] bg-white/5 backdrop-blur-sm border border-white/10 p-8">
      {/* Icon */}
      <div className="w-14 h-14 rounded-2xl bg-primary/10 flex items-center justify-center mb-6">
        {stepIcons[currentStepId] || <Dna className="w-6 h-6 text-primary" />}
      </div>

      {/* Title */}
      <h3 className="text-lg font-bold font-['Saira_Semi_Condensed',sans-serif] text-white mb-1">
        {formData.lensName || 'Building Your Lens'}
      </h3>
      <p className="text-sm text-[#DDE0E3] font-['Montserrat',sans-serif] mb-6">
        {filledSections} of 6 sections completed
      </p>

      {/* Progress sections */}
      <div className="space-y-2">
        {sections.map(({ label, filled }) => (
          <div
            key={label}
            className="flex items-center gap-3 px-3 py-2 rounded-lg"
          >
            <div className={`w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 ${
              filled ? 'bg-emerald-500' : 'bg-white/10'
            }`}>
              {filled && <Check className="w-3 h-3 text-white" />}
            </div>
            <span className={`text-sm font-['Montserrat',sans-serif] ${
              filled ? 'text-white' : 'text-white/40'
            }`}>
              {label}
            </span>
          </div>
        ))}
      </div>

      {/* Progress bar */}
      <div className="mt-6 pt-4 border-t border-white/10">
        <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
          <div
            className="h-full bg-primary rounded-full transition-all duration-500"
            style={{ width: `${(filledSections / 6) * 100}%` }}
          />
        </div>
      </div>
    </div>
  )
}
