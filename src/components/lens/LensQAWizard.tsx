'use client'

import { useState, useCallback, useMemo, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronLeft, Dna, Loader2, Check, Target, MessageSquare, Users, Compass, Sparkles } from 'lucide-react'
import { sectionCardStagger, sectionCardItem } from '@/lib/animations'
import { Button } from '@/components/ui/button'
import { WizardAccordion } from '@/components/ui/wizard-accordion'
import { StructuredLensEditor, type LensData } from './StructuredLensEditor'
import { LensTestFlow } from './LensTestFlow'
import { parseMarkdownToLensData } from '@/lib/lens/lens-parser'
import { LensSectionCard } from './LensSectionCard'
import { extractTagsFromText, extractToneTag, type SectionTags } from '@/lib/lens/extract-tags'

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

  // Debounced section tags for right panel
  const [sectionTags, setSectionTags] = useState<SectionTags>({
    brand_voice: [], target_audience: [], topics_covered: [],
    tone_style: [], editorial_perspective: [], content_goals: [],
  })
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      setSectionTags({
        brand_voice: extractTagsFromText(formData.brandVoice),
        target_audience: extractTagsFromText(formData.audience),
        topics_covered: extractTagsFromText(formData.topics),
        tone_style: extractToneTag(formData.tone),
        editorial_perspective: extractTagsFromText(formData.perspective),
        content_goals: extractTagsFromText(formData.contentGoals),
      })
    }, 500)
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  }, [formData.brandVoice, formData.audience, formData.topics, formData.tone, formData.perspective, formData.contentGoals])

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
        extraction_method: 'qa',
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
            sectionTags={sectionTags}
          />
        </div>
      </div>
    </div>
  )
}

/* ─── Right Panel Preview Hub ─── */

const SECTION_CARDS_CONFIG = [
  { key: 'brand_voice' as const, title: 'Brand Voice', icon: <MessageSquare className="w-4 h-4 text-primary" />, formField: 'brandVoice' as const, threshold: 20 },
  { key: 'target_audience' as const, title: 'Target Audience', icon: <Users className="w-4 h-4 text-primary" />, formField: 'audience' as const, threshold: 20 },
  { key: 'topics_covered' as const, title: 'Topics & Tone', icon: <Target className="w-4 h-4 text-primary" />, formField: 'topics' as const, threshold: 10 },
  { key: 'editorial_perspective' as const, title: 'Editorial Perspective', icon: <Compass className="w-4 h-4 text-primary" />, formField: 'perspective' as const, threshold: 20 },
  { key: 'content_goals' as const, title: 'Content Goals', icon: <Sparkles className="w-4 h-4 text-primary" />, formField: 'contentGoals' as const, threshold: 20 },
]

function LensPreviewHub({
  currentStepId,
  formData,
  filledSections,
  lensData,
  isGenerating,
  sectionTags,
}: {
  currentStepId: string
  formData: QAFormData
  filledSections: number
  lensData: LensData | null
  isGenerating: boolean
  sectionTags: SectionTags
}) {
  // Determine which sections have enough content to show
  const visibleSections = SECTION_CARDS_CONFIG.filter(
    (s) => formData[s.formField].trim().length > s.threshold
  )

  return (
    <div className="w-full p-6 relative">
      {/* Background DNA decoration */}
      <Dna className="absolute -right-8 -bottom-8 h-64 w-64 text-white opacity-[0.03]" />

      <div className="relative z-10 space-y-4">
        {/* Lens name header (when provided) */}
        {formData.lensName.trim() && (
          <div className="flex items-center gap-3 mb-2">
            <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0">
              <Dna className="w-4 h-4 text-primary" />
            </div>
            <div>
              <h3 className="text-base font-bold font-['Saira_Semi_Condensed',sans-serif] text-white leading-tight">
                {formData.lensName}
              </h3>
              <p className="text-[11px] text-white/40 font-['Montserrat',sans-serif]">
                {filledSections} of 6 sections completed
              </p>
            </div>
          </div>
        )}

        {/* Section cards — stagger cascade */}
        {visibleSections.length > 0 ? (
          <motion.div
            variants={sectionCardStagger}
            initial="hidden"
            animate="visible"
            className="space-y-2.5"
          >
            {visibleSections.map((section) => {
              // Combine tags for Topics & Tone section
              const tags = section.key === 'topics_covered'
                ? [...sectionTags.topics_covered, ...sectionTags.tone_style]
                : sectionTags[section.key]

              // Get the content text for expandable view
              const content = section.key === 'topics_covered'
                ? [formData.topics, formData.tone && `Tone: ${formData.tone}`].filter(Boolean).join('\n\n')
                : section.key === 'content_goals'
                  ? formData.contentGoals
                  : formData[section.formField]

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
        ) : (
          /* Empty state — show when no sections filled */
          <div className="rounded-xl bg-white/5 border border-white/10 p-6 text-center">
            <Dna className="w-8 h-8 text-white/20 mx-auto mb-3" />
            <p className="text-sm text-white/40 font-['Montserrat',sans-serif]">
              Start filling in your lens details to see your brand DNA take shape here.
            </p>
          </div>
        )}

        {/* Progress bar */}
        <div className="pt-2">
          <div className="h-1 bg-white/10 rounded-full overflow-hidden">
            <div
              className="h-full bg-primary rounded-full transition-all duration-500"
              style={{ width: `${(filledSections / 6) * 100}%` }}
            />
          </div>
        </div>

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
                Generating Your Lens
              </h4>
              <p className="text-xs text-white/50 font-['Montserrat',sans-serif]">
                AI is analyzing your answers...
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
