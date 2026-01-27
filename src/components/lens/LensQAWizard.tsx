'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/Button'
import { LensTestFlow } from './LensTestFlow'

interface QAFormData {
  lensName: string
  brandVoice: string
  audience: string
  topics: string
  tone: string
  perspective: string
  contentGoals: string
}

export function LensQAWizard() {
  const router = useRouter()
  const [step, setStep] = useState(1)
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

  // Test flow state
  const [generatedLensContent, setGeneratedLensContent] = useState<string | null>(null)
  const [showTestFlow, setShowTestFlow] = useState(false)
  const [isSaving, setIsSaving] = useState(false)

  const updateFormData = (field: keyof QAFormData, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const canProceed = () => {
    switch (step) {
      case 1:
        return formData.lensName.trim().length > 0
      case 2:
        return formData.brandVoice.trim().length > 20
      case 3:
        return formData.audience.trim().length > 20
      case 4:
        return formData.topics.trim().length > 10 && formData.tone.trim().length > 0
      case 5:
        return formData.perspective.trim().length > 20
      case 6:
        return formData.contentGoals.trim().length > 20
      default:
        return false
    }
  }

  const handleNext = () => {
    if (step < 6) setStep(step + 1)
  }

  const handleBack = () => {
    if (step > 1) setStep(step - 1)
  }

  const handleGenerate = async () => {
    setIsGenerating(true)
    setError(null)

    try {
      // Call AI API to generate lens content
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

      // Store generated content and show test flow
      setGeneratedLensContent(lens_content)
      setShowTestFlow(true)
      setIsGenerating(false)
    } catch (error: any) {
      console.error('Error generating lens:', error)
      setError(error.message || 'Failed to generate lens. Please try again.')
      setIsGenerating(false)
    }
  }

  const handleApproveTest = async () => {
    if (!generatedLensContent) return

    setIsSaving(true)
    setError(null)

    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()

      // Create lens
      const { data: lens, error: lensError } = await supabase
        .from('lenses')
        .insert({
          publisher_id: user?.id,
          name: formData.lensName
        })
        .select()
        .single()

      if (lensError) throw lensError

      // Store Q&A metadata with test approval flag
      const qaMetadata = {
        ...formData,
        extraction_method: 'qa',
        extracted_at: new Date().toISOString(),
        test_approved: true,
      }

      // Create first version
      const { error: versionError } = await supabase
        .from('lens_versions')
        .insert({
          lens_id: lens.id,
          version_number: 1,
          markdown_content: generatedLensContent,
          json_payload: qaMetadata,
          is_current: true
        })

      if (versionError) throw versionError

      // Redirect to lens detail
      router.push(`/dashboard/lens/${lens.id}`)
    } catch (error: any) {
      console.error('Error saving lens:', error)
      setError(error.message || 'Failed to save lens. Please try again.')
      setIsSaving(false)
    }
  }

  const handleRejectTest = () => {
    // Go back to editing - reset the test flow
    setShowTestFlow(false)
    setGeneratedLensContent(null)
    // User can modify Q&A answers and regenerate
  }

  const renderStep = () => {
    switch (step) {
      case 1:
        return (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-neutral-900 mb-2">
                What would you like to name this lens?
              </label>
              <input
                type="text"
                value={formData.lensName}
                onChange={(e) => updateFormData('lensName', e.target.value)}
                className="w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-brand focus:outline-none transition-colors"
                placeholder="e.g., Tech Trends Lens, Climate Action Voice, etc."
              />
              <p className="mt-2 text-xs text-neutral-500">
                Choose a descriptive name that reflects this lens's purpose
              </p>
            </div>
          </div>
        )

      case 2:
        return (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-neutral-900 mb-2">
                How would you describe your brand voice and personality?
              </label>
              <textarea
                value={formData.brandVoice}
                onChange={(e) => updateFormData('brandVoice', e.target.value)}
                rows={6}
                className="w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-brand focus:outline-none transition-colors resize-none"
                placeholder="Describe your brand's personality, values, and how you want to sound. Are you authoritative, playful, analytical, empathetic? What makes your voice unique?"
              />
              <p className="mt-2 text-xs text-neutral-500">
                Be specific about tone, personality traits, and core values (min. 20 characters)
              </p>
            </div>
          </div>
        )

      case 3:
        return (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-neutral-900 mb-2">
                Who is your target audience?
              </label>
              <textarea
                value={formData.audience}
                onChange={(e) => updateFormData('audience', e.target.value)}
                rows={6}
                className="w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-brand focus:outline-none transition-colors resize-none"
                placeholder="Describe your ideal readers. What are their interests, demographics, knowledge level, and pain points? What do they care about?"
              />
              <p className="mt-2 text-xs text-neutral-500">
                Help us understand who you're writing for (min. 20 characters)
              </p>
            </div>
          </div>
        )

      case 4:
        return (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-neutral-900 mb-2">
                What topics do you typically cover?
              </label>
              <textarea
                value={formData.topics}
                onChange={(e) => updateFormData('topics', e.target.value)}
                rows={4}
                className="w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-brand focus:outline-none transition-colors resize-none"
                placeholder="e.g., Technology trends, startup ecosystems, AI developments, sustainable tech..."
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-neutral-900 mb-2">
                What's your preferred tone?
              </label>
              <select
                value={formData.tone}
                onChange={(e) => updateFormData('tone', e.target.value)}
                className="w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-brand focus:outline-none transition-colors"
              >
                <option value="">Select a tone...</option>
                <option value="professional">Professional & Authoritative</option>
                <option value="conversational">Conversational & Friendly</option>
                <option value="analytical">Analytical & Data-Driven</option>
                <option value="inspiring">Inspiring & Motivational</option>
                <option value="educational">Educational & Informative</option>
                <option value="witty">Witty & Engaging</option>
              </select>
            </div>
          </div>
        )

      case 5:
        return (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-neutral-900 mb-2">
                What's your editorial perspective or angle?
              </label>
              <textarea
                value={formData.perspective}
                onChange={(e) => updateFormData('perspective', e.target.value)}
                rows={6}
                className="w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-brand focus:outline-none transition-colors resize-none"
                placeholder="How do you approach stories? Do you focus on human impact, business implications, technical deep-dives, future trends? What unique angle do you bring?"
              />
              <p className="mt-2 text-xs text-neutral-500">
                Explain your unique take on news and stories (min. 20 characters)
              </p>
            </div>
          </div>
        )

      case 6:
        return (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-neutral-900 mb-2">
                What are your content goals?
              </label>
              <textarea
                value={formData.contentGoals}
                onChange={(e) => updateFormData('contentGoals', e.target.value)}
                rows={6}
                className="w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-brand focus:outline-none transition-colors resize-none"
                placeholder="What do you want your content to achieve? Educate, inspire action, drive decisions, build community? How do you measure success?"
              />
              <p className="mt-2 text-xs text-neutral-500">
                Define what you want readers to think, feel, or do (min. 20 characters)
              </p>
            </div>
          </div>
        )

      default:
        return null
    }
  }

  return (
    <div className="max-w-3xl mx-auto">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-neutral-900 mb-2">
          Create Lens via Q&A
        </h1>
        <p className="text-neutral-600">
          {showTestFlow
            ? 'Test your generated lens to ensure it captures your authentic voice'
            : 'Answer a few questions to help us understand your unique voice and perspective'
          }
        </p>
      </div>

      {/* Error Message */}
      {error && (
        <div className="mb-6 bg-red-50 border border-red-200 rounded-xl p-4">
          <p className="text-sm text-red-700">{error}</p>
        </div>
      )}

      {/* Show Test Flow or Q&A Form */}
      {showTestFlow && generatedLensContent ? (
        <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-8">
          <LensTestFlow
            lensMarkdown={generatedLensContent}
            onApprove={handleApproveTest}
            onReject={handleRejectTest}
            showActions={true}
          />
          {isSaving && (
            <div className="mt-6 text-center">
              <div className="inline-flex items-center gap-2 text-brand">
                <svg className="animate-spin h-5 w-5" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
                <span className="font-semibold">Saving your lens...</span>
              </div>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Progress Bar */}
          <div className="mb-8">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-semibold text-neutral-700">
                Step {step} of 6
              </span>
              <span className="text-sm text-neutral-500">
                {Math.round((step / 6) * 100)}% Complete
              </span>
            </div>
            <div className="h-2 bg-neutral-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-brand transition-all duration-300"
                style={{ width: `${(step / 6) * 100}%` }}
              />
            </div>
          </div>

          {/* Form */}
          <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-8 mb-6">
            {renderStep()}
          </div>

          {/* Navigation */}
          <div className="flex items-center justify-between">
            <Button
              variant="ghost"
              size="lg"
              onClick={handleBack}
              disabled={step === 1 || isGenerating}
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
              Back
            </Button>

            {step < 6 ? (
              <Button
                variant="primary"
                size="lg"
                onClick={handleNext}
                disabled={!canProceed()}
              >
                Next
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </Button>
            ) : (
              <Button
                variant="primary"
                size="lg"
                onClick={handleGenerate}
                disabled={!canProceed() || isGenerating}
                isLoading={isGenerating}
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
                {isGenerating ? 'Generating Lens...' : 'Generate Lens'}
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
