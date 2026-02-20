'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { StructuredLensEditor, type LensData } from './StructuredLensEditor'
import { LensTestFlow } from './LensTestFlow'
import { parseMarkdownToLensData } from '@/lib/lens/lens-parser'

export function LensSamplesWizard() {
  const router = useRouter()
  const [lensName, setLensName] = useState('')
  const [samples, setSamples] = useState<string[]>(['', '', ''])
  const [isGenerating, setIsGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)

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

  const canGenerate = () => {
    return (
      lensName.trim().length > 0 &&
      samples.filter(s => s.trim().length >= 100).length >= 3
    )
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
      const validSamples = samples.filter(s => s.trim().length >= 100)

      // Create lens
      const { data: lens, error: lensError } = await supabase
        .from('lenses')
        .insert({ publisher_id: user?.id, name: lensName })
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
      const validSamples = samples.filter(s => s.trim().length >= 100)

      // Create or update lens
      const { data: lens, error: lensError } = await supabase
        .from('lenses')
        .upsert({ publisher_id: user?.id, name: lensName })
        .select()
        .single()

      if (lensError) throw lensError

      // Mark all previous versions as not definitive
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

  // If lens has been generated, show editor + test flow
  if (lensData) {
    return (
      <div className="max-w-5xl mx-auto">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-neutral-900 mb-2">
            {lensName}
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

        {/* Save Buttons */}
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

  // Sample input form
  return (
    <div className="max-w-4xl mx-auto">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-neutral-900 mb-2">
          Create Lens from Samples
        </h1>
        <p className="text-neutral-600">
          Provide 3-5 examples of your best content, and we'll analyze your unique voice and style
        </p>
      </div>

      {error && (
        <div className="mb-6 bg-red-50 border border-red-200 rounded-xl p-4">
          <p className="text-sm text-red-700">{error}</p>
        </div>
      )}

      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-6 mb-6">
        <label className="block text-sm font-semibold text-neutral-900 mb-2">
          Lens Name
        </label>
        <input
          type="text"
          value={lensName}
          onChange={(e) => setLensName(e.target.value)}
          className="w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-primary focus:outline-none transition-colors"
          placeholder="e.g., Tech Trends Lens, Climate Action Voice, etc."
        />
      </div>

      <div className="space-y-6 mb-6">
        {samples.map((sample, index) => (
          <div
            key={index}
            className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-6"
          >
            <div className="flex items-center justify-between mb-3">
              <label className="text-sm font-semibold text-neutral-900">
                Sample {index + 1} {index < 3 && <span className="text-red-500">*</span>}
              </label>
              {index >= 3 && (
                <button
                  onClick={() => removeSample(index)}
                  className="text-red-500 hover:text-red-700 text-sm font-semibold transition-colors"
                >
                  Remove
                </button>
              )}
            </div>
            <textarea
              value={sample}
              onChange={(e) => updateSample(index, e.target.value)}
              rows={8}
              className="w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-primary focus:outline-none transition-colors resize-none"
              placeholder="Paste a complete piece of your content here (min. 100 characters). This could be an article, newsletter, social post, or any writing that represents your voice..."
            />
            <div className="mt-2 flex items-center justify-between text-xs">
              <span className={sample.trim().length >= 100 ? 'text-emerald-600' : 'text-neutral-500'}>
                {sample.trim().length} / 100 characters minimum
              </span>
              {sample.trim().length >= 100 && (
                <span className="text-emerald-600 font-semibold">✓ Valid</span>
              )}
            </div>
          </div>
        ))}
      </div>

      {samples.length < 5 && (
        <div className="mb-8 text-center">
          <Button variant="outline" size="lg" onClick={addSample}>
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
            </svg>
            Add Another Sample (Optional)
          </Button>
          <p className="mt-2 text-xs text-neutral-500">
            You can provide up to 5 samples. More samples = better accuracy.
          </p>
        </div>
      )}

      <div className="bg-gradient-to-r from-brand/5 to-brand/10 rounded-2xl border border-primary/20 p-6 mb-8">
        <div className="flex items-start gap-3">
          <svg className="w-6 h-6 text-primary flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <div>
            <h3 className="font-semibold text-neutral-900 mb-1">Tips for Best Results</h3>
            <ul className="text-sm text-neutral-700 space-y-1">
              <li>• Provide complete, finished pieces (not drafts or fragments)</li>
              <li>• Choose content that best represents your brand voice</li>
              <li>• Include variety in topics and formats if possible</li>
              <li>• Longer samples (300+ words) work better for analysis</li>
              <li>• Ensure samples are your original work</li>
            </ul>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between">
        <Button
          variant="ghost"
          size="lg"
          onClick={() => router.push('/dashboard/lens')}
          disabled={isGenerating}
        >
          Cancel
        </Button>

        <Button
          variant="default"
          size="lg"
          onClick={handleGenerate}
          disabled={!canGenerate() || isGenerating}
          isLoading={isGenerating}
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
          </svg>
          {isGenerating ? 'Analyzing & Generating...' : 'Generate Lens'}
        </Button>
      </div>
    </div>
  )
}
