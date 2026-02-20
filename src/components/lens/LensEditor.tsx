'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { StructuredLensEditor, type LensData } from './StructuredLensEditor'
import { LensTestFlow } from './LensTestFlow'
import { validateLensData } from '@/lib/lens/lens-validation'
import type { CardSummary } from '@/lib/lens/types'

interface LensEditorProps {
  lensId: string
  lensName: string
  currentVersionId: string
  currentVersionNumber: number
  initialData: any
}

export function LensEditor({
  lensId,
  lensName,
  currentVersionNumber,
  initialData
}: LensEditorProps) {
  const router = useRouter()
  const [lensData, setLensData] = useState<LensData>(initialData as LensData)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleLensDataChange = (updatedData: LensData) => {
    setLensData(updatedData)
    setHasUnsavedChanges(true)
  }

  const handleSave = async () => {
    if (!hasUnsavedChanges) return

    setIsSaving(true)
    setError(null)

    try {
      const supabase = createClient()

      // Mark all versions as not current
      await supabase
        .from('lens_versions')
        .update({ is_current: false })
        .eq('lens_id', lensId)

      const metadata = {
        ...lensData,
        ...initialData,
        extracted_at: new Date().toISOString(),
        is_definitive: false
      }

      // Create new version
      const { error: versionError } = await supabase
        .from('lens_versions')
        .insert({
          lens_id: lensId,
          version_number: currentVersionNumber + 1,
          json_payload: metadata,
          is_current: true,
          is_definitive: false
        })

      if (versionError) throw versionError

      setHasUnsavedChanges(false)
      setIsSaving(false)
      alert('Version saved! Continue testing below or refine further.')
      router.refresh()
    } catch (error: any) {
      console.error('Error saving lens:', error)
      setError(error.message || 'Failed to save lens. Please try again.')
      setIsSaving(false)
    }
  }

  const handleMarkDefinitive = async () => {
    // Validate lens data before marking as definitive
    const validation = validateLensData(lensData)

    if (!validation.isValid) {
      setError(validation.errors.join(' '))
      alert(`Cannot mark as definitive:\n\n${validation.errors.join('\n')}`)
      return
    }

    if (!confirm('Are you satisfied with this lens? This will mark it as your definitive version.')) {
      return
    }

    setIsSaving(true)
    setError(null)

    try {
      const supabase = createClient()

      // Mark all previous versions as not definitive
      await supabase
        .from('lens_versions')
        .update({ is_definitive: false, is_current: false })
        .eq('lens_id', lensId)

      // Generate card summary for listing display
      let summaryData: CardSummary | null = null
      try {
        const summaryResponse = await fetch('/api/lens/generate-card-summary', {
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
        if (summaryResponse.ok) {
          const { card_summary } = await summaryResponse.json()
          summaryData = card_summary
        }
      } catch {
        // Card summary generation failed — save proceeds without it
      }

      const metadata = {
        ...lensData,
        ...initialData,
        extracted_at: new Date().toISOString(),
        is_definitive: true,
        ...(summaryData ? { card_summary: summaryData } : {}),
      }

      // Create final version
      const { error: versionError } = await supabase
        .from('lens_versions')
        .insert({
          lens_id: lensId,
          version_number: currentVersionNumber + 1,
          json_payload: metadata,
          is_current: true,
          is_definitive: true
        })

      if (versionError) throw versionError

      // Redirect to lens detail page
      router.push(`/dashboard/lens/${lensId}`)
    } catch (error: any) {
      console.error('Error saving final lens:', error)
      setError(error.message || 'Failed to save lens. Please try again.')
      setIsSaving(false)
    }
  }

  return (
    <div>
      {/* Header */}
      <div className="mb-8">
        <Link
          href={`/dashboard/lens/${lensId}`}
          className="inline-flex items-center gap-2 text-muted-foreground hover:text-primary mb-4 transition-colors"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to Lens
        </Link>
        <h1 className="text-3xl font-bold text-foreground mb-2">
          Edit: {lensName}
        </h1>
        <p className="text-muted-foreground">
          Refine your lens, test it, and save when you're satisfied
        </p>
      </div>

      {error && (
        <div className="mb-6 bg-destructive/5 border border-destructive/20 rounded-xl p-4">
          <p className="text-sm text-destructive">{error}</p>
        </div>
      )}

      {/* Lens Editor */}
      <div className="mb-8">
        <h2 className="text-xl font-bold text-foreground mb-4">Your Lens</h2>
        <StructuredLensEditor
          lensData={lensData}
          onChange={handleLensDataChange}
          disabled={isSaving}
        />
      </div>

      {/* Save Buttons */}
      <div className="mb-8 flex items-center justify-center gap-4">
        <Link href={`/dashboard/lens/${lensId}`}>
          <Button variant="ghost" size="lg">
            Cancel
          </Button>
        </Link>
        <Button
          variant="outline"
          size="lg"
          onClick={handleSave}
          disabled={!hasUnsavedChanges || isSaving}
        >
          {isSaving ? 'Saving...' : 'Save Version'}
        </Button>
        <Button
          variant="default"
          size="lg"
          onClick={handleMarkDefinitive}
          disabled={isSaving}
        >
          {isSaving ? 'Saving...' : 'Save as Definitive & Finish'}
        </Button>
      </div>

      {/* Test Section */}
      <div className="rounded-lg border bg-card p-8">
        <h2 className="text-xl font-bold text-foreground mb-4">Test Your Lens</h2>
        <LensTestFlow
          lensData={lensData}
          showActions={false}
        />
      </div>
    </div>
  )
}
