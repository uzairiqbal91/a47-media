'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import type { WizardData } from './ContentWizard'

interface Step3Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  userId: string
  formats: any[]
  nextStep: () => void
  prevStep: () => void
}

/** Format seconds into a human-readable duration string (e.g. 60 → "1 min", 90 → "1.5 min") */
function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  const mins = seconds / 60
  return Number.isInteger(mins) ? `${mins} min` : `${mins.toFixed(1)} min`
}

const FORMAT_ICONS: { [key: string]: React.ReactNode } = {
  'video': (
    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
    </svg>
  ),
  'audio': (
    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
    </svg>
  ),
  'text': (
    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  ),
  'graphics': (
    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
    </svg>
  ),
}

export function Step3SelectFormat({
  wizardData,
  updateWizardData,
  userId,
  formats,
  nextStep,
  prevStep
}: Step3Props) {
  const [selectedFormatId, setSelectedFormatId] = useState<string | null>(
    wizardData.format?.id || null
  )
  const [isCreatingRun, setIsCreatingRun] = useState(false)

  const handleSelectFormat = (format: any) => {
    setSelectedFormatId(format.id)
  }

  const handleContinue = async () => {
    const selectedFormat = formats.find(f => f.id === selectedFormatId)
    if (!selectedFormat) return

    setIsCreatingRun(true)

    try {
      const supabase = createClient()

      // Check if we already have a run ID in wizardData (navigating back/forward)
      if (wizardData.runId) {
        // Reuse existing run - just update format if it changed
        const { error: updateError } = await supabase
          .from('runs')
          .update({
            format_spec_id: selectedFormat.id
          })
          .eq('id', wizardData.runId)

        if (updateError) {
          console.error('Error updating run format:', updateError)
          // Continue anyway - format change is not critical
        }

        updateWizardData({
          format: selectedFormat
        })
        nextStep()
        return
      }

      // No existing run - create a new one
      const { data: run, error: runError } = await supabase
        .from('runs')
        .insert({
          publisher_id: userId,
          lens_version_id: wizardData.lens?.lens_versions[0]?.id,
          format_spec_id: selectedFormat.id,
          news_id: wizardData.article?.news_id,
          status: 'draft'
        })
        .select()
        .single()

      if (runError) throw runError

      updateWizardData({
        format: selectedFormat,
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

  // Group formats by category
  const groupedFormats = formats.reduce((acc, format) => {
    const category = format.format || 'other'
    if (!acc[category]) {
      acc[category] = []
    }
    acc[category].push(format)
    return acc
  }, {} as { [key: string]: any[] })

  return (
    <div className="p-8">
      <div className="mb-6">
        <h3 className="text-lg font-bold text-neutral-900 mb-2">
          Select Output Format
        </h3>
        <p className="text-neutral-600">
          Choose the type of content you want to create
        </p>
      </div>

      {/* Context Preview */}
      {wizardData.article && wizardData.lens && (
        <div className="bg-neutral-50 rounded-xl p-4 mb-6 border border-neutral-200">
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-xs font-semibold text-neutral-500 mb-1">Article:</p>
              <p className="font-bold text-neutral-900 line-clamp-1">
                {wizardData.article.title}
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold text-neutral-500 mb-1">Lens:</p>
              <p className="font-bold text-neutral-900">
                {wizardData.lens.name}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Formats by Category */}
      <div className="space-y-6 mb-8 max-h-[500px] overflow-y-auto pr-2">
        {(Object.entries(groupedFormats) as [string, any[]][]).map(([category, categoryFormats]) => (
          <div key={category}>
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 bg-primary/10 rounded-xl flex items-center justify-center text-primary">
                {FORMAT_ICONS[category] || FORMAT_ICONS['text']}
              </div>
              <h4 className="text-sm font-bold text-neutral-900 uppercase tracking-wide">
                {category}
              </h4>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {categoryFormats.map((format) => {
                const isSelected = selectedFormatId === format.id
                const details = format.spec_details || {}

                return (
                  <button
                    key={format.id}
                    onClick={() => handleSelectFormat(format)}
                    className={`
                      text-left p-4 rounded-xl border-2 transition-all
                      ${isSelected
                        ? 'border-primary bg-primary/5 shadow-lg'
                        : 'border-neutral-200 hover:border-neutral-300 bg-white/60'
                      }
                    `}
                  >
                    <div className="flex items-start justify-between mb-2">
                      <h5 className="font-semibold text-neutral-900 text-sm">
                        {format.spec_name}
                      </h5>
                      {isSelected ? (
                        <svg className="w-5 h-5 text-primary flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                          <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                        </svg>
                      ) : (
                        <div className="w-5 h-5 rounded-full border-2 border-neutral-300 flex-shrink-0" />
                      )}
                    </div>

                    {/* Spec Notes */}
                    {details.notes && (
                      <p className="text-xs text-neutral-600 mb-2">
                        {details.notes}
                      </p>
                    )}

                    {/* Metadata chips */}
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-neutral-500">
                      {details.duration_min != null && details.duration_max != null && (
                        <span className="inline-flex items-center gap-1 bg-neutral-100 rounded-full px-2 py-0.5">
                          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                          </svg>
                          {formatDuration(details.duration_min)}–{formatDuration(details.duration_max)}
                        </span>
                      )}
                      {details.duration_range && (
                        <span className="inline-flex items-center gap-1 bg-neutral-100 rounded-full px-2 py-0.5">
                          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                          </svg>
                          {details.duration_range}
                        </span>
                      )}
                      {details.word_count_min != null && details.word_count_max != null && (
                        <span className="inline-flex items-center gap-1 bg-neutral-100 rounded-full px-2 py-0.5">
                          {details.word_count_min}–{details.word_count_max} words
                        </span>
                      )}
                      {details.chars_max && (
                        <span className="inline-flex items-center gap-1 bg-neutral-100 rounded-full px-2 py-0.5">
                          max {details.chars_max} chars
                        </span>
                      )}
                      {details.slide_count && (
                        <span className="inline-flex items-center gap-1 bg-neutral-100 rounded-full px-2 py-0.5">
                          {details.slide_count} {details.slide_count === 1 ? 'slide' : 'slides'}
                        </span>
                      )}
                      {details.tweet_count && (
                        <span className="inline-flex items-center gap-1 bg-neutral-100 rounded-full px-2 py-0.5">
                          {details.tweet_count} tweets
                        </span>
                      )}
                      {details.aspect_ratio && (
                        <span className="inline-flex items-center gap-1 bg-neutral-100 rounded-full px-2 py-0.5">
                          {details.aspect_ratio}
                        </span>
                      )}
                      {details.speakers && (
                        <span className="inline-flex items-center gap-1 bg-neutral-100 rounded-full px-2 py-0.5">
                          {details.speakers} {details.speakers === 1 ? 'speaker' : 'speakers'}
                        </span>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        ))}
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
          variant="default"
          size="lg"
          onClick={handleContinue}
          disabled={!selectedFormatId || isCreatingRun}
        >
          {isCreatingRun ? 'Creating...' : 'Continue to Generation'}
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </Button>
      </div>
    </div>
  )
}
