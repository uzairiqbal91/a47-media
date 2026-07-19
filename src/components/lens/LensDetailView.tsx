'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useAdHocCreateHref } from '@/components/dashboard/AdHocCreateProvider'
import { createClient } from '@/lib/supabase/client'
import { ChevronLeft, Dna, Save, CheckCircle, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { StructuredLensEditor, type LensData } from './StructuredLensEditor'
import { LensTestFlow } from './LensTestFlow'
import { LensNameEditor } from './LensNameEditor'
import { LensSummaryCard } from './LensSummaryCard'
import { validateLensData } from '@/lib/lens/lens-validation'
import type { CardSummary } from '@/lib/lens/types'

interface LensDetailViewProps {
  lensId: string
  lensName: string
  currentVersionNumber: number
  initialData: LensData | null
  cardSummary: CardSummary | null
  isDefinitive: boolean
}

export function LensDetailView({
  lensId,
  lensName,
  currentVersionNumber,
  initialData,
  cardSummary,
  isDefinitive,
}: LensDetailViewProps) {
  const router = useRouter()
  // Phase 1.5 (D2) — staff "Use This Lens" lands in the agentic home; non-staff keep the wizard.
  const createHref = useAdHocCreateHref(`/dashboard/create?lens=${lensId}`)
  const [lensData, setLensData] = useState<LensData>(
    initialData || {
      brand_voice: '',
      target_audience: '',
      topics_covered: '',
      tone_style: '',
      editorial_perspective: '',
      content_goals: '',
    }
  )
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [testOutput, setTestOutput] = useState<string | null>(null)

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
        extracted_at: new Date().toISOString(),
        is_definitive: false,
        ...(cardSummary ? { card_summary: cardSummary } : {}),
      }

      // Create new version
      const { error: versionError } = await supabase
        .from('lens_versions')
        .insert({
          lens_id: lensId,
          version_number: currentVersionNumber + 1,
          json_payload: metadata,
          is_current: true,
          is_definitive: false,
        })

      if (versionError) throw versionError

      setHasUnsavedChanges(false)
      setIsSaving(false)
      router.refresh()
    } catch (err: any) {
      console.error('Error saving lens:', err)
      setError(err.message || 'Failed to save lens. Please try again.')
      setIsSaving(false)
    }
  }

  const handleMarkDefinitive = async () => {
    const validation = validateLensData(lensData)

    if (!validation.isValid) {
      setError(validation.errors.join(' '))
      return
    }

    if (!confirm('Are you satisfied with this lens? This will mark it as your definitive version.')) {
      return
    }

    setIsSaving(true)
    setError(null)

    try {
      const supabase = createClient()

      // Mark all previous versions as not definitive/current
      await supabase
        .from('lens_versions')
        .update({ is_definitive: false, is_current: false })
        .eq('lens_id', lensId)

      // Generate card summary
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
          is_definitive: true,
        })

      if (versionError) throw versionError

      // Redirect to listing page
      router.push('/dashboard/lens')
    } catch (err: any) {
      console.error('Error saving final lens:', err)
      setError(err.message || 'Failed to save lens. Please try again.')
      setIsSaving(false)
    }
  }

  return (
    <div className="flex flex-col h-full">
      {/* Sub-header */}
      <div className="h-14 border-b border-border flex items-center justify-between px-6 flex-shrink-0">
        <Link
          href="/dashboard/lens"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
          <span className="font-sans font-medium">Back</span>
        </Link>

        <div className="flex-1 flex justify-center">
          <LensNameEditor lensId={lensId} initialName={lensName} />
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleSave}
            disabled={!hasUnsavedChanges || isSaving}
            className="gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            {isSaving ? 'Saving...' : 'Save Changes'}
          </Button>
          <Button
            size="sm"
            onClick={handleMarkDefinitive}
            disabled={isSaving}
            className="gap-1.5 bg-primary hover:bg-primary/85"
          >
            <CheckCircle className="w-3.5 h-3.5" />
            {isSaving ? 'Saving...' : 'Approve & Finish'}
          </Button>
        </div>
      </div>

      {/* Error banner */}
      {error && (
        <div className="mx-6 mt-4 bg-destructive/5 border border-destructive/20 rounded-lg p-3">
          <p className="text-sm text-destructive">{error}</p>
        </div>
      )}

      {/* Two-panel layout */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Panel — Editor + Test */}
        <div className="w-full lg:w-[60%] border-r border-border overflow-y-auto p-6 space-y-8">
          {/* Accordion Editor */}
          <div>
            <h2 className="text-lg font-display font-bold text-foreground mb-4">
              Your Lens
            </h2>
            <StructuredLensEditor
              lensData={lensData}
              onChange={handleLensDataChange}
              disabled={isSaving}
            />
          </div>

          {/* Test Section */}
          <div className="rounded-lg border bg-card p-6">
            <LensTestFlow
              lensData={lensData}
              onTransformComplete={(snippet) => setTestOutput(snippet)}
              showActions={false}
            />
          </div>
        </div>

        {/* Right Panel — Navy Preview */}
        <div className="hidden lg:flex lg:w-[40%] bg-secondary overflow-y-auto">
          <div className="w-full p-6 relative">
            <Dna className="absolute -right-8 -bottom-8 h-64 w-64 text-white opacity-[0.03]" />
            <div className="relative z-10 space-y-4">
              {/* Summary Card */}
              <LensSummaryCard
                lensName={lensName}
                cardSummary={cardSummary}
                variant="wizard"
              />

              {/* Sample Output (shown after test transform) */}
              {testOutput && (
                <div className="rounded-lg bg-white/5 border border-white/10 p-4">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-white/50 font-sans">
                    Sample Output
                  </span>
                  <p className="mt-2 text-sm leading-relaxed font-sans italic text-white/90">
                    &ldquo;{testOutput}&rdquo;
                  </p>
                </div>
              )}

              {/* Status Badge */}
              <div className="rounded-lg bg-white/5 border border-white/10 p-4">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-white/50 font-sans">
                  Status
                </span>
                <div className="mt-2">
                  {isDefinitive ? (
                    <Badge className="bg-emerald-500/20 text-emerald-400 border-emerald-500/30 font-semibold">
                      <CheckCircle className="w-3 h-3 mr-1" />
                      Definitive
                    </Badge>
                  ) : (
                    <Badge className="bg-amber-500/20 text-amber-400 border-amber-500/30 font-semibold">
                      <Sparkles className="w-3 h-3 mr-1" />
                      Draft
                    </Badge>
                  )}
                </div>
                <p className="mt-2 text-xs text-white/40 font-sans">
                  Version {currentVersionNumber}
                </p>
              </div>

              {/* Use This Lens */}
              <Link href={createHref} className="block">
                <Button
                  variant="outline"
                  className="w-full border-white/20 text-white hover:bg-white/10 hover:text-white gap-2"
                >
                  <Sparkles className="w-4 h-4" />
                  Use This Lens
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
