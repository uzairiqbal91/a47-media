'use client'

import { useState, useMemo } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import type { WizardData } from './ContentWizard'
import { isLensUsable } from '@/lib/lens/lens-validation'

interface Step2Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  userId: string
  lenses: any[]
  nextStep: () => void
  prevStep: () => void
}

export function Step2SelectLens({
  wizardData,
  updateWizardData,
  userId,
  lenses,
  nextStep,
  prevStep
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

      return isLensUsable(currentVersion.json_payload)
    })
  }, [lenses])

  // Generate a 20-word description from lens data
  const getLensDescription = (jsonPayload: any): string => {
    if (!jsonPayload) return 'No description available'

    // Try to extract from brand_voice first, then target_audience
    const text = jsonPayload.brand_voice || jsonPayload.target_audience || jsonPayload.editorial_perspective || ''

    if (!text) return 'No description available'

    // Split into words and take first 20
    const words = text.trim().split(/\s+/)
    const excerpt = words.slice(0, 20).join(' ')

    return words.length > 20 ? `${excerpt}...` : excerpt
  }

  const handleSelectLens = (lens: any) => {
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
          {validLenses.map((lens) => {
          const isSelected = selectedLensId === lens.id
          const currentVersion = lens.lens_versions[0]

          return (
            <button
              key={lens.id}
              onClick={() => handleSelectLens(lens)}
              className={`
                text-left p-6 rounded-xl border-2 transition-all
                ${isSelected
                  ? 'border-primary bg-primary/5 shadow-lg'
                  : 'border hover:border-muted-foreground/30 bg-muted/50'
                }
              `}
            >
              {/* Header */}
              <div className="flex items-start justify-between mb-4">
                <div className="flex-1">
                  <h4 className="font-bold text-foreground mb-1">
                    {lens.name}
                  </h4>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
                      </svg>
                      v{currentVersion?.version_number || 1}
                    </span>
                  </div>
                </div>

                {isSelected ? (
                  <svg className="w-6 h-6 text-primary" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                  </svg>
                ) : (
                  <div className="w-6 h-6 rounded-full border-2 border" />
                )}
              </div>

              {/* Description */}
              <div className="mb-4">
                <p className="text-sm text-muted-foreground line-clamp-2">
                  {getLensDescription(currentVersion?.json_payload)}
                </p>
              </div>

              {/* Status */}
              <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-600">
                Active Lens
              </span>
            </button>
          )
        })}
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
