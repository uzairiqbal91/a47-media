'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import type { WizardData } from './ContentWizard'

interface Step2Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  lenses: any[]
  nextStep: () => void
  prevStep: () => void
}

export function Step2SelectLens({
  wizardData,
  updateWizardData,
  lenses,
  nextStep,
  prevStep
}: Step2Props) {
  const [selectedLensId, setSelectedLensId] = useState<string | null>(
    wizardData.lens?.id || null
  )

  const handleSelectLens = (lens: any) => {
    setSelectedLensId(lens.id)
  }

  const handleContinue = () => {
    const selectedLens = lenses.find(l => l.id === selectedLensId)
    if (selectedLens) {
      updateWizardData({ lens: selectedLens })
      nextStep()
    }
  }

  return (
    <div className="p-8">
      <div className="mb-6">
        <h3 className="text-lg font-bold text-neutral-900 mb-2">
          Select Your House Lens
        </h3>
        <p className="text-neutral-600">
          Choose the brand voice and style to apply to this content
        </p>
      </div>

      {/* Selected Article Preview */}
      {wizardData.article && (
        <div className="bg-neutral-50 rounded-xl p-4 mb-6 border border-neutral-200">
          <p className="text-xs font-semibold text-neutral-500 mb-1">
            Transforming Article:
          </p>
          <p className="text-sm font-bold text-neutral-900 line-clamp-1">
            {wizardData.article.title}
          </p>
        </div>
      )}

      {/* Lenses Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
        {lenses.map((lens) => {
          const isSelected = selectedLensId === lens.id
          const currentVersion = lens.lens_versions[0]

          return (
            <button
              key={lens.id}
              onClick={() => handleSelectLens(lens)}
              className={`
                text-left p-6 rounded-xl border-2 transition-all
                ${isSelected
                  ? 'border-brand bg-brand/5 shadow-lg'
                  : 'border-neutral-200 hover:border-neutral-300 bg-white/60'
                }
              `}
            >
              {/* Header */}
              <div className="flex items-start justify-between mb-4">
                <div className="flex-1">
                  <h4 className="font-bold text-neutral-900 mb-1">
                    {lens.name}
                  </h4>
                  <div className="flex items-center gap-2 text-xs text-neutral-500">
                    <span className="flex items-center gap-1">
                      <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
                      </svg>
                      v{currentVersion?.version_number || 1}
                    </span>
                  </div>
                </div>

                {isSelected ? (
                  <svg className="w-6 h-6 text-brand" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                  </svg>
                ) : (
                  <div className="w-6 h-6 rounded-full border-2 border-neutral-300" />
                )}
              </div>

              {/* Icon */}
              <div className="w-12 h-12 bg-brand/10 rounded-xl flex items-center justify-center mb-4">
                <svg className="w-6 h-6 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                </svg>
              </div>

              {/* Status */}
              <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-600">
                Active Lens
              </span>
            </button>
          )
        })}
      </div>

      {/* Navigation Buttons */}
      <div className="flex items-center justify-between pt-6 border-t border-neutral-200">
        <Button variant="ghost" size="lg" onClick={prevStep}>
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back
        </Button>
        <Button
          variant="primary"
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
