'use client'

import { useState, useEffect, useMemo } from 'react'
import Link from 'next/link'
import { Dna, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { WizardData, WizardLens } from '@/types/wizard'
import { isLensUsable } from '@/lib/lens/lens-validation'
import { getCardSummary } from '@/lib/lens/types'
import { WizardCard } from './right-panels/WizardCard'
import { CardSlider } from './right-panels/CardSlider'
import { RightPanelLayout } from './right-panels/RightPanelLayout'

const ICON_COLORS = ['#FF3C51', '#1A7F7F', '#7B3FF2', '#FFD600', '#12122E', '#0D9B9E']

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
  lenses,
  nextStep,
  prevStep,
  onRightPanelUpdate
}: Step2Props) {
  const [selectedLensId, setSelectedLensId] = useState<string | null>(
    wizardData.lens?.id || null
  )

  // Filter out lenses with empty json_payload
  const validLenses = useMemo(() => {
    return lenses.filter(lens => {
      const currentVersion = lens.lens_versions?.[0]
      if (!currentVersion) return false

      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- json_payload is unstructured; isLensUsable validates at runtime
      return isLensUsable(currentVersion.json_payload as any)
    })
  }, [lenses])

  const selectedIndex = validLenses.findIndex(l => l.id === selectedLensId)

  // Push CardSlider to right panel when lens selection changes
  useEffect(() => {
    if (validLenses.length === 0) return

    const cards = validLenses.map((lens, index) => {
      const currentVersion = lens.lens_versions?.[0]
      const payload = (currentVersion?.json_payload || {}) as Record<string, unknown>
      const cardSummary = getCardSummary(payload)
      const color = ICON_COLORS[index % ICON_COLORS.length]

      const badges: Array<{ label: string; variant: 'primary' | 'secondary' | 'accent' | 'muted' }> = []
      if (cardSummary?.topics) {
        cardSummary.topics.slice(0, 3).forEach(topic => {
          badges.push({ label: topic, variant: 'secondary' })
        })
      }

      return (
        <WizardCard
          key={lens.id}
          icon={
            <Dna className="w-5 h-5" style={{ color }} />
          }
          title={lens.name}
          subtitle={cardSummary?.tone || undefined}
          description={cardSummary?.summary || undefined}
          badges={badges}
          selected={selectedLensId === lens.id}
          onClick={() => setSelectedLensId(lens.id)}
        />
      )
    })

    onRightPanelUpdate(
      <RightPanelLayout label="House Lens">
        <CardSlider
          activeIndex={Math.max(0, selectedIndex)}
          onIndexChange={(i) => setSelectedLensId(validLenses[i]?.id || null)}
        >
          {cards}
        </CardSlider>
      </RightPanelLayout>,
      `step2-lens-carousel-${selectedLensId}`
    )
  }, [selectedLensId, selectedIndex, validLenses, onRightPanelUpdate])

  const handleContinue = () => {
    const selectedLens = validLenses.find(l => l.id === selectedLensId)
    if (!selectedLens) return

    updateWizardData({ lens: selectedLens })
    nextStep()
  }

  return (
    <div className="p-8">
      <div className="mb-6">
        <h3 className="text-lg font-bold text-foreground mb-2 font-['Saira_Semi_Condensed',sans-serif]">
          Select Your House Lens
        </h3>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          Choose the brand voice and style to apply to this content
        </p>
      </div>

      {/* Empty State */}
      {validLenses.length === 0 && (
        <div className="bg-muted/50 border rounded-xl p-8 mb-6 text-center">
          <Dna className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-bold text-foreground mb-2 font-['Saira_Semi_Condensed',sans-serif]">
            No Complete Lenses Found
          </h3>
          <p className="text-sm text-muted-foreground mb-4 font-['Montserrat',sans-serif]">
            You need to create a complete lens before generating content. A lens should have at least 3 sections filled with meaningful content.
          </p>
          <Link href="/dashboard/lens/create/qa">
            <Button variant="default">
              Create Your First Lens
            </Button>
          </Link>
        </div>
      )}

      {/* Lens List — simple vertical list with icon + name */}
      {validLenses.length > 0 && (
        <div className="space-y-2 mb-8">
          {validLenses.map((lens, index) => {
            const isSelected = selectedLensId === lens.id
            const color = ICON_COLORS[index % ICON_COLORS.length]

            return (
              <button
                key={lens.id}
                onClick={() => setSelectedLensId(lens.id)}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-left transition-all ${
                  isSelected
                    ? 'bg-primary/5 border-2 border-primary'
                    : 'bg-background/60 border border-border hover:bg-muted/50 hover:border-muted-foreground/20'
                }`}
              >
                <div
                  className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0"
                  style={{ backgroundColor: `${color}15` }}
                >
                  <Dna className="w-4 h-4" style={{ color }} />
                </div>
                <span className="flex-1 text-sm font-semibold text-foreground font-['Saira_Semi_Condensed',sans-serif] truncate">
                  {lens.name}
                </span>
                {isSelected && (
                  <Check className="w-4 h-4 text-primary flex-shrink-0" />
                )}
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
          disabled={!selectedLensId}
        >
          Continue
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </Button>
      </div>
    </div>
  )
}
