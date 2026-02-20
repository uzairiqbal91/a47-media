'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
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

  // Lens editing state
  const [lensData, setLensData] = useState<LensData | null>(null)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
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

      // Parse markdown into structured data
      const parsedData = parseMarkdownToLensData(lens_content)
      setLensData(parsedData)
      setHasUnsavedChanges(false)
      setIsGenerating(false)
    } catch (error: any) {
      console.error('Error generating lens:', error)
      setError(error.message || 'Failed to generate lens. Please try again.')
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

    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()

      // Create or update lens
      const { data: lens, error: lensError } = await supabase
        .from('lenses')
        .insert({
          publisher_id: user?.id,
          name: formData.lensName
        })
        .select()
        .single()

      if (lensError) throw lensError

      const metadata = {
        ...lensData,
        extraction_method: 'qa',
        extracted_at: new Date().toISOString(),
        is_definitive: false // Not definitive until user approves final version
      }

      // Create version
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
      setIsSaving(false)

      // Show success feedback
      alert('Lens saved! Continue testing below or refine further.')
    } catch (error: any) {
      console.error('Error saving lens:', error)
      setError(error.message || 'Failed to save lens. Please try again.')
      setIsSaving(false)
    }
  }

  const handleMarkDefinitive = async () => {
    if (!lensData) return

    if (!confirm('Are you satisfied with this lens? This will mark it as your definitive version.')) {
      return
    }

    setIsSaving(true)
    setError(null)

    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()

      // Create or update lens
      const { data: lens, error: lensError } = await supabase
        .from('lenses')
        .upsert({
          publisher_id: user?.id,
          name: formData.lensName
        })
        .select()
        .single()

      if (lensError) throw lensError

      // Mark all previous versions as not definitive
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

      // Create final version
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

      // Redirect to lenses page
      router.push('/dashboard/lens')
    } catch (error: any) {
      console.error('Error saving final lens:', error)
      setError(error.message || 'Failed to save lens. Please try again.')
      setIsSaving(false)
    }
  }

  // Q&A Form Rendering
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
                className="w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-primary focus:outline-none transition-colors"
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
                className="w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-primary focus:outline-none transition-colors resize-none"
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
                className="w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-primary focus:outline-none transition-colors resize-none"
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
                className="w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-primary focus:outline-none transition-colors resize-none"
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
                className="w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-primary focus:outline-none transition-colors"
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
                className="w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-primary focus:outline-none transition-colors resize-none"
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
                className="w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-primary focus:outline-none transition-colors resize-none"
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

  // If lens has been generated, show editor + test flow
  if (lensData) {
    return (
      <div className="max-w-5xl mx-auto">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-neutral-900 mb-2">
            {formData.lensName}
          </h1>
          <p className="text-neutral-600">
            Review and refine your lens, then test it with sample articles below
          </p>
        </div>

        {error && (
          <div className="mb-6 bg-red-50 border border-red-200 rounded-xl p-4">
            <p className="text-sm text-red-700">{error}</p>
          </div>
        )}

        {/* Lens Editor */}
        <div className="mb-8">
          <h2 className="text-xl font-bold text-neutral-900 mb-4">Your Lens</h2>
          <StructuredLensEditor
            lensData={lensData}
            onChange={handleLensDataChange}
            disabled={isSaving}
          />
        </div>

        {/* Save Button */}
        <div className="mb-8 flex items-center justify-center gap-4">
          <Button
            variant="outline"
            size="lg"
            onClick={handleSave}
            disabled={!hasUnsavedChanges || isSaving}
            isLoading={isSaving}
          >
            Save Version
          </Button>
          <Button
            variant="default"
            size="lg"
            onClick={handleMarkDefinitive}
            disabled={isSaving}
            isLoading={isSaving}
          >
            Save as Definitive & Finish
          </Button>
        </div>

        {/* Test Section */}
        <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-8">
          <h2 className="text-xl font-bold text-neutral-900 mb-4">Test Your Lens</h2>
          <LensTestFlow
            lensData={lensData}
            showActions={false}
          />
        </div>
      </div>
    )
  }

  // Q&A Form Flow
  return (
    <div className="max-w-3xl mx-auto">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-neutral-900 mb-2">
          Create Lens via Q&A
        </h1>
        <p className="text-neutral-600">
          Answer a few questions to help us understand your unique voice and perspective
        </p>
      </div>

      {error && (
        <div className="mb-6 bg-red-50 border border-red-200 rounded-xl p-4">
          <p className="text-sm text-red-700">{error}</p>
        </div>
      )}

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
            className="h-full bg-primary transition-all duration-300"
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
            variant="default"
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
            variant="default"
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
    </div>
  )
}
