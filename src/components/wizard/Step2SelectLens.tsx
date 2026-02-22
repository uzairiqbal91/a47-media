'use client'

import { useState, useEffect, useMemo } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import type { WizardData, WizardLens } from '@/types/wizard'
import { isLensUsable } from '@/lib/lens/lens-validation'
import { LensSummaryCard } from '@/components/lens/LensSummaryCard'
import { getCardSummary } from '@/lib/lens/types'
import { RecipeCard } from './right-panels/RecipeCard'

interface Step2Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  userId: string
  lenses: WizardLens[]
  nextStep: () => void
  prevStep: () => void
  onRightPanelUpdate: (content: React.ReactNode, key: string) => void
}

export function Step2SelectLens({
  wizardData,
  updateWizardData,
  userId,
  lenses,
  nextStep,
  prevStep,
  onRightPanelUpdate
}: Step2Props) {
  const [selectedLensId, setSelectedLensId] = useState<string | null>(
    wizardData.lens?.id || null
  )
  const [isCreatingRun, setIsCreatingRun] = useState(false)

  // Filter out lenses with empty json_payload
  const validLenses = useMemo(() => {
    return lenses.filter(lens => {
      const currentVersion = lens.lens_versions?.[0]
      if (!currentVersion) return false

      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- json_payload is unstructured; isLensUsable validates at runtime
      return isLensUsable(currentVersion.json_payload as any)
    })
  }, [lenses])

  // Push context accumulator to right panel when lens selection changes
  useEffect(() => {
    const selectedLens = validLenses.find(l => l.id === selectedLensId) || null
    onRightPanelUpdate(
      <RecipeCard article={wizardData.article} lens={selectedLens} format={null} />,
      `step2-lens-${selectedLensId || 'none'}`
    )
  }, [selectedLensId, validLenses, wizardData.article, onRightPanelUpdate])

  const iconColors = ['#FF3C51', '#1A7F7F', '#7B3FF2', '#FFD600', '#12122E', '#0D9B9E']

  const handleSelectLens = (lens: WizardLens) => {
    setSelectedLensId(lens.id)
  }

  const handleContinue = async () => {
    const selectedLens = validLenses.find(l => l.id === selectedLensId)
    if (!selectedLens) return

    setIsCreatingRun(true)
    try {
      const supabase = createClient()

      // If we already have a run (navigating back/forward), update it
      if (wizardData.runId) {
        const { error: updateError } = await supabase
          .from('runs')
          .update({
            lens_version_id: selectedLens.lens_versions[0]?.id,
            format_spec_id: wizardData.format?.id,
          })
          .eq('id', wizardData.runId)

        if (updateError) {
          console.error('Error updating run:', updateError)
        }

        updateWizardData({ lens: selectedLens })
        nextStep()
        return
      }

      // Create new run with article + format + lens
      const { data: run, error: runError } = await supabase
        .from('runs')
        .insert({
          publisher_id: userId,
          lens_version_id: selectedLens.lens_versions[0]?.id,
          format_spec_id: wizardData.format?.id,
          news_id: wizardData.article?.news_id,
          status: 'draft'
        })
        .select()
        .single()

      if (runError) throw runError

      updateWizardData({
        lens: selectedLens,
        runId: run.id
      })
      nextStep()
    } catch (error) {
      console.error('Error creating run:', error)
      alert('Failed to create run. Please try again.')
    } finally {
      setIsCreatingRun(false)
    }
  }

  return (
    <div className="p-8">
      <div className="mb-6">
        <h3 className="text-lg font-bold text-foreground mb-2">
          Select Your House Lens
        </h3>
        <p className="text-muted-foreground">
          Choose the brand voice and style to apply to this content
        </p>
      </div>

      {/* Selected Article Preview */}
      {wizardData.article && (
        <div className="bg-muted/50 rounded-xl p-4 mb-6 border">
          <p className="text-xs font-semibold text-muted-foreground mb-1">
            Transforming Article:
          </p>
          <p className="text-sm font-bold text-foreground line-clamp-1">
            {wizardData.article.title}
          </p>
        </div>
      )}

      {/* Empty State */}
      {validLenses.length === 0 && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-8 mb-6 text-center">
          <svg className="w-16 h-16 text-yellow-500 mx-auto mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
          <h3 className="text-lg font-bold text-foreground mb-2">
            No Complete Lenses Found
          </h3>
          <p className="text-muted-foreground mb-4">
            You need to create a complete lens before generating content. A lens should have at least 3 sections filled with meaningful content.
          </p>
          <Link href="/dashboard/lens/create/qa">
            <Button variant="default">
              Create Your First Lens
            </Button>
          </Link>
        </div>
      )}

      {/* Lenses Grid */}
      {validLenses.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
          {validLenses.map((lens, index) => (
            <LensSummaryCard
              key={lens.id}
              lensName={lens.name}
              cardSummary={getCardSummary(lens.lens_versions[0]?.json_payload)}
              variant="selection"
              isSelected={selectedLensId === lens.id}
              onSelect={() => handleSelectLens(lens)}
              iconColor={iconColors[index % iconColors.length]}
            />
          ))}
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
          disabled={!selectedLensId || isCreatingRun}
        >
          {isCreatingRun ? 'Setting up...' : 'Continue'}
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </Button>
      </div>
    </div>
  )
}
